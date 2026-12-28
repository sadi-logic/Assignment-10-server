import type { Request, Response } from "express";
import { Types, type PipelineStage } from "mongoose";
import type Stripe from "stripe";
import { env } from "../config/env.js";
import { getStripe } from "../lib/stripe.js";
import { Order, Payment } from "../models/index.js";
import { loadOrderView } from "../services/order.service.js";
import {
  confirmPaidCheckoutSession,
  handleExpiredCheckoutSession,
  handleFailedCheckoutSession,
} from "../services/payment.service.js";
import { AppError } from "../utils/AppError.js";
import { paymentsHistoryQuerySchema } from "../validators/admin.validator.js";
import { confirmSessionSchema } from "../validators/order.validator.js";

/**
 * POST /api/payments/webhook - Stripe webhook receiver (raw body).
 * Signature is verified with STRIPE_WEBHOOK_SECRET before any state changes.
 */
export async function stripeWebhook(req: Request, res: Response) {
  const secret = env.STRIPE_WEBHOOK_SECRET.trim();
  if (!secret) {
    throw new AppError("Stripe webhooks aren't configured yet.", 503);
  }

  const signature = req.headers["stripe-signature"];
  if (!signature || typeof signature !== "string") {
    throw new AppError("Missing Stripe signature header.", 400);
  }

  const payload = req.body;
  if (!Buffer.isBuffer(payload)) {
    throw new AppError("Webhook payload must be raw JSON.", 400);
  }

  let event: Stripe.Event;
  try {
    event = getStripe().webhooks.constructEvent(payload, signature, secret);
  } catch {
    throw new AppError("Invalid Stripe webhook signature.", 400);
  }

  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object;
      // Delayed payment methods fire `completed` while still unpaid, then
      // `async_payment_succeeded` once the money actually arrives.
      if (session.payment_status === "paid") {
        const result = await confirmPaidCheckoutSession(session);
        console.log(
          `[payments] ${event.type} -> ${result.outcome}`,
          result.orderId ? `(order ...${result.orderId.slice(-6)})` : ""
        );
      }
      break;
    }
    case "checkout.session.async_payment_failed": {
      await handleFailedCheckoutSession(event.data.object);
      console.log("[payments] async payment failed; order released");
      break;
    }
    case "checkout.session.expired": {
      await handleExpiredCheckoutSession(event.data.object);
      break;
    }
    default:
      break;
  }

  res.json({ success: true, data: { received: true, type: event.type } });
}

/**
 * POST /api/payments/confirm - called by the checkout success page.
 * Retrieves the session from Stripe (never trusting the browser), verifies it
 * belongs to the signed-in buyer and paid, then applies the exact same
 * idempotent confirmation as the webhook. Acts as a fallback when local
 * webhooks aren't being forwarded.
 */
export async function confirmCheckoutPayment(req: Request, res: Response) {
  const user = req.user;
  if (!user) throw new AppError("Authentication required. Please log in.", 401);

  const { sessionId } = confirmSessionSchema.parse(req.body);

  let session: Stripe.Checkout.Session;
  try {
    session = await getStripe().checkout.sessions.retrieve(sessionId);
  } catch {
    throw new AppError(
      "We couldn't find that checkout session. If money left your account, contact support with your receipt.",
      404
    );
  }

  if (session.metadata?.buyerId !== user.id) {
    throw new AppError("This payment session doesn't belong to your account.", 403);
  }

  const metadataOrderId = session.metadata?.orderId ?? "";
  const orderId = Types.ObjectId.isValid(metadataOrderId) ? metadataOrderId : "";

  if (session.payment_status !== "paid") {
    let order: unknown = null;
    if (orderId) {
      const exists = await Order.exists({ _id: orderId, buyerId: new Types.ObjectId(user.id) });
      if (exists) order = await loadOrderView(orderId);
    }
    res.status(409).json({
      success: false,
      message:
        "Payment hasn't been completed yet. If you just paid, give it a few seconds and check again.",
      data: { order },
    });
    return;
  }

  const result = await confirmPaidCheckoutSession(session);
  const resolvedOrderId = result.orderId ?? orderId;

  if (result.outcome === "ignored" || !resolvedOrderId) {
    throw new AppError(
      "We couldn't match this payment to your order yet. If you were charged, please contact support.",
      409
    );
  }

  const confirmed =
    result.outcome === "confirmed" || result.outcome === "already-confirmed";
  const messages: Record<string, string> = {
    confirmed: "Payment received. Your order is confirmed.",
    "already-confirmed": "Payment received. Your order is confirmed.",
    "refunded-duplicate":
      "This order was already paid through another checkout, so the extra payment was refunded automatically.",
    "refunded-unavailable":
      "Sorry - this item was just bought by someone else. Your payment has been refunded in full.",
  };

  res.json({
    success: confirmed,
    message: messages[result.outcome] ?? "Payment processed.",
    data: {
      order: await loadOrderView(resolvedOrderId),
      outcome: result.outcome,
    },
  });
}

interface PaymentHistoryOptions {
  ownerField: "buyerId" | "sellerId";
  ownerId: Types.ObjectId;
}

/** Shared aggregation for buyer/seller payment history with order + user joins. */
async function paymentHistory(options: PaymentHistoryOptions, query: {
  status: string;
  page: number;
  limit: number;
}) {
  const { ownerField, ownerId } = options;
  const skip = (query.page - 1) * query.limit;

  const matchStages: PipelineStage[] = [
    {
      $lookup: {
        from: "orders",
        localField: "orderId",
        foreignField: "_id",
        as: "order",
      },
    },
    { $unwind: "$order" },
    { $match: { [`order.${ownerField}`]: ownerId } },
  ];
  if (query.status !== "all") {
    matchStages.push({ $match: { status: query.status } });
  }

  const pipeline: PipelineStage[] = [
      ...matchStages,
      {
        $lookup: {
          from: "users",
          localField: "order.sellerId",
          foreignField: "_id",
          as: "seller",
        },
      },
      { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "users",
          localField: "order.buyerId",
          foreignField: "_id",
          as: "buyer",
        },
      },
      { $unwind: { path: "$buyer", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "listings",
          localField: "order.listingId",
          foreignField: "_id",
          as: "listing",
        },
      },
      { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
      { $sort: { createdAt: -1, _id: -1 } },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                totalTransactions: { $sum: 1 },
                totalPaid: {
                  $sum: { $cond: [{ $eq: ["$status", "paid"] }, "$amount", 0] },
                },
                paidCount: {
                  $sum: { $cond: [{ $eq: ["$status", "paid"] }, 1, 0] },
                },
                refundedAmount: {
                  $sum: { $cond: [{ $eq: ["$status", "refunded"] }, "$amount", 0] },
                },
              },
            },
            {
              $project: {
                _id: 0,
                totalTransactions: 1,
                totalPaid: 1,
                paidCount: 1,
                refundedAmount: 1,
              },
            },
          ],
          metadata: [{ $count: "total" }],
          payments: [
            { $skip: skip },
            { $limit: query.limit },
            {
              $project: {
                _id: 0,
                id: { $toString: "$_id" },
                transactionId: 1,
                amount: 1,
                method: { $ifNull: ["$method", "card"] },
                status: 1,
                createdAt: 1,
                orderId: { $toString: "$order._id" },
                orderStatus: "$order.status",
                orderPaymentStatus: "$order.paymentStatus",
                shippingAddress: "$order.shippingAddress",
                listingTitle: { $ifNull: ["$listing.title", "Bechedaw order"] },
                listingImage: { $ifNull: [{ $arrayElemAt: ["$listing.images", 0] }, ""] },
                sellerName: { $ifNull: ["$seller.name", "Bechedaw seller"] },
                sellerBusinessName: { $ifNull: ["$seller.businessName", ""] },
                sellerEmail: { $ifNull: ["$seller.email", ""] },
                buyerName: { $ifNull: ["$buyer.name", "Bechedaw buyer"] },
                buyerEmail: { $ifNull: ["$buyer.email", ""] },
              },
            },
          ],
        },
      },
  ];
  const [facet] = await Payment.aggregate(pipeline);

  const summary = facet?.summary?.[0] ?? {};
  const total = Number(facet?.metadata?.[0]?.total) || 0;
  const payments = facet?.payments ?? [];

  return {
    payments,
    summary: {
      totalTransactions: Number(summary.totalTransactions) || 0,
      totalPaid: Math.round((Number(summary.totalPaid) || 0) * 100) / 100,
      paidCount: Number(summary.paidCount) || 0,
      refundedAmount: Math.round((Number(summary.refundedAmount) || 0) * 100) / 100,
    },
    pagination: {
      page: query.page,
      limit: query.limit,
      total,
      totalPages: Math.ceil(total / query.limit),
    },
  };
}

/** GET /api/payments/mine - the signed-in buyer's payment history. */
export async function listMyPayments(req: Request, res: Response) {
  const user = req.user;
  if (!user) throw new AppError("Authentication required. Please log in.", 401);
  const query = paymentsHistoryQuerySchema.parse(req.query);

  const data = await paymentHistory(
    {
      ownerField: "buyerId",
      ownerId: new Types.ObjectId(user.id),
    },
    query
  );

  res.json({ success: true, data });
}

/** GET /api/payments/seller - incoming payments for the signed-in seller. */
export async function listSellerPayments(req: Request, res: Response) {
  const user = req.user;
  if (!user) throw new AppError("Authentication required. Please log in.", 401);
  const query = paymentsHistoryQuerySchema.parse(req.query);

  const data = await paymentHistory(
    {
      ownerField: "sellerId",
      ownerId: new Types.ObjectId(user.id),
    },
    query
  );

  res.json({ success: true, data });
}
