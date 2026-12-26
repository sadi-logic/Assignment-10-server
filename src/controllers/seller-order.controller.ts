import type { Request, Response } from "express";
import { Types, type QueryFilter } from "mongoose";
import { Order, type IOrder, type OrderStatus } from "../models/index.js";
import {
  ORDER_POPULATE,
  buildOrderSearchFilter,
  buildOrderStatusCounts,
  loadOrderView,
  orderPagination,
  serializeOrders,
} from "../services/order.service.js";
import { AppError } from "../utils/AppError.js";
import { objectIdSchema } from "../validators/listing.validator.js";
import {
  sellerOrdersQuerySchema,
  updateSellerOrderSchema,
} from "../validators/order.validator.js";

function requireSellerId(req: Request): string {
  if (!req.user) throw new AppError("Authentication required. Please log in.", 401);
  return req.user.id;
}

/** GET /api/seller/orders - sales for the signed-in seller with status tabs. */
export async function listSellerOrders(req: Request, res: Response) {
  const userId = requireSellerId(req);
  const query = sellerOrdersQuerySchema.parse(req.query);
  const sellerId = new Types.ObjectId(userId);

  const filter: QueryFilter<IOrder> = { sellerId };
  if (query.status !== "all") filter.status = query.status;
  if (query.search) Object.assign(filter, await buildOrderSearchFilter(query.search));

  const skip = (query.page - 1) * query.limit;
  const [total, docs, grouped, paidTotals] = await Promise.all([
    Order.countDocuments(filter),
    Order.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .populate(ORDER_POPULATE)
      .lean(),
    Order.aggregate<{ _id: OrderStatus; count: number }>([
      { $match: { sellerId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Order.aggregate<{ _id: null; total: number }>([
      { $match: { sellerId, paymentStatus: "paid" } },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]),
  ]);

  res.json({
    success: true,
    data: {
      orders: await serializeOrders(docs),
      counts: buildOrderStatusCounts(grouped),
      paidTotal: paidTotals[0]?.total ?? 0,
      pagination: orderPagination(query.page, query.limit, total),
    },
  });
}

/** GET /api/seller/orders/:id - one of the seller's own orders. */
export async function getSellerOrder(req: Request, res: Response) {
  const userId = requireSellerId(req);
  const id = objectIdSchema.parse(req.params.id);

  const raw = await Order.findOne({
    _id: id,
    sellerId: new Types.ObjectId(userId),
  })
    .populate(ORDER_POPULATE)
    .lean();

  if (!raw) throw new AppError("Order not found.", 404);

  const [order] = await serializeOrders([raw]);
  res.json({ success: true, data: { order } });
}

/**
 * PATCH /api/seller/orders/:id - seller fulfilment after payment:
 * confirmed -> shipped (handover note) -> delivered. Only paid orders qualify.
 */
export async function updateSellerOrder(req: Request, res: Response) {
  const userId = requireSellerId(req);
  const id = objectIdSchema.parse(req.params.id);
  const payload = updateSellerOrderSchema.parse(req.body);

  const order = await Order.findOne({
    _id: id,
    sellerId: new Types.ObjectId(userId),
  });
  if (!order) throw new AppError("Order not found.", 404);

  let message: string;

  if (order.paymentStatus !== "paid") {
    if (order.status === "cancelled" || order.status === "pending") {
      throw new AppError(
        "This order hasn't been paid yet, so there's nothing to fulfil.",
        400
      );
    }
    throw new AppError("Only paid orders can be fulfilled.", 400);
  }

  if (payload.action === "ship") {
    if (order.status === "shipped") {
      throw new AppError("This order is already marked as shipped.", 400);
    }
    if (order.status !== "confirmed") {
      throw new AppError("Only newly confirmed orders can be marked as shipped.", 400);
    }
    order.status = "shipped";
    order.shippedAt = new Date();
    order.trackingNote = payload.trackingNote?.trim() ?? "";
    await order.save();
    message = "Order marked as shipped. The buyer can follow its progress from their orders page.";
  } else {
    if (order.status === "delivered") {
      throw new AppError("This order is already marked as delivered.", 400);
    }
    if (order.status !== "confirmed" && order.status !== "shipped") {
      throw new AppError(
        "Only paid orders that are confirmed or shipped can be marked as delivered.",
        400
      );
    }
    order.status = "delivered";
    order.deliveredAt = new Date();
    await order.save();
    message = "Order marked as delivered. The buyer can now leave a review.";
  }

  res.json({
    success: true,
    message,
    data: { order: await loadOrderView(order._id) },
  });
}
