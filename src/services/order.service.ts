import { Types, type PopulateOptions, type QueryFilter } from "mongoose";
import {
  Listing,
  Order,
  Payment,
  Review,
  User,
  type IOrder,
  type OrderStatus,
} from "../models/index.js";
import { AppError } from "../utils/AppError.js";
import { escapeRegex } from "../utils/query.js";

export type OrderStatusCounts = Record<"all" | OrderStatus, number>;

export interface OrderPaymentSummary {
  transactionId: string;
  method: string;
  status: string;
  amount: number;
  createdAt: string;
}

export interface OrderReviewSummary {
  id: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface SerializedOrder extends Record<string, unknown> {
  id: string;
  amount: number;
  status: string;
  paymentStatus: string;
  shippingAddress: string;
  trackingNote: string;
  payment: OrderPaymentSummary | null;
  review: OrderReviewSummary | null;
}

/** Shared population: order rows always carry the item, seller and buyer snapshots. */
export const ORDER_POPULATE: PopulateOptions[] = [
  { path: "listingId", select: "title images price condition location status" },
  { path: "sellerId", select: "name email businessName profileImage" },
  { path: "buyerId", select: "name email profileImage" },
];

const PAYMENT_PRIORITY: Record<string, number> = {
  paid: 4,
  refunded: 3,
  pending: 2,
  failed: 1,
};

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function plainRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object") return null;
  if (value instanceof Types.ObjectId || value instanceof Date) return null;
  if (Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function refId(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Types.ObjectId) return value.toString();
  const record = plainRecord(value);
  return record && record._id ? String(record._id) : "";
}

function personOf(value: unknown): Record<string, unknown> | null {
  const record = plainRecord(value);
  if (!record || (record.name === undefined && record.email === undefined)) return null;
  return {
    id: String(record._id ?? ""),
    name: text(record.name),
    email: text(record.email),
    image: text(record.profileImage),
    ...(record.businessName !== undefined
      ? { businessName: text(record.businessName) }
      : {}),
  };
}

function listingOf(value: unknown): Record<string, unknown> | null {
  const record = plainRecord(value);
  if (!record || record.title === undefined) return null;
  const images = Array.isArray(record.images)
    ? record.images.filter((image): image is string => typeof image === "string")
    : [];
  return {
    id: String(record._id ?? ""),
    title: text(record.title),
    images,
    image: images[0] ?? "",
    price: typeof record.price === "number" ? record.price : Number(record.price) || 0,
    condition: text(record.condition),
    location: text(record.location),
    status: text(record.status),
  };
}

/** Hides internal Stripe ids and converts populated refs into compact summaries. */
export function serializeOrder(
  raw: object,
  payment: OrderPaymentSummary | null = null,
  review: OrderReviewSummary | null = null
): SerializedOrder {
  const record = raw as Record<string, unknown>;
  const amount =
    typeof record.amount === "number" ? record.amount : Number(record.amount) || 0;

  return {
    id: String(record._id),
    buyerId: refId(record.buyerId),
    sellerId: refId(record.sellerId),
    listingId: refId(record.listingId),
    buyer: personOf(record.buyerId),
    seller: personOf(record.sellerId),
    listing: listingOf(record.listingId),
    amount,
    currency: "BDT",
    status: text(record.status),
    paymentStatus: text(record.paymentStatus),
    shippingAddress: text(record.shippingAddress),
    trackingNote: text(record.trackingNote),
    paidAt: record.paidAt ?? null,
    shippedAt: record.shippedAt ?? null,
    deliveredAt: record.deliveredAt ?? null,
    cancelledAt: record.cancelledAt ?? null,
    createdAt: record.createdAt ?? null,
    updatedAt: record.updatedAt ?? null,
    payment,
    review,
  };
}

/** One review per order (unique index) - keyed by order id for serialization. */
export async function loadReviewsByOrder(
  orderIds: Types.ObjectId[]
): Promise<Map<string, OrderReviewSummary>> {
  const map = new Map<string, OrderReviewSummary>();
  if (orderIds.length === 0) return map;

  const reviews = await Review.find({ orderId: { $in: orderIds } }).lean();
  for (const review of reviews) {
    map.set(String(review.orderId), {
      id: String(review._id),
      rating: Number(review.rating) || 0,
      comment: text(review.comment),
      createdAt: new Date(review.createdAt).toISOString(),
    });
  }
  return map;
}

/** Picks the most meaningful payment record per order (paid > refunded > pending > failed). */
export async function loadPaymentsByOrder(
  orderIds: Types.ObjectId[]
): Promise<Map<string, OrderPaymentSummary>> {
  const map = new Map<string, OrderPaymentSummary & { _priority: number }>();
  if (orderIds.length === 0) return map;

  const payments = await Payment.find({ orderId: { $in: orderIds } })
    .sort({ createdAt: -1, _id: -1 })
    .lean();

  for (const payment of payments) {
    const key = String(payment.orderId);
    const priority = PAYMENT_PRIORITY[payment.status] ?? 0;
    const existing = map.get(key);
    if (existing && existing._priority >= priority) continue;
    map.set(key, {
      _priority: priority,
      transactionId: payment.transactionId,
      method: payment.method || "card",
      status: payment.status,
      amount: payment.amount,
      createdAt: new Date(payment.createdAt).toISOString(),
    });
  }

  return new Map(
    Array.from(map.entries()).map(([key, value]) => {
      const { _priority, ...summary } = value;
      return [key, summary] as const;
    })
  );
}

/** Serializes a batch of lean, populated orders with one payment + review lookup. */
export async function serializeOrders(raws: object[]): Promise<SerializedOrder[]> {
  const ids = raws.map((raw) => new Types.ObjectId(String((raw as Record<string, unknown>)._id)));
  const [payments, reviews] = await Promise.all([
    loadPaymentsByOrder(ids),
    loadReviewsByOrder(ids),
  ]);
  return raws.map((raw) => {
    const id = String((raw as Record<string, unknown>)._id);
    return serializeOrder(raw, payments.get(id) ?? null, reviews.get(id) ?? null);
  });
}

/** Reloads an order with population, ready for API responses. */
export async function loadOrderView(
  orderId: string | Types.ObjectId
): Promise<SerializedOrder> {
  const raw = await Order.findById(orderId).populate(ORDER_POPULATE).lean();
  if (!raw) throw new AppError("Order not found.", 404);
  return (await serializeOrders([raw]))[0];
}

export function buildOrderStatusCounts(
  rows: Array<{ _id: string; count: number }>
): OrderStatusCounts {
  const counts: OrderStatusCounts = {
    all: 0,
    pending: 0,
    confirmed: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
    refunded: 0,
  };
  for (const row of rows) {
    if (row._id in counts && row._id !== "all") {
      counts[row._id as OrderStatus] = row.count;
      counts.all += row.count;
    }
  }
  return counts;
}

export function orderPagination(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

/**
 * Matches an order ref (last 6 chars shown in the UI), listing title, or the
 * buyer/seller name, email and shop name. Returns an impossible filter when
 * nothing matches so callers can simply spread it in.
 */
export async function buildOrderSearchFilter(
  search: string
): Promise<QueryFilter<IOrder>> {
  const term = search.trim();
  if (!term) return {};

  const regex = { $regex: escapeRegex(term), $options: "i" };
  const [listings, users] = await Promise.all([
    Listing.find({ title: regex }).select("_id").lean(),
    User.find({
      $or: [{ name: regex }, { email: regex }, { businessName: regex }],
    })
      .select("_id")
      .lean(),
  ]);

  const or: QueryFilter<IOrder>[] = [];
  const listingIds = listings.map((listing) => listing._id);
  const userIds = users.map((user) => user._id);
  if (listingIds.length > 0) or.push({ listingId: { $in: listingIds } });
  if (userIds.length > 0) {
    or.push({ buyerId: { $in: userIds } }, { sellerId: { $in: userIds } });
  }

  // Order references are either the full id, "#ABC123" or "ABC123" (last 6 chars).
  const shortRef = term.replace(/^#/, "");
  if (/^[0-9a-fA-F]{24}$/.test(shortRef)) {
    or.push({ _id: new Types.ObjectId(shortRef) });
  } else if (/^[0-9a-fA-F]{6}$/.test(shortRef)) {
    const tail = new RegExp(`${escapeRegex(shortRef)}$`, "i");
    const matched = await Order.find({}).select("_id").lean();
    const ids = matched
      .map((order) => String(order._id))
      .filter((id) => tail.test(id))
      .map((id) => new Types.ObjectId(id));
    if (ids.length > 0) or.push({ _id: { $in: ids } });
  }

  return or.length > 0 ? { $or: or } : { _id: { $in: [] } };
}
