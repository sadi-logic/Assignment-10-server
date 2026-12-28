import type { Request, Response } from "express";
import type { PipelineStage } from "mongoose";
import { Payment } from "../models/index.js";
import { escapeRegex } from "../utils/query.js";
import { adminTransactionsQuerySchema } from "../validators/admin.validator.js";

function parseRange(from?: string, to?: string): Record<string, Date> | null {
  const range: Record<string, Date> = {};
  if (from) {
    const start = new Date(from);
    if (!Number.isNaN(start.getTime())) range.$gte = start;
  }
  if (to) {
    const end = new Date(to);
    if (!Number.isNaN(end.getTime())) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        end.setUTCHours(23, 59, 59, 999);
      }
      range.$lte = end;
    }
  }
  return Object.keys(range).length > 0 ? range : null;
}

/** GET /api/admin/transactions - payment ledger joined with order, buyer and seller. */
export async function adminListTransactions(req: Request, res: Response) {
  const query = adminTransactionsQuerySchema.parse(req.query);
  const skip = (query.page - 1) * query.limit;

  const match: Record<string, unknown> = {};
  if (query.status !== "all") match.status = query.status;
  const createdAt = parseRange(query.from, query.to);
  if (createdAt) match.createdAt = createdAt;

  const pipeline: PipelineStage[] = [
    {
      $lookup: {
        from: "orders",
        localField: "orderId",
        foreignField: "_id",
        as: "order",
      },
    },
    { $unwind: { path: "$order", preserveNullAndEmptyArrays: true } },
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
        from: "users",
        localField: "order.sellerId",
        foreignField: "_id",
        as: "seller",
      },
    },
    { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "listings",
        localField: "order.listingId",
        foreignField: "_id",
        as: "listing",
      },
    },
    { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
    {
      $addFields: {
        orderRef: { $toString: { $ifNull: ["$order._id", "$orderId"] } },
        listingTitle: { $ifNull: ["$listing.title", "Listing removed"] },
      },
    },
  ];

  if (Object.keys(match).length > 0) {
    pipeline.push({ $match: match });
  }

  if (query.search) {
    const regex = { $regex: escapeRegex(query.search), $options: "i" };
    pipeline.push({
      $match: {
        $or: [
          { transactionId: regex },
          { orderRef: regex },
          { "buyer.name": regex },
          { "buyer.email": regex },
          { "seller.name": regex },
          { "seller.email": regex },
          { "seller.businessName": regex },
          { listingTitle: regex },
        ],
      },
    });
  }

  pipeline.push({
    $facet: {
      metadata: [{ $count: "total" }],
      summary: [
        {
          $group: {
            _id: null,
            totalTransactions: { $sum: 1 },
            totalVolume: { $sum: "$amount" },
            paidVolume: {
              $sum: { $cond: [{ $eq: ["$status", "paid"] }, "$amount", 0] },
            },
            refundedVolume: {
              $sum: { $cond: [{ $eq: ["$status", "refunded"] }, "$amount", 0] },
            },
            paidCount: { $sum: { $cond: [{ $eq: ["$status", "paid"] }, 1, 0] } },
            refundedCount: {
              $sum: { $cond: [{ $eq: ["$status", "refunded"] }, 1, 0] },
            },
          },
        },
        {
          $project: {
            _id: 0,
            totalTransactions: 1,
            totalVolume: 1,
            paidVolume: 1,
            refundedVolume: 1,
            paidCount: 1,
            refundedCount: 1,
          },
        },
      ],
      statusCounts: [
        { $group: { _id: "$status", count: { $sum: 1 } } },
        { $project: { _id: 0, status: "$_id", count: 1 } },
        { $sort: { count: -1 } },
      ],
      transactions: [
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: skip },
        { $limit: query.limit },
        {
          $project: {
            _id: 0,
            id: { $toString: "$_id" },
            transactionId: 1,
            orderId: "$orderRef",
            amount: 1,
            method: { $ifNull: ["$method", "card"] },
            status: 1,
            createdAt: 1,
            orderStatus: { $ifNull: ["$order.status", "unknown"] },
            listingTitle: 1,
            buyer: {
              id: { $toString: { $ifNull: ["$buyer._id", "$order.buyerId"] } },
              name: { $ifNull: ["$buyer.name", "Bechedaw buyer"] },
              email: { $ifNull: ["$buyer.email", ""] },
            },
            seller: {
              id: { $toString: { $ifNull: ["$seller._id", "$order.sellerId"] } },
              name: { $ifNull: ["$seller.name", "Bechedaw seller"] },
              businessName: { $ifNull: ["$seller.businessName", ""] },
              email: { $ifNull: ["$seller.email", ""] },
            },
          },
        },
      ],
    },
  });

  const [facet] = await Payment.aggregate(pipeline);
  const rawSummary = facet?.summary?.[0] ?? {};
  const total = Number(facet?.metadata?.[0]?.total) || 0;

  res.json({
    success: true,
    data: {
      transactions: facet?.transactions ?? [],
      summary: {
        totalTransactions: Number(rawSummary.totalTransactions) || 0,
        totalVolume: Math.round((Number(rawSummary.totalVolume) || 0) * 100) / 100,
        paidVolume: Math.round((Number(rawSummary.paidVolume) || 0) * 100) / 100,
        refundedVolume: Math.round((Number(rawSummary.refundedVolume) || 0) * 100) / 100,
        paidCount: Number(rawSummary.paidCount) || 0,
        refundedCount: Number(rawSummary.refundedCount) || 0,
      },
      statusCounts: facet?.statusCounts ?? [],
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    },
  });
}
