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
import { refundPaidOrder } from "../services/payment.service.js";
import { AppError } from "../utils/AppError.js";
import { objectIdSchema } from "../validators/listing.validator.js";
import { adminOrdersQuerySchema } from "../validators/order.validator.js";

function parseCreatedAtRange(from?: string, to?: string): Record<string, Date> | null {
  const range: Record<string, Date> = {};
  if (from) {
    const start = new Date(from);
    if (!Number.isNaN(start.getTime())) range.$gte = start;
  }
  if (to) {
    const end = new Date(to);
    if (!Number.isNaN(end.getTime())) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(to)) end.setUTCHours(23, 59, 59, 999);
      range.$lte = end;
    }
  }
  return Object.keys(range).length > 0 ? range : null;
}

/** GET /api/admin/orders - every order with filters, search, date range and paid volume. */
export async function adminListOrders(req: Request, res: Response) {
  const query = adminOrdersQuerySchema.parse(req.query);

  const filter: QueryFilter<IOrder> = {};
  if (query.status !== "all") filter.status = query.status;
  if (query.paymentStatus !== "all") filter.paymentStatus = query.paymentStatus;
  const createdAt = parseCreatedAtRange(query.from, query.to);
  if (createdAt) filter.createdAt = createdAt;
  if (query.search) Object.assign(filter, await buildOrderSearchFilter(query.search));

  const skip = (query.page - 1) * query.limit;
  const [total, docs, grouped, paidAgg] = await Promise.all([
    Order.countDocuments(filter),
    Order.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .populate(ORDER_POPULATE)
      .lean(),
    Order.aggregate<{ _id: OrderStatus; count: number }>([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Order.aggregate<{ _id: null; total: number; count: number }>([
      { $match: { paymentStatus: "paid" } },
      { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } },
    ]),
  ]);

  res.json({
    success: true,
    data: {
      orders: await serializeOrders(docs),
      counts: buildOrderStatusCounts(grouped),
      summary: {
        paidVolume: paidAgg[0]?.total ?? 0,
        paidOrders: paidAgg[0]?.count ?? 0,
      },
      pagination: orderPagination(query.page, query.limit, total),
    },
  });
}

/** GET /api/admin/orders/:id - full detail for dispute handling. */
export async function adminGetOrder(req: Request, res: Response) {
  const id = objectIdSchema.parse(req.params.id);
  const raw = await Order.findById(id).populate(ORDER_POPULATE).lean();
  if (!raw) throw new AppError("Order not found.", 404);

  const [order] = await serializeOrders([raw]);
  res.json({ success: true, data: { order } });
}

/**
 * POST /api/admin/orders/:id/refund - refunds a paid, undelivered order via
 * Stripe and puts the listing back on the marketplace.
 */
export async function adminRefundOrder(req: Request, res: Response) {
  const id = objectIdSchema.parse(req.params.id);
  const order = await Order.findById(id);
  if (!order) throw new AppError("Order not found.", 404);

  if (order.paymentStatus === "refunded" || order.status === "refunded") {
    throw new AppError("This order has already been refunded.", 400);
  }

  const { relisted } = await refundPaidOrder(order);

  res.json({
    success: true,
    message: relisted
      ? "Order refunded in full through Stripe and the listing is back on the marketplace."
      : "Order refunded in full through Stripe.",
    data: { order: await loadOrderView(new Types.ObjectId(id)) },
  });
}
