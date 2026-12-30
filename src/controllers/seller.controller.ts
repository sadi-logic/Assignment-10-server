import type { Request, Response } from "express";
import { Types, type QueryFilter } from "mongoose";
import {
  Listing,
  Order,
  SellerApplication,
  User,
  type ApplicationStatus,
  type IUser,
  type ListingStatus,
  type OrderStatus,
  type SellerStatus,
} from "../models/index.js";
import { LISTING_POPULATE, serializeListing } from "../services/listing.service.js";
import { notify } from "../services/notification.service.js";
import { ORDER_POPULATE, serializeOrders } from "../services/order.service.js";
import {
  DOCUMENT_LABEL,
  DOCUMENT_REF_PREFIX,
  LEGACY_DOCUMENT_MESSAGE,
  LEGACY_DOCUMENT_REF_PREFIX,
  destroyPrivateDocument,
  isOwnedDocumentReference,
  readSellerDocument,
} from "../services/upload.service.js";
import { AppError } from "../utils/AppError.js";
import { escapeRegex } from "../utils/query.js";
import { adminSellerAccessSchema } from "../validators/admin.validator.js";
import {
  adminSellersQuerySchema,
  moderateSellerSchema,
  sellerApplicationSchema,
} from "../validators/seller.validator.js";

function requireUserId(req: Request): string {
  if (!req.user) throw new AppError("Authentication required. Please log in.", 401);
  return req.user.id;
}

function paginationMeta(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

type RawDoc = Record<string, unknown>;

function asRecord(raw: object): RawDoc {
  return raw as unknown as RawDoc;
}

function serializeApplication(raw: object): RawDoc {
  const { __v: _version, _id, userId, ...rest } = asRecord(raw);
  const stored = typeof rest.nidOrDocument === "string" ? rest.nidOrDocument : "";
  const documentLegacy = stored.startsWith(LEGACY_DOCUMENT_REF_PREFIX);
  const documentUploaded = stored.startsWith(DOCUMENT_REF_PREFIX) || documentLegacy;
  return {
    ...rest,
    // Private document references never leave the server; uploaded files are
    // only reachable through the admin-only document endpoint.
    nidOrDocument: documentUploaded ? DOCUMENT_LABEL : stored,
    documentUploaded,
    documentLegacy,
    id: String(_id),
    userId: String(userId),
  };
}

function serializeSeller(raw: object, application: object | null, admin?: object | null) {
  const { __v: _version, _id, ...rest } = asRecord(raw);
  const adminRaw = admin ? asRecord(admin) : null;
  const adminDoc = adminRaw
    ? {
        id: String(adminRaw._id),
        name: typeof adminRaw.name === "string" ? adminRaw.name : "",
        email: typeof adminRaw.email === "string" ? adminRaw.email : "",
      }
    : null;
  const app: RawDoc | null = application ? serializeApplication(application) : null;
  return {
    ...rest,
    id: String(_id),
    application: app
      ? {
          ...app,
          reviewedBy: app.reviewedBy && adminDoc ? adminDoc : null,
        }
      : null,
  };
}

/* ------------------------------------------------------------------ */
/* Seller onboarding (authenticated member)                            */
/* ------------------------------------------------------------------ */

/** GET /api/seller-applications/me — the caller's application and seller status. */
export async function getMyApplication(req: Request, res: Response) {
  const userId = requireUserId(req);
  const objectId = new Types.ObjectId(userId);

  const [user, application] = await Promise.all([
    User.findById(objectId)
      .select("role sellerStatus businessName businessDescription")
      .lean(),
    SellerApplication.findOne({ userId: objectId }).sort({ updatedAt: -1 }).lean(),
  ]);
  if (!user) throw new AppError("Account no longer exists.", 404);

  res.json({
    success: true,
    data: {
      application: application ? serializeApplication(application) : null,
      seller: {
        role: user.role,
        sellerStatus: user.sellerStatus ?? null,
        businessName: user.businessName ?? "",
        businessDescription: user.businessDescription ?? "",
      },
    },
  });
}

/**
 * PUT /api/seller-applications/me — submit (or update / resubmit) a seller
 * application. Buyers are upgraded to the `seller` role in `pending` state;
 * they stay blocked from listing until an admin approves them.
 */
export async function submitMyApplication(req: Request, res: Response) {
  const userId = requireUserId(req);
  const payload = sellerApplicationSchema.parse(req.body);

  const user = await User.findById(userId);
  if (!user) throw new AppError("Account no longer exists.", 404);
  if (user.isBanned) {
    throw new AppError("Your account has been banned. Please contact support.", 403);
  }
  if (user.role === "admin") {
    throw new AppError("Admin accounts can't apply to become a seller.", 400);
  }
  if (user.role === "seller" && user.sellerStatus === "approved") {
    throw new AppError(
      "Your seller account is already approved. Manage your listings from the seller dashboard.",
      400
    );
  }

  const objectId = new Types.ObjectId(userId);
  const existing = await SellerApplication.findOne({ userId: objectId }).sort({
    updatedAt: -1,
  });
  const wasRejected =
    existing?.status === "rejected" || user.sellerStatus === "rejected";

  const existingDoc =
    typeof existing?.nidOrDocument === "string" ? existing.nidOrDocument : "";
  const requestedDoc = (payload.nidOrDocument ?? "").trim();
  let documentRef: string;

  if (!requestedDoc) {
    // Re-applying without choosing a new file keeps the private document on file.
    if (existingDoc.startsWith(DOCUMENT_REF_PREFIX)) {
      documentRef = existingDoc;
    } else if (existingDoc.startsWith(LEGACY_DOCUMENT_REF_PREFIX)) {
      throw new AppError(
        "Your previous document was stored on the old upload service and can no longer be opened. Upload your document again.",
        400
      );
    } else {
      throw new AppError("Upload a photo or scan of your NID or business document.", 400);
    }
  } else if (requestedDoc.startsWith(DOCUMENT_REF_PREFIX)) {
    if (!(await isOwnedDocumentReference(requestedDoc, userId))) {
      throw new AppError(
        "That document upload could not be verified. Please upload the file again.",
        400
      );
    }
    documentRef = requestedDoc;
  } else if (requestedDoc.startsWith(LEGACY_DOCUMENT_REF_PREFIX)) {
    throw new AppError(
      "Old Cloudinary document references can't be used. Upload your document again.",
      400
    );
  } else {
    // Legacy text reference (NID number or link) is still accepted.
    documentRef = requestedDoc;
  }

  const replacedDoc =
    existingDoc.startsWith(DOCUMENT_REF_PREFIX) && existingDoc !== documentRef
      ? existingDoc
      : "";

  let application;
  let created = false;

  if (existing) {
    existing.businessName = payload.businessName;
    existing.businessDescription = payload.businessDescription;
    existing.nidOrDocument = documentRef;
    existing.status = "pending";
    existing.rejectionReason = "";
    existing.reviewedBy = undefined;
    existing.reviewedAt = undefined;
    await existing.save();
    application = existing;
  } else {
    application = await SellerApplication.create({
      userId: objectId,
      ...payload,
      nidOrDocument: documentRef,
      status: "pending",
      rejectionReason: "",
    });
    created = true;
  }

  if (replacedDoc) {
    await destroyPrivateDocument(replacedDoc);
  }

  // Buyers become pending sellers; rejected/pending sellers return to review.
  user.role = "seller";
  user.sellerStatus = "pending";
  user.businessName = payload.businessName;
  user.businessDescription = payload.businessDescription;
  await user.save();

  res.status(created ? 201 : 200).json({
    success: true,
    message: wasRejected
      ? "Application resubmitted. An admin will review it again."
      : created
        ? "Application submitted. An admin will review it shortly."
        : "Application updated and sent for review.",
    data: {
      application: serializeApplication(application.toObject()),
      seller: {
        role: user.role,
        sellerStatus: user.sellerStatus ?? null,
        businessName: user.businessName ?? "",
        businessDescription: user.businessDescription ?? "",
      },
    },
  });
}

/* ------------------------------------------------------------------ */
/* Admin: seller approvals + overview stats                            */
/* ------------------------------------------------------------------ */

type ApplicationRecord = RawDoc & {
  userId: Types.ObjectId;
  status?: ApplicationStatus;
};

/** GET /api/admin/sellers — seller accounts (with their application) by status. */
export async function adminListSellers(req: Request, res: Response) {
  const query = adminSellersQuerySchema.parse(req.query);

  const filter: QueryFilter<IUser> = { role: "seller" };
  if (query.status !== "all") filter.sellerStatus = query.status;
  if (query.search) {
    const regex = { $regex: escapeRegex(query.search), $options: "i" };
    filter.$or = [{ name: regex }, { email: regex }, { businessName: regex }];
  }

  const skip = (query.page - 1) * query.limit;
  const [total, docs, grouped] = await Promise.all([
    User.countDocuments(filter),
    User.find(filter)
      .sort({ updatedAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .select(
        "name email phone address profileImage role sellerStatus businessName businessDescription isBanned isSuspended createdAt updatedAt"
      )
      .lean(),
    User.aggregate<{ _id: SellerStatus | null; count: number }>([
      { $match: { role: "seller" } },
      { $group: { _id: "$sellerStatus", count: { $sum: 1 } } },
    ]),
  ]);

  const ids = docs.map((doc) => doc._id);
  const applications =
    ids.length > 0
      ? ((await SellerApplication.find({ userId: { $in: ids } })
          .sort({ updatedAt: -1 })
          .lean()) as unknown as ApplicationRecord[])
      : [];

  const latestByUser = new Map<string, ApplicationRecord>();
  for (const application of applications) {
    const key = String(application.userId);
    if (!latestByUser.has(key)) latestByUser.set(key, application);
  }

  const reviewerIds = Array.from(
    new Set(
      applications
        .map((application) => application.reviewedBy)
        .filter((id): id is Types.ObjectId => Boolean(id))
    )
  );
  const reviewers =
    reviewerIds.length > 0
      ? await User.find({ _id: { $in: reviewerIds } }).select("name email").lean()
      : [];
  const reviewerById = new Map<string, RawDoc>(
    reviewers.map((reviewer) => [String(reviewer._id), reviewer as unknown as RawDoc])
  );

  const counts: Record<SellerStatus, number> = { pending: 0, approved: 0, rejected: 0 };
  for (const row of grouped) {
    if (row._id) counts[row._id] = row.count;
  }

  res.json({
    success: true,
    data: {
      sellers: docs.map((doc) => {
        const application = latestByUser.get(String(doc._id)) ?? null;
        const reviewerDoc =
          application?.reviewedBy && typeof application.reviewedBy !== "string"
            ? (reviewerById.get(String(application.reviewedBy)) ?? null)
            : null;
        return serializeSeller(doc, application, reviewerDoc);
      }),
      counts,
      pagination: paginationMeta(query.page, query.limit, total),
    },
  });
}

/** PATCH /api/admin/sellers/:userId — approve or reject a seller application. */
export async function adminModerateSeller(req: Request, res: Response) {
  const adminId = requireUserId(req);
  const targetId = req.params.userId;
  if (typeof targetId !== "string" || !/^[0-9a-fA-F]{24}$/.test(targetId)) {
    throw new AppError("Seller not found.", 404);
  }

  const { action, rejectionReason } = moderateSellerSchema.parse(req.body);

  const user = await User.findById(targetId);
  if (!user) throw new AppError("Seller not found.", 404);
  if (user.role === "admin") {
    throw new AppError("Admin accounts aren't seller applicants.", 400);
  }
  if (user.role !== "seller") {
    throw new AppError("This account isn't a seller applicant.", 400);
  }
  if (user.isBanned) {
    throw new AppError("Banned accounts can't be approved as sellers.", 400);
  }

  const application = await SellerApplication.findOne({ userId: user._id }).sort({
    updatedAt: -1,
  });

  if (action === "approve") {
    if (user.sellerStatus === "approved") {
      throw new AppError("This seller is already approved.", 400);
    }
    user.sellerStatus = "approved";
    if (application) {
      user.businessName = application.businessName;
      user.businessDescription = application.businessDescription;
      application.status = "approved";
      application.reviewedBy = new Types.ObjectId(adminId);
      application.reviewedAt = new Date();
      application.rejectionReason = "";
      await application.save();
    }
  } else {
    if (user.sellerStatus === "approved") {
      throw new AppError(
        "Approved sellers can't be rejected from the application queue.",
        400
      );
    }
    if (user.sellerStatus === "rejected") {
      throw new AppError("This seller application is already rejected.", 400);
    }
    user.sellerStatus = "rejected";
    if (application) {
      application.status = "rejected";
      application.reviewedBy = new Types.ObjectId(adminId);
      application.reviewedAt = new Date();
      application.rejectionReason = rejectionReason ?? "";
      await application.save();
    }
  }

  await user.save();

  if (action === "approve") {
    await notify({
      userId: user._id,
      type: "seller_approved",
      title: "Your seller account is approved",
      message: "You can now publish listings and start selling on Bechedaw.",
      link: "/dashboard/seller/listings/new",
    });
  } else {
    await notify({
      userId: user._id,
      type: "seller_rejected",
      title: "Your seller application needs changes",
      message: rejectionReason
        ? `Reason: ${rejectionReason}`
        : "Update your shop details and resubmit your application for review.",
      link: "/become-seller",
    });
  }

  const admin = await User.findById(adminId).select("name email").lean();

  res.json({
    success: true,
    message:
      action === "approve"
        ? "Seller approved. They can now publish listings."
        : "Seller application rejected.",
    data: {
      seller: serializeSeller(
        user.toObject(),
        application ? application.toObject() : null,
        admin ?? null
      ),
    },
  });
}

/** GET /api/admin/stats — headline counts for the admin overview. */
export async function adminGetStats(_req: Request, res: Response) {
  const [
    totalUsers,
    adminCount,
    sellerGroups,
    listingGroups,
    featuredListings,
    orderGroups,
    paidOrderTotals,
  ] = await Promise.all([
    User.countDocuments({}),
    User.countDocuments({ role: "admin" }),
    User.aggregate<{ _id: SellerStatus | null; count: number }>([
      { $match: { role: "seller" } },
      { $group: { _id: "$sellerStatus", count: { $sum: 1 } } },
    ]),
    Listing.aggregate<{ _id: ListingStatus; count: number }>([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Listing.countDocuments({ isFeatured: true }),
    Order.aggregate<{ _id: OrderStatus; count: number }>([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
    Order.aggregate<{ _id: null; total: number; count: number }>([
      { $match: { paymentStatus: "paid" } },
      { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } },
    ]),
  ]);

  const sellerCounts: Record<SellerStatus, number> = {
    pending: 0,
    approved: 0,
    rejected: 0,
  };
  for (const row of sellerGroups) {
    if (row._id) sellerCounts[row._id] = row.count;
  }

  const listingCounts: Record<ListingStatus, number> = {
    pending: 0,
    approved: 0,
    rejected: 0,
    sold: 0,
    active: 0,
    removed: 0,
  };
  for (const row of listingGroups) {
    if (row._id) listingCounts[row._id] = row.count;
  }

  const sellerTotal = sellerCounts.pending + sellerCounts.approved + sellerCounts.rejected;
  const listingTotal = Object.values(listingCounts).reduce((sum, count) => sum + count, 0);

  const orderCounts: Record<OrderStatus, number> = {
    pending: 0,
    confirmed: 0,
    shipped: 0,
    delivered: 0,
    cancelled: 0,
    refunded: 0,
  };
  for (const row of orderGroups) {
    if (row._id) orderCounts[row._id] = row.count;
  }
  const totalOrders = Object.values(orderCounts).reduce((sum, count) => sum + count, 0);

  res.json({
    success: true,
    data: {
      users: {
        total: totalUsers,
        admins: adminCount,
        buyers: Math.max(0, totalUsers - sellerTotal - adminCount),
        sellers: { total: sellerTotal, ...sellerCounts },
      },
      listings: {
        total: listingTotal,
        ...listingCounts,
        featured: featuredListings,
      },
      orders: {
        total: totalOrders,
        ...orderCounts,
        paid: paidOrderTotals[0]?.count ?? 0,
        paidVolume: paidOrderTotals[0]?.total ?? 0,
      },
    },
  });
}

/** GET /api/admin/sellers/:userId - one seller with their listings and sales. */
export async function adminGetSellerDetail(req: Request, res: Response) {
  const targetId = req.params.userId;
  if (typeof targetId !== "string" || !/^[0-9a-fA-F]{24}$/.test(targetId)) {
    throw new AppError("Seller not found.", 404);
  }
  const userId = new Types.ObjectId(targetId);

  const rawSeller = await User.findOne({ _id: userId, role: "seller" })
    .select(
      "name email phone address profileImage role sellerStatus businessName businessDescription isBanned isSuspended createdAt updatedAt"
    )
    .lean();
  if (!rawSeller) throw new AppError("Seller not found.", 404);

  const [application, listings, sales] = await Promise.all([
    SellerApplication.findOne({ userId }).sort({ updatedAt: -1 }).lean(),
    Listing.find({ sellerId: userId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(50)
      .populate(LISTING_POPULATE)
      .lean(),
    Order.find({ sellerId: userId })
      .sort({ createdAt: -1, _id: -1 })
      .limit(50)
      .populate(ORDER_POPULATE)
      .lean(),
  ]);

  const serializedSales = await serializeOrders(sales);
  const paidSales = serializedSales.filter(
    (order) => order.paymentStatus === "paid" && order.status !== "refunded"
  );
  const revenue = paidSales.reduce((sum, order) => sum + Number(order.amount || 0), 0);

  let reviewer: object | null = null;
  if (application?.reviewedBy) {
    reviewer = await User.findById(application.reviewedBy).select("name email").lean();
  }

  res.json({
    success: true,
    data: {
      seller: serializeSeller(rawSeller, application ?? null, reviewer),
      listings: listings.map(serializeListing),
      sales: serializedSales,
      stats: {
        listings: listings.length,
        liveListings: listings.filter((doc) =>
          ["approved", "active"].includes(String(doc.status))
        ).length,
        soldListings: listings.filter((doc) => doc.status === "sold").length,
        orders: serializedSales.length,
        paidOrders: paidSales.length,
        revenue: Math.round(revenue * 100) / 100,
      },
    },
  });
}

/**
 * GET /api/admin/sellers/:userId/document - streams the seller's private NID /
 * business document straight from MongoDB to an authenticated admin. Responses
 * are never cached (`Cache-Control: no-store`). Old Cloudinary references
 * return a clear 410 message instead of a broken file.
 */
export async function adminGetSellerDocument(req: Request, res: Response) {
  const targetId = req.params.userId;
  if (typeof targetId !== "string" || !/^[0-9a-fA-F]{24}$/.test(targetId)) {
    throw new AppError("Seller not found.", 404);
  }
  const userId = new Types.ObjectId(targetId);

  const seller = await User.findOne({ _id: userId, role: "seller" }).select("_id").lean();
  if (!seller) throw new AppError("Seller not found.", 404);

  const application = await SellerApplication.findOne({ userId })
    .sort({ updatedAt: -1 })
    .select("nidOrDocument")
    .lean();
  const stored =
    typeof application?.nidOrDocument === "string" ? application.nidOrDocument : "";

  if (stored.startsWith(LEGACY_DOCUMENT_REF_PREFIX)) {
    res.setHeader("Cache-Control", "no-store");
    throw new AppError(LEGACY_DOCUMENT_MESSAGE, 410);
  }
  if (!stored.startsWith(DOCUMENT_REF_PREFIX)) {
    throw new AppError("No uploaded document is on file for this seller.", 404);
  }

  const document = await readSellerDocument(stored, targetId);
  if (!document) {
    throw new AppError(
      "The uploaded document could not be found. Ask the seller to upload it again.",
      404
    );
  }

  const extension = document.format;
  res.setHeader("Content-Type", document.mimeType);
  res.setHeader(
    "Content-Disposition",
    `inline; filename="seller-document-${targetId}.${extension}"`
  );
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Length", String(document.bytes));
  res.status(200).send(document.data);
}

/** PATCH /api/admin/sellers/:userId/access - suspend, unsuspend, ban or unban a seller. */
export async function adminUpdateSellerAccess(req: Request, res: Response) {
  const adminId = requireUserId(req);
  const targetId = req.params.userId;
  if (typeof targetId !== "string" || !/^[0-9a-fA-F]{24}$/.test(targetId)) {
    throw new AppError("Seller not found.", 404);
  }
  const { action } = adminSellerAccessSchema.parse(req.body);

  const user = await User.findById(targetId);
  if (!user) throw new AppError("Seller not found.", 404);
  if (user.role === "admin") {
    throw new AppError("Admin accounts can't be moderated as sellers.", 400);
  }
  if (user.role !== "seller") {
    throw new AppError("Only seller accounts can be suspended or banned here.", 400);
  }

  let message: string;
  if (action === "suspend") {
    if (user.isBanned) {
      throw new AppError("This seller is banned. Unban the account before suspending it.", 400);
    }
    if (user.isSuspended) {
      throw new AppError("This seller is already suspended.", 400);
    }
    user.isSuspended = true;
    message = "Seller suspended. They can still buy, but can't list or fulfil orders.";
  } else if (action === "unsuspend") {
    if (!user.isSuspended) {
      throw new AppError("This seller isn't suspended.", 400);
    }
    user.isSuspended = false;
    message = "Seller suspension lifted.";
  } else if (action === "ban") {
    if (user.isBanned) {
      throw new AppError("This seller is already banned.", 400);
    }
    user.isBanned = true;
    user.isSuspended = false;
    message = "Seller banned. They can no longer sign in to Bechedaw.";
  } else {
    if (!user.isBanned) {
      throw new AppError("This seller isn't banned.", 400);
    }
    user.isBanned = false;
    message = "Seller ban lifted. They can sign in again.";
  }

  await user.save();

  if (action === "suspend") {
    await notify({
      userId: user._id,
      type: "seller_suspended",
      title: "Your seller account is suspended",
      message:
        "An admin suspended your seller tools. You can still buy on Bechedaw; contact support for help restoring your shop.",
      link: "/dashboard/seller",
    });
  } else if (action === "unsuspend" || action === "unban") {
    await notify({
      userId: user._id,
      type: "seller_approved",
      title: "Your seller account is active again",
      message:
        action === "unban"
          ? "An admin lifted the ban on your account. Welcome back to Bechedaw."
          : "An admin lifted the suspension on your seller account. You can list and sell again.",
      link: "/dashboard/seller",
    });
  }

  const [application, admin] = await Promise.all([
    SellerApplication.findOne({ userId: user._id }).sort({ updatedAt: -1 }).lean(),
    User.findById(adminId).select("name email").lean(),
  ]);

  res.json({
    success: true,
    message,
    data: {
      seller: serializeSeller(
        user.toObject(),
        application ?? null,
        admin ?? null
      ),
    },
  });
}
