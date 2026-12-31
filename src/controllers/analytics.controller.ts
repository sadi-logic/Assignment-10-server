import type { Request, Response } from "express";
import { Types } from "mongoose";
import {
  Listing,
  Order,
  Payment,
  Review,
  SellerApplication,
  User,
} from "../models/index.js";
import { AppError } from "../utils/AppError.js";

const MONTH_COUNT = 6;

interface MonthBucket {
  key: string;
  label: string;
  start: Date;
}

const monthLabel = new Intl.DateTimeFormat("en-US", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/** Calendar months (UTC) used to fill gaps in trend charts. */
function buildMonthBuckets(count = MONTH_COUNT): MonthBucket[] {
  const now = new Date();
  const buckets: MonthBucket[] = [];
  for (let index = count - 1; index >= 0; index -= 1) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - index, 1));
    buckets.push({
      key: `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}`,
      label: monthLabel.format(start),
      start,
    });
  }
  return buckets;
}

function requireUserId(req: Request): string {
  if (!req.user) throw new AppError("Authentication required. Please log in.", 401);
  return req.user.id;
}

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function roundMoney(value: unknown): number {
  return Math.round(num(value) * 100) / 100;
}

type StatusAggregationRow = { _id?: unknown; status?: unknown; count?: unknown };

/** Aggregations project the group key as `status`; some legacy rows still use `_id`. */
function statusKey(row: StatusAggregationRow): string | null {
  const value = row.status ?? row._id;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function rowsToStatusList(rows: StatusAggregationRow[]) {
  return rows.flatMap((row) => {
    const status = statusKey(row);
    return status ? [{ status, count: num(row.count) }] : [];
  });
}

function statusCount(rows: StatusAggregationRow[], key: string): number {
  return num(rows.find((row) => statusKey(row) === key)?.count);
}

/** Buyer analytics: aggregation-only figures for the buyer overview. */
export async function getBuyerAnalytics(req: Request, res: Response) {
  const userId = requireUserId(req);
  const buyerId = new Types.ObjectId(userId);
  const buckets = buildMonthBuckets();
  const periodStart = buckets[0].start;

  const paidNotRefunded = {
    $and: [{ $eq: ["$paymentStatus", "paid"] }, { $ne: ["$status", "refunded"] }],
  };

  const [
    totalsRows,
    monthlyRows,
    statusRows,
    recentOrderRows,
    reviewCountRows,
    recentReviewRows,
    wishlistRows,
  ] = await Promise.all([
    Order.aggregate([
      { $match: { buyerId } },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          paidOrders: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
          totalSpent: { $sum: { $cond: [paidNotRefunded, "$amount", 0] } },
        },
      },
      { $project: { _id: 0, totalOrders: 1, paidOrders: 1, totalSpent: 1 } },
    ]),
    Order.aggregate([
      { $match: { buyerId, createdAt: { $gte: periodStart } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "UTC" } },
          orders: { $sum: 1 },
          spent: { $sum: { $cond: [paidNotRefunded, "$amount", 0] } },
        },
      },
      { $project: { _id: 0, month: "$_id", orders: 1, spent: 1 } },
      { $sort: { month: 1 } },
    ]),
    Order.aggregate([
      { $match: { buyerId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
      { $project: { _id: 0, status: "$_id", count: 1 } },
      { $sort: { count: -1 } },
    ]),
    Order.aggregate([
      { $match: { buyerId } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: 5 },
      {
        $lookup: {
          from: "listings",
          localField: "listingId",
          foreignField: "_id",
          as: "listing",
        },
      },
      { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "users",
          localField: "sellerId",
          foreignField: "_id",
          as: "seller",
        },
      },
      { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          id: { $toString: "$_id" },
          amount: 1,
          status: 1,
          paymentStatus: 1,
          createdAt: 1,
          listingId: { $toString: "$listingId" },
          listingTitle: { $ifNull: ["$listing.title", "Bechedaw order"] },
          listingImage: { $ifNull: [{ $arrayElemAt: ["$listing.images", 0] }, ""] },
          sellerName: {
            $ifNull: [
              "$seller.businessName",
              { $ifNull: ["$seller.name", "Bechedaw seller"] },
            ],
          },
        },
      },
    ]),
    Review.aggregate([
      { $match: { reviewerId: buyerId } },
      { $count: "count" },
      { $project: { _id: 0, count: 1 } },
    ]),
    Review.aggregate([
      { $match: { reviewerId: buyerId } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: 3 },
      {
        $lookup: {
          from: "listings",
          localField: "listingId",
          foreignField: "_id",
          as: "listing",
        },
      },
      { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          id: { $toString: "$_id" },
          rating: 1,
          comment: 1,
          createdAt: 1,
          listingId: { $toString: "$listingId" },
          listingTitle: { $ifNull: ["$listing.title", "Bechedaw listing"] },
          listingImage: { $ifNull: [{ $arrayElemAt: ["$listing.images", 0] }, ""] },
        },
      },
    ]),
    User.aggregate([
      { $match: { _id: buyerId } },
      { $project: { _id: 0, count: { $size: { $ifNull: ["$wishlist", []] } } } },
    ]),
  ]);

  const monthlyMap = new Map(monthlyRows.map((row) => [String(row.month), row]));
  const monthly = buckets.map((bucket) => {
    const row = monthlyMap.get(bucket.key);
    return {
      month: bucket.key,
      label: bucket.label,
      orders: num(row?.orders),
      spent: roundMoney(row?.spent),
    };
  });

  const totals = totalsRows[0] ?? {};
  const reviewCount = reviewCountRows[0]?.count;

  res.json({
    success: true,
    data: {
      stats: {
        totalOrders: num(totals.totalOrders),
        paidOrders: num(totals.paidOrders),
        totalSpent: roundMoney(totals.totalSpent),
        wishlistCount: num(wishlistRows[0]?.count),
        totalReviews: num(reviewCount),
      },
      monthly,
      orderStatus: rowsToStatusList(statusRows),
      recentOrders: recentOrderRows,
      recentReviews: recentReviewRows,
    },
  });
}

/** Seller analytics: listings, orders, revenue, status mix and top categories. */
export async function getSellerAnalytics(req: Request, res: Response) {
  const userId = requireUserId(req);
  const sellerId = new Types.ObjectId(userId);
  const buckets = buildMonthBuckets();
  const periodStart = buckets[0].start;
  const paidNotRefunded = {
    $and: [{ $eq: ["$paymentStatus", "paid"] }, { $ne: ["$status", "refunded"] }],
  };

  const [
    listingStatusRows,
    categoryRows,
    orderTotalsRows,
    monthlyOrderRows,
    orderStatusRows,
    recentOrderRows,
  ] = await Promise.all([
    Listing.aggregate([
      { $match: { sellerId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
      { $project: { _id: 0, status: "$_id", count: 1 } },
      { $sort: { count: -1 } },
    ]),
    Listing.aggregate([
      { $match: { sellerId, status: { $ne: "removed" } } },
      { $group: { _id: "$categoryId", listings: { $sum: 1 } } },
      {
        $lookup: {
          from: "categories",
          localField: "_id",
          foreignField: "_id",
          as: "category",
        },
      },
      { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          categoryId: { $toString: "$_id" },
          name: { $ifNull: ["$category.name", "Uncategorised"] },
          listings: 1,
        },
      },
      { $sort: { listings: -1, name: 1 } },
      { $limit: 6 },
    ]),
    Order.aggregate([
      { $match: { sellerId } },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          paidOrders: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
          totalRevenue: { $sum: { $cond: [paidNotRefunded, "$amount", 0] } },
          pendingShipments: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ["$paymentStatus", "paid"] },
                    { $eq: ["$status", "confirmed"] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
      {
        $project: {
          _id: 0,
          totalOrders: 1,
          paidOrders: 1,
          totalRevenue: 1,
          pendingShipments: 1,
        },
      },
    ]),
    Order.aggregate([
      { $match: { sellerId, createdAt: { $gte: periodStart } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "UTC" } },
          orders: { $sum: 1 },
          revenue: { $sum: { $cond: [paidNotRefunded, "$amount", 0] } },
          paidOrders: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
        },
      },
      { $project: { _id: 0, month: "$_id", orders: 1, revenue: 1, paidOrders: 1 } },
      { $sort: { month: 1 } },
    ]),
    Order.aggregate([
      { $match: { sellerId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
      { $project: { _id: 0, status: "$_id", count: 1 } },
      { $sort: { count: -1 } },
    ]),
    Order.aggregate([
      { $match: { sellerId } },
      { $sort: { createdAt: -1, _id: -1 } },
      { $limit: 5 },
      {
        $lookup: {
          from: "listings",
          localField: "listingId",
          foreignField: "_id",
          as: "listing",
        },
      },
      { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
      {
        $lookup: {
          from: "users",
          localField: "buyerId",
          foreignField: "_id",
          as: "buyer",
        },
      },
      { $unwind: { path: "$buyer", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          _id: 0,
          id: { $toString: "$_id" },
          amount: 1,
          status: 1,
          paymentStatus: 1,
          createdAt: 1,
          listingId: { $toString: "$listingId" },
          listingTitle: { $ifNull: ["$listing.title", "Bechedaw order"] },
          listingImage: { $ifNull: [{ $arrayElemAt: ["$listing.images", 0] }, ""] },
          buyerName: { $ifNull: ["$buyer.name", "Bechedaw buyer"] },
          buyerEmail: { $ifNull: ["$buyer.email", ""] },
        },
      },
    ]),
  ]);

  const monthlyMap = new Map(monthlyOrderRows.map((row) => [String(row.month), row]));
  const monthly = buckets.map((bucket) => {
    const row = monthlyMap.get(bucket.key);
    return {
      month: bucket.key,
      label: bucket.label,
      orders: num(row?.orders),
      paidOrders: num(row?.paidOrders),
      revenue: roundMoney(row?.revenue),
    };
  });

  const orderTotals = orderTotalsRows[0] ?? {};
  const liveListings =
    statusCount(listingStatusRows, "approved") + statusCount(listingStatusRows, "active");
  const totalListings = listingStatusRows.reduce((sum, row) => sum + num(row.count), 0);

  res.json({
    success: true,
    data: {
      stats: {
        totalListings,
        activeListings: liveListings,
        pendingListings: statusCount(listingStatusRows, "pending"),
        soldListings: statusCount(listingStatusRows, "sold"),
        rejectedListings: statusCount(listingStatusRows, "rejected"),
        totalOrders: num(orderTotals.totalOrders),
        paidOrders: num(orderTotals.paidOrders),
        totalRevenue: roundMoney(orderTotals.totalRevenue),
        pendingShipments: num(orderTotals.pendingShipments),
      },
      monthly,
      monthlyRevenue: monthly.map((row) => ({
        month: row.month,
        label: row.label,
        revenue: row.revenue,
      })),
      listingStatus: rowsToStatusList(listingStatusRows),
      orderStatus: rowsToStatusList(orderStatusRows),
      popularCategories: categoryRows,
      recentOrders: recentOrderRows,
    },
  });
}

/** Admin analytics: platform-wide stats, trends, application funnel and top sellers. */
export async function getAdminAnalytics(_req: Request, res: Response) {
  const buckets = buildMonthBuckets();
  const periodStart = buckets[0].start;
  const paidNotRefunded = {
    $and: [{ $eq: ["$paymentStatus", "paid"] }, { $ne: ["$status", "refunded"] }],
  };
  // `$match` uses the query language, so the paid + not-refunded filter needs query syntax.
  const paidNotRefundedQuery = { paymentStatus: "paid", status: { $ne: "refunded" } };

  const [userFacets, listingFacets, orderFacets, appFacets, topSellerRows, paymentFacets] =
    await Promise.all([
      User.aggregate([
        {
          $facet: {
            total: [{ $count: "count" }],
            roles: [
              { $group: { _id: "$role", count: { $sum: 1 } } },
              { $project: { _id: 0, role: "$_id", count: 1 } },
            ],
            sellers: [
              { $match: { role: "seller" } },
              { $group: { _id: "$sellerStatus", count: { $sum: 1 } } },
              { $project: { _id: 0, status: "$_id", count: 1 } },
            ],
            banned: [
              { $match: { isBanned: true } },
              { $count: "count" },
              { $project: { _id: 0, count: 1 } },
            ],
            suspended: [
              { $match: { isSuspended: true } },
              { $count: "count" },
              { $project: { _id: 0, count: 1 } },
            ],
          },
        },
      ]),
      Listing.aggregate([
        {
          $facet: {
            total: [{ $count: "count" }],
            statuses: [
              { $group: { _id: "$status", count: { $sum: 1 } } },
              { $project: { _id: 0, status: "$_id", count: 1 } },
            ],
            featured: [
              { $match: { isFeatured: true } },
              { $count: "count" },
              { $project: { _id: 0, count: 1 } },
            ],
            monthly: [
              { $match: { createdAt: { $gte: periodStart } } },
              {
                $group: {
                  _id: {
                    $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "UTC" },
                  },
                  count: { $sum: 1 },
                },
              },
              { $project: { _id: 0, month: "$_id", count: 1 } },
              { $sort: { month: 1 } },
            ],
            categories: [
              { $match: { status: { $in: ["approved", "active", "sold"] } } },
              { $group: { _id: "$categoryId", listings: { $sum: 1 } } },
              {
                $lookup: {
                  from: "categories",
                  localField: "_id",
                  foreignField: "_id",
                  as: "category",
                },
              },
              { $unwind: { path: "$category", preserveNullAndEmptyArrays: true } },
              {
                $project: {
                  _id: 0,
                  categoryId: { $toString: "$_id" },
                  name: { $ifNull: ["$category.name", "Uncategorised"] },
                  listings: 1,
                },
              },
              { $sort: { listings: -1, name: 1 } },
              { $limit: 6 },
            ],
          },
        },
      ]),
      Order.aggregate([
        {
          $facet: {
            total: [{ $count: "count" }],
            statuses: [
              { $group: { _id: "$status", count: { $sum: 1 } } },
              { $project: { _id: 0, status: "$_id", count: 1 } },
            ],
            totals: [
              { $match: paidNotRefundedQuery },
              {
                $group: {
                  _id: null,
                  revenue: { $sum: "$amount" },
                  paidOrders: { $sum: 1 },
                },
              },
              { $project: { _id: 0, revenue: 1, paidOrders: 1 } },
            ],
            monthly: [
              { $match: { createdAt: { $gte: periodStart } } },
              {
                $group: {
                  _id: {
                    $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "UTC" },
                  },
                  orders: { $sum: 1 },
                  revenue: { $sum: { $cond: [paidNotRefunded, "$amount", 0] } },
                  paidOrders: { $sum: { $cond: [{ $eq: ["$paymentStatus", "paid"] }, 1, 0] } },
                },
              },
              { $project: { _id: 0, month: "$_id", orders: 1, revenue: 1, paidOrders: 1 } },
              { $sort: { month: 1 } },
            ],
            recentOrders: [
              { $sort: { createdAt: -1, _id: -1 } },
              { $limit: 5 },
              {
                $lookup: {
                  from: "listings",
                  localField: "listingId",
                  foreignField: "_id",
                  as: "listing",
                },
              },
              { $unwind: { path: "$listing", preserveNullAndEmptyArrays: true } },
              {
                $lookup: {
                  from: "users",
                  localField: "buyerId",
                  foreignField: "_id",
                  as: "buyer",
                },
              },
              { $unwind: { path: "$buyer", preserveNullAndEmptyArrays: true } },
              {
                $lookup: {
                  from: "users",
                  localField: "sellerId",
                  foreignField: "_id",
                  as: "seller",
                },
              },
              { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
              {
                $project: {
                  _id: 0,
                  id: { $toString: "$_id" },
                  amount: 1,
                  status: 1,
                  paymentStatus: 1,
                  createdAt: 1,
                  listingTitle: { $ifNull: ["$listing.title", "Bechedaw order"] },
                  listingImage: { $ifNull: [{ $arrayElemAt: ["$listing.images", 0] }, ""] },
                  buyerName: { $ifNull: ["$buyer.name", "Bechedaw buyer"] },
                  sellerName: {
                    $ifNull: [
                      "$seller.businessName",
                      { $ifNull: ["$seller.name", "Bechedaw seller"] },
                    ],
                  },
                },
              },
            ],
          },
        },
      ]),
      SellerApplication.aggregate([
        {
          $facet: {
            total: [{ $count: "count" }],
            statuses: [
              { $group: { _id: "$status", count: { $sum: 1 } } },
              { $project: { _id: 0, status: "$_id", count: 1 } },
            ],
            monthly: [
              { $match: { createdAt: { $gte: periodStart } } },
              {
                $group: {
                  _id: {
                    $dateToString: { format: "%Y-%m", date: "$createdAt", timezone: "UTC" },
                  },
                  submitted: { $sum: 1 },
                  approved: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } },
                  rejected: { $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] } },
                },
              },
              {
                $project: { _id: 0, month: "$_id", submitted: 1, approved: 1, rejected: 1 },
              },
              { $sort: { month: 1 } },
            ],
          },
        },
      ]),
      Order.aggregate([
        { $match: paidNotRefundedQuery },
        { $group: { _id: "$sellerId", revenue: { $sum: "$amount" }, sales: { $sum: 1 } } },
        { $sort: { revenue: -1, sales: -1 } },
        { $limit: 6 },
        {
          $lookup: {
            from: "users",
            localField: "_id",
            foreignField: "_id",
            as: "seller",
          },
        },
        { $unwind: { path: "$seller", preserveNullAndEmptyArrays: true } },
        {
          $project: {
            _id: 0,
            sellerId: { $toString: "$_id" },
            name: { $ifNull: ["$seller.name", "Bechedaw seller"] },
            businessName: { $ifNull: ["$seller.businessName", ""] },
            revenue: 1,
            sales: 1,
          },
        },
      ]),
      Payment.aggregate([
        {
          $facet: {
            total: [{ $count: "count" }],
            statuses: [
              { $group: { _id: "$status", count: { $sum: 1 }, volume: { $sum: "$amount" } } },
              { $project: { _id: 0, status: "$_id", count: 1, volume: 1 } },
            ],
            paid: [
              { $match: { status: "paid" } },
              {
                $group: { _id: null, count: { $sum: 1 }, volume: { $sum: "$amount" } },
              },
              { $project: { _id: 0, count: 1, volume: 1 } },
            ],
          },
        },
      ]),
    ]);

  const usersFacet = userFacets[0] ?? {};
  const listingsFacet = listingFacets[0] ?? {};
  const ordersFacet = orderFacets[0] ?? {};
  const appsFacet = appFacets[0] ?? {};
  const paymentsFacet = paymentFacets[0] ?? {};

  const roleRows = usersFacet.roles ?? [];
  const sellerRows = usersFacet.sellers ?? [];
  const listingStatusRows = listingsFacet.statuses ?? [];
  const orderStatusRows = ordersFacet.statuses ?? [];
  const appStatusRows = appsFacet.statuses ?? [];

  const totalUsers = num(usersFacet.total?.[0]?.count);
  const buyers = num(roleRows.find((row: { role?: string }) => row.role === "user")?.count);
  const admins = num(roleRows.find((row: { role?: string }) => row.role === "admin")?.count);
  const sellerTotal = num(roleRows.find((row: { role?: string }) => row.role === "seller")?.count);

  const listingsTotal = num(listingsFacet.total?.[0]?.count);
  const listingMonthlyMap = new Map(
    (listingsFacet.monthly ?? []).map((row: { month: string; count: number }) => [
      String(row.month),
      row,
    ])
  );
  const monthlyListings = buckets.map((bucket) => ({
    month: bucket.key,
    label: bucket.label,
    count: num(
      (listingMonthlyMap.get(bucket.key) as { count?: number } | undefined)?.count
    ),
  }));

  const orderMonthlyMap = new Map(
    (ordersFacet.monthly ?? []).map((row: { month: string; orders: number; revenue: number }) => [
      String(row.month),
      row,
    ])
  );
  const monthlyOrders = buckets.map((bucket) => {
    const row = orderMonthlyMap.get(bucket.key) as
      | { orders?: number; revenue?: number; paidOrders?: number }
      | undefined;
    return {
      month: bucket.key,
      label: bucket.label,
      orders: num(row?.orders),
      paidOrders: num(row?.paidOrders),
      revenue: roundMoney(row?.revenue),
    };
  });

  const appMonthlyMap = new Map(
    (
      appsFacet.monthly ?? []
    ).map((row: { month: string; submitted: number; approved: number; rejected: number }) => [
      String(row.month),
      row,
    ])
  );
  const monthlySellerApplications = buckets.map((bucket) => {
    const row = appMonthlyMap.get(bucket.key) as
      | { submitted?: number; approved?: number; rejected?: number }
      | undefined;
    return {
      month: bucket.key,
      label: bucket.label,
      submitted: num(row?.submitted),
      approved: num(row?.approved),
      rejected: num(row?.rejected),
    };
  });

  const pendingSellerApplications = statusCount(appStatusRows, "pending");
  const orderTotals = ordersFacet.totals?.[0] ?? {};
  const paidOrders = num(orderTotals.paidOrders);
  const revenue = roundMoney(orderTotals.revenue);

  res.json({
    success: true,
    data: {
      stats: {
        users: {
          total: totalUsers,
          buyers,
          sellers: sellerTotal,
          admins,
          sellersPending: statusCount(sellerRows, "pending"),
          sellersApproved: statusCount(sellerRows, "approved"),
          sellersRejected: statusCount(sellerRows, "rejected"),
          banned: num(usersFacet.banned?.[0]?.count),
          suspended: num(usersFacet.suspended?.[0]?.count),
        },
        listings: {
          total: listingsTotal,
          pending: statusCount(listingStatusRows, "pending"),
          approved: statusCount(listingStatusRows, "approved"),
          active: statusCount(listingStatusRows, "active"),
          rejected: statusCount(listingStatusRows, "rejected"),
          sold: statusCount(listingStatusRows, "sold"),
          removed: statusCount(listingStatusRows, "removed"),
          featured: num(listingsFacet.featured?.[0]?.count),
        },
        orders: {
          total: num(ordersFacet.total?.[0]?.count),
          paidOrders,
          revenue,
          pending: statusCount(orderStatusRows, "pending"),
          confirmed: statusCount(orderStatusRows, "confirmed"),
          shipped: statusCount(orderStatusRows, "shipped"),
          delivered: statusCount(orderStatusRows, "delivered"),
          cancelled: statusCount(orderStatusRows, "cancelled"),
          refunded: statusCount(orderStatusRows, "refunded"),
        },
        payments: {
          total: num(paymentsFacet.total?.[0]?.count),
          paidCount: num(paymentsFacet.paid?.[0]?.count),
          paidVolume: roundMoney(paymentsFacet.paid?.[0]?.volume),
        },
        pendingSellerApplications,
      },
      monthlyListings,
      monthlyOrders,
      monthlyRevenue: monthlyOrders.map((row) => ({
        month: row.month,
        label: row.label,
        revenue: row.revenue,
      })),
      listingStatus: rowsToStatusList(listingStatusRows),
      orderStatus: rowsToStatusList(orderStatusRows),
      popularCategories: listingsFacet.categories ?? [],
      sellerApplications: {
        total: num(appsFacet.total?.[0]?.count),
        pending: statusCount(appStatusRows, "pending"),
        approved: statusCount(appStatusRows, "approved"),
        rejected: statusCount(appStatusRows, "rejected"),
        statuses: rowsToStatusList(appStatusRows),
        monthly: monthlySellerApplications,
      },
      topSellers: topSellerRows,
      paymentStatus: rowsToStatusList(paymentsFacet.statuses ?? []),
      recentOrders: ordersFacet.recentOrders ?? [],
    },
  });
}
