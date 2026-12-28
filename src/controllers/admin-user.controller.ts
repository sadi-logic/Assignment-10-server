import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Listing, Order, User } from "../models/index.js";
import { ORDER_POPULATE, serializeOrders } from "../services/order.service.js";
import { notify } from "../services/notification.service.js";
import { AppError } from "../utils/AppError.js";
import { escapeRegex } from "../utils/query.js";
import {
  adminIdParamsSchema,
  adminUserStatusSchema,
  adminUsersQuerySchema,
  promoteUserSchema,
} from "../validators/admin.validator.js";

interface RawUser {
  _id: Types.ObjectId;
  name?: string;
  email?: string;
  phone?: string;
  address?: string;
  profileImage?: string;
  image?: string;
  role?: string;
  sellerStatus?: string | null;
  businessName?: string;
  businessDescription?: string;
  isBanned?: boolean;
  isSuspended?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
  ordersCount?: number;
  totalSpent?: number;
  listingsCount?: number;
}

function serializeAdminUser(raw: RawUser) {
  return {
    id: String(raw._id),
    name: raw.name ?? "",
    email: raw.email ?? "",
    phone: raw.phone ?? "",
    address: raw.address ?? "",
    profileImage: raw.profileImage || raw.image || "",
    role: raw.role ?? "user",
    sellerStatus: raw.sellerStatus ?? null,
    businessName: raw.businessName ?? "",
    businessDescription: raw.businessDescription ?? "",
    isBanned: raw.isBanned === true,
    isSuspended: raw.isSuspended === true,
    createdAt: raw.createdAt ?? null,
    updatedAt: raw.updatedAt ?? null,
    ordersCount: Number(raw.ordersCount) || 0,
    totalSpent: Number(raw.totalSpent) || 0,
    listingsCount: Number(raw.listingsCount) || 0,
  };
}

/** GET /api/admin/users - searchable member directory with order counts. */
export async function adminListUsers(req: Request, res: Response) {
  const query = adminUsersQuerySchema.parse(req.query);
  const skip = (query.page - 1) * query.limit;

  const match: Record<string, unknown> = {};
  if (query.role !== "all") match.role = query.role;
  if (query.search) {
    const regex = { $regex: escapeRegex(query.search), $options: "i" };
    match.$or = [{ name: regex }, { email: regex }, { businessName: regex }];
  }

  const paidNotRefunded = {
    $and: [{ $eq: ["$paymentStatus", "paid"] }, { $ne: ["$status", "refunded"] }],
  };

  const [facet] = await User.aggregate([
    { $match: match },
    {
      $lookup: {
        from: "orders",
        let: { userId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$buyerId", "$$userId"] } } },
          {
            $group: {
              _id: null,
              count: { $sum: 1 },
              spent: { $sum: { $cond: [paidNotRefunded, "$amount", 0] } },
            },
          },
        ],
        as: "orderStats",
      },
    },
    {
      $lookup: {
        from: "listings",
        let: { userId: "$_id" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$sellerId", "$$userId"] },
                  { $ne: ["$status", "removed"] },
                ],
              },
            },
          },
          { $count: "count" },
        ],
        as: "listingStats",
      },
    },
    { $sort: { createdAt: -1, _id: -1 } },
    {
      $facet: {
        metadata: [{ $count: "total" }],
        users: [
          { $skip: skip },
          { $limit: query.limit },
          {
            $project: {
              _id: 1,
              name: 1,
              email: 1,
              phone: 1,
              address: 1,
              profileImage: 1,
              image: 1,
              role: 1,
              sellerStatus: 1,
              businessName: 1,
              businessDescription: 1,
              isBanned: 1,
              isSuspended: 1,
              createdAt: 1,
              updatedAt: 1,
              ordersCount: { $ifNull: [{ $arrayElemAt: ["$orderStats.count", 0] }, 0] },
              totalSpent: { $ifNull: [{ $arrayElemAt: ["$orderStats.spent", 0] }, 0] },
              listingsCount: {
                $ifNull: [{ $arrayElemAt: ["$listingStats.count", 0] }, 0],
              },
            },
          },
        ],
      },
    },
  ]);

  const [countFacet] = await User.aggregate([
    {
      $facet: {
        total: [{ $count: "count" }],
        roles: [
          { $group: { _id: "$role", count: { $sum: 1 } } },
          { $project: { _id: 0, role: "$_id", count: 1 } },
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
  ]);

  const roles: Array<{ role?: string; count?: number }> = countFacet?.roles ?? [];
  const roleCount = (role: string) =>
    Number(roles.find((row) => row.role === role)?.count) || 0;
  const total = Number(facet?.metadata?.[0]?.total) || 0;

  res.json({
    success: true,
    data: {
      users: (facet?.users ?? []).map((raw: RawUser) => serializeAdminUser(raw)),
      counts: {
        total: Number(countFacet?.total?.[0]?.count) || 0,
        buyers: roleCount("user"),
        sellers: roleCount("seller"),
        admins: roleCount("admin"),
        banned: Number(countFacet?.banned?.[0]?.count) || 0,
        suspended: Number(countFacet?.suspended?.[0]?.count) || 0,
      },
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    },
  });
}

/** GET /api/admin/users/:id - one member with their recent orders. */
export async function adminGetUser(req: Request, res: Response) {
  const { id } = adminIdParamsSchema.parse(req.params);
  const userId = new Types.ObjectId(id);

  const raw = await User.findById(userId)
    .select(
      "name email phone address profileImage image role sellerStatus businessName businessDescription isBanned isSuspended createdAt updatedAt"
    )
    .lean();
  if (!raw) throw new AppError("User not found.", 404);

  const [orderDocs, ordersCount, listingsCount] = await Promise.all([
    Order.find({ buyerId: userId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(20)
      .populate(ORDER_POPULATE)
      .lean(),
    Order.countDocuments({ buyerId: userId }),
    Listing.countDocuments({ sellerId: userId, status: { $ne: "removed" } }),
  ]);

  res.json({
    success: true,
    data: {
      user: {
        ...serializeAdminUser({
          ...(raw as unknown as RawUser),
          ordersCount,
          listingsCount,
        }),
        ordersCount,
      },
      orders: await serializeOrders(orderDocs),
    },
  });
}

/** PATCH /api/admin/users/:id/status - ban or unban a member account. */
export async function adminUpdateUserStatus(req: Request, res: Response) {
  const { id } = adminIdParamsSchema.parse(req.params);
  const { action } = adminUserStatusSchema.parse(req.body);

  const user = await User.findById(id);
  if (!user) throw new AppError("User not found.", 404);
  if (user.role === "admin") {
    throw new AppError("Admin accounts can't be banned or unbanned.", 400);
  }

  user.isBanned = action === "ban";
  await user.save();

  res.json({
    success: true,
    message:
      action === "ban"
        ? "Account banned. The member can no longer sign in or use the marketplace."
        : "Account unbanned. The member can sign in again.",
    data: { user: serializeAdminUser(user.toObject() as unknown as RawUser) },
  });
}

/** PATCH /api/admin/users/:id/promote - promote a buyer to an approved seller. */
export async function adminPromoteUser(req: Request, res: Response) {
  const { id } = adminIdParamsSchema.parse(req.params);
  promoteUserSchema.parse(req.body ?? {});

  const user = await User.findById(id);
  if (!user) throw new AppError("User not found.", 404);
  if (user.role === "admin") {
    throw new AppError("Admin accounts can't be promoted to sellers.", 400);
  }
  if (user.role === "seller") {
    throw new AppError("This account is already a seller.", 400);
  }
  if (user.isBanned) {
    throw new AppError("Banned accounts can't be promoted. Unban the account first.", 400);
  }

  user.role = "seller";
  user.sellerStatus = "approved";
  user.isSuspended = false;
  await user.save();

  await notify({
    userId: user._id,
    type: "seller_promoted",
    title: "You're now a verified seller",
    message:
      "An admin promoted your account to an approved seller. You can start listing items right away.",
    link: "/dashboard/seller",
  });

  res.json({
    success: true,
    message: "Member promoted to an approved seller.",
    data: { user: serializeAdminUser(user.toObject() as unknown as RawUser) },
  });
}
