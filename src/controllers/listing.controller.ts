import type { Request, Response } from "express";
import { Types, type QueryFilter, type SortOrder } from "mongoose";
import {
  Category,
  Listing,
  Order,
  type IListing,
  type ListingCondition,
  type ListingStatus,
} from "../models/index.js";
import {
  LISTING_POPULATE,
  PUBLIC_LISTING_STATUSES,
  serializeListing,
} from "../services/listing.service.js";
import { notify } from "../services/notification.service.js";
import { AppError } from "../utils/AppError.js";
import { escapeRegex, parseCsv } from "../utils/query.js";
import {
  LISTING_CONDITIONS,
  adminListingsQuerySchema,
  createListingSchema,
  listListingsQuerySchema,
  moderateListingSchema,
  myListingsQuerySchema,
  objectIdSchema,
  updateListingSchema,
} from "../validators/listing.validator.js";

const PUBLIC_STATUSES = PUBLIC_LISTING_STATUSES;

type SortKey = "newest" | "price-asc" | "price-desc" | "popular";

const SORT_MAP: Record<SortKey, Record<string, SortOrder>> = {
  newest: { createdAt: -1, _id: -1 },
  "price-asc": { price: 1, _id: -1 },
  "price-desc": { price: -1, _id: -1 },
  popular: { views: -1, createdAt: -1 },
};

function buildSearchFilter(search: string): QueryFilter<IListing> {
  const regex = { $regex: escapeRegex(search), $options: "i" };
  return { $or: [{ title: regex }, { description: regex }, { location: regex }] };
}

function paginationMeta(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

/** Per-status totals across every listing (used for dashboard tabs). */
async function countListingsByStatus(): Promise<Record<ListingStatus, number>> {
  const grouped = await Listing.aggregate<{ _id: ListingStatus; count: number }>([
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  const counts: Record<ListingStatus, number> = {
    pending: 0,
    approved: 0,
    rejected: 0,
    sold: 0,
    active: 0,
    removed: 0,
  };
  for (const row of grouped) counts[row._id] = row.count;
  return counts;
}

/* ------------------------------------------------------------------ */
/* Public catalog                                                      */
/* ------------------------------------------------------------------ */

/** GET /api/listings — public browse with search, filters, sort and pagination. */
export async function listListings(req: Request, res: Response) {
  const query = listListingsQuerySchema.parse(req.query);
  const filter: QueryFilter<IListing> = { status: { $in: PUBLIC_STATUSES } };

  if (query.featured !== undefined) {
    filter.isFeatured = query.featured === "true";
  }

  if (query.seller) {
    filter.sellerId = new Types.ObjectId(query.seller);
  }

  if (query.categoryId) {
    filter.categoryId = new Types.ObjectId(query.categoryId);
  } else if (query.category) {
    const category = await Category.findOne({ slug: query.category.toLowerCase() })
      .select("_id")
      .lean();

    if (!category) {
      res.json({
        success: true,
        data: {
          listings: [],
          pagination: paginationMeta(query.page, query.limit, 0),
        },
      });
      return;
    }
    filter.categoryId = category._id;
  }

  const conditions = parseCsv(query.condition).filter((value): value is ListingCondition =>
    (LISTING_CONDITIONS as readonly string[]).includes(value)
  );
  if (conditions.length > 0) {
    filter.condition = { $in: conditions };
  }

  if (query.minPrice !== undefined || query.maxPrice !== undefined) {
    filter.price = {
      ...(query.minPrice !== undefined ? { $gte: query.minPrice } : {}),
      ...(query.maxPrice !== undefined ? { $lte: query.maxPrice } : {}),
    };
  }

  if (query.location) {
    filter.location = { $regex: escapeRegex(query.location), $options: "i" };
  }

  if (query.search) {
    Object.assign(filter, buildSearchFilter(query.search));
  }

  const skip = (query.page - 1) * query.limit;
  const [total, docs] = await Promise.all([
    Listing.countDocuments(filter),
    Listing.find(filter)
      .sort(SORT_MAP[query.sort])
      .skip(skip)
      .limit(query.limit)
      .populate(LISTING_POPULATE)
      .lean(),
  ]);

  res.json({
    success: true,
    data: {
      listings: docs.map(serializeListing),
      pagination: paginationMeta(query.page, query.limit, total),
    },
  });
}

/** GET /api/listings/:id — public listing detail; increments the view counter. */
export async function getListingById(req: Request, res: Response) {
  const id = objectIdSchema.parse(req.params.id);

  const listing = await Listing.findOneAndUpdate(
    { _id: id, status: { $in: PUBLIC_STATUSES } },
    { $inc: { views: 1 } },
    { new: true }
  )
    .populate(LISTING_POPULATE)
    .lean();

  if (!listing) {
    throw new AppError("This listing is no longer available.", 404);
  }

  res.json({
    success: true,
    data: { listing: serializeListing(listing) },
  });
}

/* ------------------------------------------------------------------ */
/* Seller own listings (authenticated + approved seller)               */
/* ------------------------------------------------------------------ */

/** GET /api/listings/mine — the signed-in seller's own listings and status counts. */
export async function listMyListings(req: Request, res: Response) {
  const user = req.user;
  if (!user) throw new AppError("Authentication required. Please log in.", 401);

  const query = myListingsQuerySchema.parse(req.query);
  const ownerId = new Types.ObjectId(user.id);

  const filter: QueryFilter<IListing> = { sellerId: ownerId };
  if (query.status) filter.status = query.status;
  if (query.search) {
    const regex = { $regex: escapeRegex(query.search), $options: "i" };
    filter.$or = [{ title: regex }, { description: regex }, { location: regex }];
  }

  const skip = (query.page - 1) * query.limit;
  const [total, docs, grouped] = await Promise.all([
    Listing.countDocuments(filter),
    Listing.find(filter)
      .sort(SORT_MAP[query.sort])
      .skip(skip)
      .limit(query.limit)
      .populate(LISTING_POPULATE)
      .lean(),
    Listing.aggregate<{ _id: ListingStatus; count: number }>([
      { $match: { sellerId: ownerId } },
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]),
  ]);

  const counts: Record<ListingStatus, number> = {
    pending: 0,
    approved: 0,
    rejected: 0,
    sold: 0,
    active: 0,
    removed: 0,
  };
  for (const row of grouped) counts[row._id] = row.count;

  res.json({
    success: true,
    data: {
      listings: docs.map(serializeListing),
      counts,
      pagination: paginationMeta(query.page, query.limit, total),
    },
  });
}

/** POST /api/listings — an approved seller submits a new listing for review. */
/** GET /api/listings/mine/:id � the owner's own listing, whatever its status. */
export async function getMyListingById(req: Request, res: Response) {
  const user = req.user;
  if (!user) throw new AppError("Authentication required. Please log in.", 401);

  const id = objectIdSchema.parse(req.params.id);
  const listing = await Listing.findOne({
    _id: id,
    sellerId: new Types.ObjectId(user.id),
  })
    .populate(LISTING_POPULATE)
    .lean();

  if (!listing) throw new AppError("Listing not found.", 404);

  res.json({
    success: true,
    data: { listing: serializeListing(listing) },
  });
}

export async function createListing(req: Request, res: Response) {
  const user = req.user;
  if (!user) throw new AppError("Authentication required. Please log in.", 401);

  const payload = createListingSchema.parse(req.body);

  const category = await Category.findOne({ _id: payload.categoryId, isActive: true })
    .select("_id")
    .lean();
  if (!category) throw new AppError("Selected category does not exist.", 400);

  const listing = await Listing.create({
    ...payload,
    sellerId: new Types.ObjectId(user.id),
    status: "pending",
    isFeatured: false,
  });
  await listing.populate(LISTING_POPULATE);

  res.status(201).json({
    success: true,
    message: "Listing submitted for review. Our team will approve it shortly.",
    data: { listing: serializeListing(listing.toObject()) },
  });
}

/** PATCH /api/listings/:id — owner edits a listing; it re-enters review. */
export async function updateListing(req: Request, res: Response) {
  const user = req.user;
  if (!user) throw new AppError("Authentication required. Please log in.", 401);

  const id = objectIdSchema.parse(req.params.id);
  const payload = updateListingSchema.parse(req.body);

  const listing = await Listing.findById(id);
  if (!listing) throw new AppError("Listing not found.", 404);
  if (String(listing.sellerId) !== user.id) {
    throw new AppError("You can only edit your own listings.", 403);
  }
  if (listing.status === "sold") {
    throw new AppError("Sold listings can no longer be edited.", 400);
  }
  if (listing.status === "removed") {
    throw new AppError("Listings removed by an admin can no longer be edited.", 400);
  }

  if (payload.categoryId && String(payload.categoryId) !== String(listing.categoryId)) {
    const category = await Category.findOne({ _id: payload.categoryId, isActive: true })
      .select("_id")
      .lean();
    if (!category) throw new AppError("Selected category does not exist.", 400);
  }

  Object.assign(listing, payload);
  // Any edit to an approved listing must be re-checked by an admin.
  listing.status = "pending";
  listing.rejectionReason = "";
  await listing.save();
  await listing.populate(LISTING_POPULATE);

  res.json({
    success: true,
    message: "Listing updated and resubmitted for review.",
    data: { listing: serializeListing(listing.toObject()) },
  });
}

/** DELETE /api/listings/:id — owner removes a listing that has no live orders. */
export async function deleteListing(req: Request, res: Response) {
  const user = req.user;
  if (!user) throw new AppError("Authentication required. Please log in.", 401);

  const id = objectIdSchema.parse(req.params.id);
  const listing = await Listing.findById(id);
  if (!listing) throw new AppError("Listing not found.", 404);
  if (String(listing.sellerId) !== user.id) {
    throw new AppError("You can only delete your own listings.", 403);
  }

  const hasActiveOrder = await Order.exists({
    listingId: listing._id,
    status: { $in: ["pending", "confirmed", "shipped", "delivered"] },
  });
  if (hasActiveOrder) {
    throw new AppError(
      "This listing has an order in progress and can't be deleted.",
      400
    );
  }

  await listing.deleteOne();

  res.json({ success: true, message: "Listing deleted." });
}

/* ------------------------------------------------------------------ */
/* Admin moderation (authenticated admin only)                         */
/* ------------------------------------------------------------------ */

/** GET /api/admin/listings — every listing regardless of status, with filters. */
export async function adminListListings(req: Request, res: Response) {
  const query = adminListingsQuerySchema.parse(req.query);
  const filter: QueryFilter<IListing> = {};

  if (query.status !== "all") filter.status = query.status;
  if (query.featured !== undefined) filter.isFeatured = query.featured === "true";

  if (query.category) {
    const category = await Category.findOne({ slug: query.category.toLowerCase() })
      .select("_id")
      .lean();
    if (!category) {
      res.json({
        success: true,
        data: {
          listings: [],
          counts: await countListingsByStatus(),
          pagination: paginationMeta(query.page, query.limit, 0),
        },
      });
      return;
    }
    filter.categoryId = category._id;
  }

  if (query.search) {
    Object.assign(filter, buildSearchFilter(query.search));
  }

  const skip = (query.page - 1) * query.limit;
  const [total, docs, counts] = await Promise.all([
    Listing.countDocuments(filter),
    Listing.find(filter)
      .sort(SORT_MAP[query.sort])
      .skip(skip)
      .limit(query.limit)
      .populate(LISTING_POPULATE)
      .lean(),
    countListingsByStatus(),
  ]);

  res.json({
    success: true,
    data: {
      listings: docs.map(serializeListing),
      counts,
      pagination: paginationMeta(query.page, query.limit, total),
    },
  });
}

/** PATCH /api/admin/listings/:id — approve, reject, remove or toggle homepage feature. */
export async function moderateListing(req: Request, res: Response) {
  const id = objectIdSchema.parse(req.params.id);
  const { action, rejectionReason } = moderateListingSchema.parse(req.body);

  const listing = await Listing.findById(id);
  if (!listing) throw new AppError("Listing not found.", 404);

  let message: string;

  switch (action) {
    case "approve":
      if (listing.status === "sold") {
        throw new AppError("Sold listings can't be re-approved.", 400);
      }
      if (listing.status === "removed") {
        throw new AppError("Removed listings can't be re-approved.", 400);
      }
      listing.status = "approved";
      listing.rejectionReason = "";
      message = "Listing approved and published.";
      break;
    case "reject":
      if (listing.status === "sold") {
        throw new AppError("Sold listings can't be rejected.", 400);
      }
      if (listing.status === "removed") {
        throw new AppError("Removed listings can't be rejected.", 400);
      }
      listing.status = "rejected";
      listing.rejectionReason = rejectionReason ?? "";
      listing.isFeatured = false;
      message = "Listing rejected.";
      break;
    case "feature":
      if (listing.status !== "approved") {
        throw new AppError("Only approved listings can be featured.", 400);
      }
      listing.isFeatured = true;
      message = "Listing featured on the homepage.";
      break;
    case "unfeature":
      listing.isFeatured = false;
      message = "Listing removed from featured.";
      break;
    case "remove":
      if (listing.status === "removed") {
        throw new AppError("This listing has already been removed.", 400);
      }
      listing.status = "removed";
      listing.isFeatured = false;
      listing.rejectionReason = rejectionReason ?? "Removed by an admin.";
      message = "Listing removed from the marketplace. Order history is preserved.";
      break;
  }

  await listing.save();
  await listing.populate(LISTING_POPULATE);

  if (action === "approve") {
    await notify({
      userId: listing.sellerId,
      type: "listing_approved",
      title: "Your listing is live",
      message: `"${listing.title}" was approved and is now visible to buyers.`,
      link: `/listings/${String(listing._id)}`,
    });
  } else if (action === "reject") {
    await notify({
      userId: listing.sellerId,
      type: "listing_rejected",
      title: "Your listing needs changes",
      message: rejectionReason
        ? `"${listing.title}" was rejected: ${rejectionReason}`
        : `"${listing.title}" was rejected. Edit it and resubmit for review.`,
      link: `/dashboard/seller/listings/${String(listing._id)}/edit`,
    });
  } else if (action === "remove") {
    await notify({
      userId: listing.sellerId,
      type: "listing_removed",
      title: "Your listing was removed",
      message: `"${listing.title}" was removed from the marketplace by an admin. Existing order history is kept.`,
      link: "/dashboard/seller/listings",
    });
  }

  res.json({
    success: true,
    message,
    data: { listing: serializeListing(listing.toObject()) },
  });
}
