import type { Request, Response } from "express";
import { Types, type QueryFilter } from "mongoose";
import { Listing, Order, type IOrder, type OrderStatus } from "../models/index.js";
import {
  ORDER_POPULATE,
  buildOrderStatusCounts,
  loadOrderView,
  orderPagination,
  serializeOrders,
} from "../services/order.service.js";
import {
  createCheckoutSessionForOrder,
  expireCheckoutSession,
} from "../services/payment.service.js";
import { AppError } from "../utils/AppError.js";
import { objectIdSchema } from "../validators/listing.validator.js";
import {
  buyerDeliverSchema,
  buyerOrdersQuerySchema,
  createOrderSchema,
  orderIdParamsSchema,
} from "../validators/order.validator.js";

function requireUserId(req: Request): string {
  if (!req.user) throw new AppError("Authentication required. Please log in.", 401);
  return req.user.id;
}

/**
 * POST /api/orders - buyer starts secure Stripe Checkout for an approved listing.
 * A buyer's own abandoned unpaid order for the same listing is reused so
 * retries never pile up duplicate orders; the previous session is expired first.
 */
export async function createOrderCheckout(req: Request, res: Response) {
  const user = req.user;
  if (!user) throw new AppError("Authentication required. Please log in.", 401);

  const payload = createOrderSchema.parse(req.body);

  const listing = await Listing.findOne({
    _id: payload.listingId,
    status: { $in: ["approved", "active"] },
  }).lean();

  if (!listing) {
    throw new AppError(
      "This listing is no longer available. It may have just been sold to someone else.",
      409
    );
  }
  if (String(listing.sellerId) === user.id) {
    throw new AppError("You can't buy your own listing.", 400);
  }

  const buyerId = new Types.ObjectId(user.id);
  const shippingAddress = payload.shippingAddress.trim();

  let order = await Order.findOne({
    buyerId,
    listingId: listing._id,
    status: "pending",
    paymentStatus: "unpaid",
  });

  let isNew = false;
  let previousSessionId = "";

  if (!order) {
    order = await Order.create({
      buyerId,
      sellerId: listing.sellerId,
      listingId: listing._id,
      amount: listing.price,
      status: "pending",
      paymentStatus: "unpaid",
      shippingAddress,
    });
    isNew = true;
  } else {
    previousSessionId = order.stripeSessionId ?? "";
    order.amount = listing.price;
    order.shippingAddress = shippingAddress;
    await order.save();
  }

  // Fetch the session before expiring the old one so a Stripe outage doesn't
  // leave the buyer without any working payment link.
  let session: { sessionId: string; checkoutUrl: string; paymentIntentId: string };
  try {
    session = await createCheckoutSessionForOrder(
      { id: String(order._id), amount: order.amount },
      {
        id: String(listing._id),
        title: listing.title,
        description: listing.description,
        images: listing.images ?? [],
        price: listing.price,
        condition: listing.condition,
        location: listing.location,
        sellerId: String(listing.sellerId),
      },
      { id: user.id, email: user.email }
    );
  } catch (error) {
    // A brand-new order with no session would only linger as a dead pending row.
    if (isNew) await order.deleteOne();
    throw error;
  }

  if (!isNew) await expireCheckoutSession(previousSessionId);

  order.stripeSessionId = session.sessionId;
  if (session.paymentIntentId) order.stripePaymentIntentId = session.paymentIntentId;
  try {
    await order.save();
  } catch (error) {
    await expireCheckoutSession(session.sessionId);
    throw error;
  }

  const orderView = await loadOrderView(order._id);

  res.status(isNew ? 201 : 200).json({
    success: true,
    message: "Secure checkout is ready. Complete payment on Stripe to confirm your order.",
    data: {
      order: orderView,
      checkoutUrl: session.checkoutUrl,
      sessionId: session.sessionId,
    },
  });
}

/** GET /api/orders - the signed-in buyer's order history with status tabs. */
export async function listMyOrders(req: Request, res: Response) {
  const userId = requireUserId(req);
  const query = buyerOrdersQuerySchema.parse(req.query);
  const buyerId = new Types.ObjectId(userId);

  const filter: QueryFilter<IOrder> = { buyerId };
  if (query.status !== "all") filter.status = query.status;

  const skip = (query.page - 1) * query.limit;
  const [total, docs, grouped] = await Promise.all([
    Order.countDocuments(filter),
    Order.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .populate(ORDER_POPULATE)
      .lean(),
    Order.aggregate<{ _id: OrderStatus; count: number }>([
      { $match: { buyerId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
  ]);

  res.json({
    success: true,
    data: {
      orders: await serializeOrders(docs),
      counts: buildOrderStatusCounts(grouped),
      pagination: orderPagination(query.page, query.limit, total),
    },
  });
}

/** GET /api/orders/:id - one of the buyer's own orders, with payment summary. */
export async function getMyOrder(req: Request, res: Response) {
  const userId = requireUserId(req);
  const id = objectIdSchema.parse(req.params.id);

  const raw = await Order.findOne({
    _id: id,
    buyerId: new Types.ObjectId(userId),
  })
    .populate(ORDER_POPULATE)
    .lean();

  if (!raw) throw new AppError("Order not found.", 404);

  const [order] = await serializeOrders([raw]);
  res.json({ success: true, data: { order } });
}

/**
 * PATCH /api/orders/:id/deliver - buyer confirms receipt of a shipped, paid
 * order. Only the buyer's own order can be updated, and only from `shipped`.
 */
export async function markMyOrderDelivered(req: Request, res: Response) {
  const userId = requireUserId(req);
  const { id } = orderIdParamsSchema.parse(req.params);
  buyerDeliverSchema.parse(req.body ?? {});

  const order = await Order.findOne({
    _id: id,
    buyerId: new Types.ObjectId(userId),
  });
  if (!order) throw new AppError("Order not found.", 404);

  if (order.paymentStatus !== "paid") {
    throw new AppError("Only paid orders can be marked as delivered.", 400);
  }
  if (order.status === "delivered") {
    throw new AppError("This order is already marked as delivered.", 400);
  }
  if (order.status !== "shipped") {
    throw new AppError(
      "You can mark this order as delivered once the seller has shipped it.",
      400
    );
  }

  order.status = "delivered";
  order.deliveredAt = new Date();
  await order.save();

  res.json({
    success: true,
    message: "Order marked as delivered. You can now leave a review.",
    data: { order: await loadOrderView(order._id) },
  });
}

/** POST /api/orders/:id/cancel - buyer cancels an unpaid order before paying. */
export async function cancelMyOrder(req: Request, res: Response) {
  const userId = requireUserId(req);
  const id = objectIdSchema.parse(req.params.id);

  const order = await Order.findOne({
    _id: id,
    buyerId: new Types.ObjectId(userId),
  });
  if (!order) throw new AppError("Order not found.", 404);

  if (order.status === "cancelled" && order.paymentStatus === "unpaid") {
    res.json({
      success: true,
      message: "This order is already cancelled.",
      data: { order: await loadOrderView(order._id) },
    });
    return;
  }

  if (order.status !== "pending" || order.paymentStatus !== "unpaid") {
    throw new AppError(
      order.paymentStatus === "paid"
        ? "Paid orders can't be cancelled here. Message the seller or contact support for help."
        : "This order can no longer be cancelled.",
      400
    );
  }

  order.status = "cancelled";
  order.cancelledAt = new Date();
  await order.save();

  // Make sure the abandoned Stripe session can't be paid afterwards.
  await expireCheckoutSession(order.stripeSessionId);

  res.json({
    success: true,
    message: "Order cancelled. The listing is still available to other buyers.",
    data: { order: await loadOrderView(order._id) },
  });
}
