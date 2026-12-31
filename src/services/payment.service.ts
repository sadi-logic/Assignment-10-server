import type Stripe from "stripe";
import { Types } from "mongoose";
import {
  STRIPE_CURRENCY,
  getClientBaseUrl,
  getStripe,
  toStripeAmount,
} from "../lib/stripe.js";
import {
  Listing,
  Order,
  Payment,
  User,
  type IOrder,
} from "../models/index.js";
import { notify } from "./notification.service.js";
import { AppError } from "../utils/AppError.js";

export interface CheckoutListingInput {
  id: string;
  title: string;
  description: string;
  images: string[];
  price: number;
  condition: string;
  location: string;
  sellerId: string;
}

export interface CheckoutOrderInput {
  id: string;
  amount: number;
}

export interface CheckoutSessionResult {
  sessionId: string;
  checkoutUrl: string;
  paymentIntentId: string;
}

export type ConfirmOutcome =
  | "confirmed"
  | "already-confirmed"
  | "refunded-duplicate"
  | "refunded-unavailable"
  | "ignored";

export interface ConfirmResult {
  outcome: ConfirmOutcome;
  orderId: string | null;
}

function paymentIntentIdOf(session: Stripe.Checkout.Session): string {
  const paymentIntent = session.payment_intent;
  if (!paymentIntent) return "";
  return typeof paymentIntent === "string" ? paymentIntent : paymentIntent.id;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown Stripe error";
}

/**
 * Creates a hosted Stripe Checkout Session in BDT for an order and returns
 * the redirect URL. The order id travels in metadata + client_reference_id so
 * the webhook can reconcile the payment without trusting the browser.
 */
export async function createCheckoutSessionForOrder(
  order: CheckoutOrderInput,
  listing: CheckoutListingInput,
  buyer: { id: string; email: string }
): Promise<CheckoutSessionResult> {
  const stripe = getStripe();
  const baseUrl = getClientBaseUrl();

  const metadata = {
    orderId: order.id,
    listingId: listing.id,
    buyerId: buyer.id,
    sellerId: listing.sellerId,
  };

  const descriptionParts = [listing.location, listing.condition.replace(/-/g, " ")]
    .filter(Boolean)
    .join(" - ");
  const images = listing.images
    .filter((image) => /^https?:\/\//i.test(image))
    .slice(0, 4);
  const orderRef = order.id.slice(-6).toUpperCase();

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: "payment",
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: STRIPE_CURRENCY,
            unit_amount: toStripeAmount(listing.price),
            product_data: {
              name: listing.title.slice(0, 250),
              ...(descriptionParts ? { description: descriptionParts } : {}),
              ...(images.length > 0 ? { images } : {}),
            },
          },
        },
      ],
      customer_email: buyer.email || undefined,
      client_reference_id: order.id,
      metadata,
      payment_intent_data: {
        metadata,
        description: `Bechedaw order #${orderRef}`,
      },
      success_url: `${baseUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/checkout/cancel?listing=${listing.id}`,
    });
  } catch (error) {
    console.error("[stripe] checkout session create failed:", errorMessage(error));
    throw new AppError(
      "We couldn't reach our payment provider to start checkout. Please try again in a moment.",
      502
    );
  }

  if (!session.url) {
    await expireCheckoutSession(session.id);
    throw new AppError(
      "Our payment provider didn't return a checkout link. Please try again.",
      502
    );
  }

  return {
    sessionId: session.id,
    checkoutUrl: session.url,
    paymentIntentId: paymentIntentIdOf(session),
  };
}

/** Expires an open Checkout Session. Safe to call for stale/paid sessions. */
export async function expireCheckoutSession(
  sessionId: string | undefined | null
): Promise<void> {
  if (!sessionId || !sessionId.startsWith("cs_")) return;
  try {
    await getStripe().checkout.sessions.expire(sessionId);
  } catch {
    // Already completed, expired or unknown: nothing left to release.
  }
}

async function findOrderForSession(
  session: Stripe.Checkout.Session
): Promise<IOrder | null> {
  const metadataOrderId = session.metadata?.orderId;
  if (metadataOrderId && Types.ObjectId.isValid(metadataOrderId)) {
    const order = await Order.findById(metadataOrderId);
    if (order) return order;
  }
  return Order.findOne({ stripeSessionId: session.id });
}

async function upsertPayment(
  session: Stripe.Checkout.Session,
  order: IOrder,
  payload: {
    status: "paid" | "failed" | "refunded";
    gatewayResponse: Record<string, unknown>;
  }
): Promise<void> {
  const update = {
    orderId: order._id,
    amount: order.amount,
    method: session.payment_method_types?.[0] || "card",
    status: payload.status,
    gatewayResponse: payload.gatewayResponse,
  };
  try {
    await Payment.findOneAndUpdate(
      { transactionId: session.id },
      { $set: update },
      { upsert: true, new: true }
    );
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      await Payment.updateOne({ transactionId: session.id }, { $set: update });
      return;
    }
    throw error;
  }
}

async function recordPaidPayment(
  order: IOrder,
  session: Stripe.Checkout.Session
): Promise<void> {
  await upsertPayment(session, order, {
    status: "paid",
    gatewayResponse: {
      sessionId: session.id,
      paymentIntentId: paymentIntentIdOf(session),
      amountTotal: session.amount_total ?? null,
      currency: session.currency ?? STRIPE_CURRENCY,
      paymentStatus: session.payment_status,
      customerEmail: session.customer_details?.email ?? null,
      paidAt: new Date().toISOString(),
    },
  });
}

/**
 * Refunds a payment that cannot be kept (listing already sold to another
 * buyer, accidental double payment for an order) and records it for auditing.
 */
async function refundAndRecord(
  order: IOrder,
  session: Stripe.Checkout.Session,
  reason: string
): Promise<void> {
  const paymentIntentId = paymentIntentIdOf(session);
  let refundId = "";
  let refundError = "";

  if (paymentIntentId) {
    try {
      const refund = await getStripe().refunds.create({
        payment_intent: paymentIntentId,
        metadata: {
          orderId: String(order._id),
          sessionId: session.id,
          reason,
        },
      });
      refundId = refund.id;
    } catch (error) {
      refundError = errorMessage(error);
      console.error("[payments] automatic refund failed:", refundError);
    }
  } else {
    refundError = "Missing payment intent on checkout session";
  }

  try {
    await upsertPayment(session, order, {
      status: refundId ? "refunded" : "failed",
      gatewayResponse: {
        sessionId: session.id,
        paymentIntentId,
        amountTotal: session.amount_total ?? null,
        currency: session.currency ?? STRIPE_CURRENCY,
        reason,
        refundId: refundId || null,
        refundedAt: refundId ? new Date().toISOString() : null,
        refundError: refundError || null,
      },
    });
  } catch (error) {
    console.error("[payments] could not record refunded payment:", errorMessage(error));
  }
}

/**
 * Cancels other buyers' unpaid checkouts for a listing once one payment wins
 * the item, and asks Stripe to expire their sessions so they can't pay later.
 */
async function releaseCompetingOrders(order: IOrder): Promise<void> {
  try {
    const others = await Order.find({
      listingId: order.listingId,
      _id: { $ne: order._id },
      status: "pending",
      paymentStatus: "unpaid",
    })
      .select("_id stripeSessionId")
      .lean();

    if (others.length === 0) return;

    await Order.updateMany(
      {
        _id: { $in: others.map((other) => other._id) },
        status: "pending",
        paymentStatus: "unpaid",
      },
      { $set: { status: "cancelled", cancelledAt: new Date() } }
    );

    await Promise.allSettled(
      others.map((other) => expireCheckoutSession(other.stripeSessionId))
    );
  } catch (error) {
    console.error("[payments] could not release competing orders:", errorMessage(error));
  }
}

/**
 * Single source of truth for "this Checkout Session was paid". Used by both
 * the Stripe webhook and the success-page confirmation endpoint.
 *
 * Guarantees:
 * - Idempotent: repeated events for the same session don't double-apply.
 * - First paid session claims the listing atomically (`approved|active` ->
 *   `sold`); any later payment is refunded automatically.
 * - The order flips to confirmed + paid and a Payment record is upserted.
 */
export async function confirmPaidCheckoutSession(
  session: Stripe.Checkout.Session
): Promise<ConfirmResult> {
  const order = await findOrderForSession(session);
  if (!order) {
    console.warn("[payments] paid session has no matching order:", session.id);
    return { outcome: "ignored", orderId: null };
  }
  const orderId = String(order._id);

  const amountMatches = session.amount_total === toStripeAmount(order.amount);
  const currencyMatches =
    (session.currency ?? "").toLowerCase() === STRIPE_CURRENCY;
  if (session.payment_status !== "paid" || !amountMatches || !currencyMatches) {
    console.warn(
      "[payments] ignoring session that is not a matching paid checkout:",
      session.id,
      orderId.slice(-6)
    );
    return { outcome: "ignored", orderId };
  }

  const paymentIntentId = paymentIntentIdOf(session);

  // Same session replayed (webhook retry + success page racing): already done.
  if (order.paymentStatus === "paid" && order.stripeSessionId === session.id) {
    await recordPaidPayment(order, session);
    return { outcome: "already-confirmed", orderId };
  }

  // The order was already settled through another session (e.g. buyer paid in
  // two tabs). Refund the extra payment and leave the paid order untouched.
  if (order.paymentStatus === "paid" || order.paymentStatus === "refunded") {
    await refundAndRecord(order, session, "duplicate-payment");
    return { outcome: "refunded-duplicate", orderId };
  }

  // Atomic stock claim: only one paid checkout can turn a listing into a sale.
  const claimed = await Listing.findOneAndUpdate(
    { _id: order.listingId, status: { $in: ["approved", "active"] } },
    { $set: { status: "sold", isFeatured: false } },
    { new: true }
  )
    .select("_id title price")
    .lean();

  if (!claimed) {
    // Re-read: a concurrent delivery of this same session may have won.
    const fresh = await Order.findById(order._id);
    if (fresh && fresh.paymentStatus === "paid" && fresh.stripeSessionId === session.id) {
      await recordPaidPayment(fresh, session);
      return { outcome: "already-confirmed", orderId };
    }
    if (fresh && (fresh.paymentStatus === "paid" || fresh.paymentStatus === "refunded")) {
      await refundAndRecord(fresh, session, "duplicate-payment");
      return { outcome: "refunded-duplicate", orderId };
    }

    // The item was sold to someone else first: refund this payment in full.
    order.status = "cancelled";
    order.paymentStatus = "refunded";
    order.cancelledAt = new Date();
    if (paymentIntentId) order.stripePaymentIntentId = paymentIntentId;
    await order.save();
    await refundAndRecord(order, session, "listing-unavailable");
    return { outcome: "refunded-unavailable", orderId };
  }

  order.status = "confirmed";
  order.paymentStatus = "paid";
  order.paidAt = new Date();
  order.cancelledAt = undefined;
  order.stripeSessionId = session.id;
  order.stripePaymentIntentId = paymentIntentId;
  await order.save();

  await recordPaidPayment(order, session);
  await releaseCompetingOrders(order);

  const buyer = await User.findById(order.buyerId).select("name role").lean();
  const buyerName = buyer?.name || "A buyer";
  const buyerOrdersPath =
    buyer?.role === "seller" ? "/dashboard/seller/orders" : "/dashboard/user/orders";
  const listingTitle = claimed.title || "your listing";

  await Promise.all([
    notify({
      userId: order.sellerId,
      type: "new_order",
      title: "You have a new paid order",
      message: `${buyerName} paid for "${listingTitle}". Pack it and mark it shipped from My Sales.`,
      link: "/dashboard/seller/sales",
    }),
    notify({
      userId: order.buyerId,
      type: "payment_success",
      title: "Payment confirmed",
      message: `Your payment for "${listingTitle}" was successful. The seller will ship it soon.`,
      link: `${buyerOrdersPath}/${orderId}`,
    }),
  ]);

  return { outcome: "confirmed", orderId };
}

/** checkout.session.expired - release an abandoned unpaid order. */
export async function handleExpiredCheckoutSession(
  session: Stripe.Checkout.Session
): Promise<void> {
  const order = await findOrderForSession(session);
  if (!order) return;
  if (order.stripeSessionId !== session.id) return; // superseded by a newer attempt
  if (order.status !== "pending" || order.paymentStatus !== "unpaid") return;

  order.status = "cancelled";
  order.cancelledAt = new Date();
  await order.save();
}

/** checkout.session.async_payment_failed - record the failure and release the order. */
export async function handleFailedCheckoutSession(
  session: Stripe.Checkout.Session
): Promise<void> {
  const order = await findOrderForSession(session);
  if (!order) return;

  try {
    await upsertPayment(session, order, {
      status: "failed",
      gatewayResponse: {
        sessionId: session.id,
        paymentIntentId: paymentIntentIdOf(session),
        amountTotal: session.amount_total ?? null,
        currency: session.currency ?? STRIPE_CURRENCY,
        paymentStatus: session.payment_status,
        failedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    console.error("[payments] could not record failed payment:", errorMessage(error));
  }

  if (order.stripeSessionId !== session.id) return;
  if (order.status !== "pending" || order.paymentStatus !== "unpaid") return;

  order.status = "cancelled";
  order.cancelledAt = new Date();
  await order.save();
}

/**
 * Admin refund for a paid order that hasn't been delivered yet. Refunds the
 * PaymentIntent through Stripe, updates the Payment audit records and relists
 * the item if it was taken off the catalog for this order.
 */
export async function refundPaidOrder(
  order: IOrder
): Promise<{ refundId: string; relisted: boolean }> {
  if (order.paymentStatus !== "paid") {
    throw new AppError("Only paid orders can be refunded.", 400);
  }
  if (order.status !== "confirmed" && order.status !== "shipped") {
    throw new AppError(
      order.status === "delivered"
        ? "Delivered orders can't be refunded here. Resolve the dispute with the buyer and seller first."
        : "This order can no longer be refunded.",
      400
    );
  }

  const paymentIntentId = order.stripePaymentIntentId?.trim();
  if (!paymentIntentId) {
    throw new AppError("This order has no card payment on file to refund.", 400);
  }

  let refund: Stripe.Refund;
  try {
    refund = await getStripe().refunds.create({
      payment_intent: paymentIntentId,
      metadata: {
        orderId: String(order._id),
        reason: "admin-refund",
      },
    });
  } catch (error) {
    console.error("[payments] admin refund failed:", errorMessage(error));
    throw new AppError(
      "Stripe couldn't process this refund. Check the Stripe dashboard and try again.",
      502
    );
  }

  order.status = "refunded";
  order.paymentStatus = "refunded";
  await order.save();

  const paidPayments = await Payment.find({ orderId: order._id, status: "paid" });
  for (const payment of paidPayments) {
    payment.status = "refunded";
    payment.gatewayResponse = {
      ...(payment.gatewayResponse ?? {}),
      refundId: refund.id,
      refundedAt: new Date().toISOString(),
      refundReason: "admin-refund",
    };
    await payment.save();
  }

  let relisted = false;
  const listing = await Listing.findOne({ _id: order.listingId, status: "sold" });
  if (listing) {
    const anotherPaidOrder = await Order.exists({
      listingId: listing._id,
      _id: { $ne: order._id },
      paymentStatus: "paid",
    });
    if (!anotherPaidOrder) {
      listing.status = "approved";
      await listing.save();
      relisted = true;
    }
  }

  return { refundId: refund.id, relisted };
}
