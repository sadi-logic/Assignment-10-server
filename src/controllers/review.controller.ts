import type { Request, Response } from "express";
import { Types, type QueryFilter } from "mongoose";
import { Listing, Order, Review, User, type IReview } from "../models/index.js";
import {
  findReviewsPage,
  getRatingSummary,
  reviewPopulate,
  serializeReview,
} from "../services/review.service.js";
import { AppError } from "../utils/AppError.js";
import { objectIdSchema } from "../validators/listing.validator.js";
import {
  createReviewSchema,
  reviewListQuerySchema,
} from "../validators/review.validator.js";

const PUBLIC_STATUSES = ["approved", "active"] as const;

function requireUserId(req: Request): string {
  if (!req.user) throw new AppError("Authentication required. Please log in.", 401);
  return req.user.id;
}

/** POST /api/reviews - leave one review for a delivered, paid order. */
export async function createReview(req: Request, res: Response) {
  const userId = requireUserId(req);
  const payload = createReviewSchema.parse(req.body);

  const order = await Order.findOne({
    _id: payload.orderId,
    buyerId: new Types.ObjectId(userId),
  }).lean();
  if (!order) throw new AppError("Order not found.", 404);

  if (order.paymentStatus !== "paid") {
    throw new AppError("Only paid orders can be reviewed.", 400);
  }
  if (order.status !== "delivered") {
    throw new AppError("You can review this order once it has been delivered.", 400);
  }

  const existing = await Review.findOne({ orderId: order._id }).select("_id").lean();
  if (existing) {
    throw new AppError("You've already reviewed this order.", 409);
  }

  let created;
  try {
    created = await Review.create({
      orderId: order._id,
      reviewerId: order.buyerId,
      sellerId: order.sellerId,
      listingId: order.listingId,
      rating: payload.rating,
      comment: payload.comment,
    });
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      throw new AppError("You've already reviewed this order.", 409);
    }
    throw error;
  }

  const populated = await Review.findById(created._id)
    .populate(reviewPopulate(false))
    .lean();

  res.status(201).json({
    success: true,
    message: "Thanks! Your review is live.",
    data: { review: serializeReview(populated ?? created.toObject()) },
  });
}

/** GET /api/listings/:id/reviews - public reviews + rating summary for a listing. */
export async function listListingReviews(req: Request, res: Response) {
  const id = objectIdSchema.parse(req.params.id);
  const query = reviewListQuerySchema.parse(req.query);

  const listing = await Listing.findOne({
    _id: id,
    status: { $in: PUBLIC_STATUSES },
  })
    .select("_id sellerId")
    .lean();
  if (!listing) throw new AppError("This listing is no longer available.", 404);

  const filter: QueryFilter<IReview> = { listingId: listing._id };
  const [page, sellerRating] = await Promise.all([
    findReviewsPage(filter, query.page, query.limit, { withListing: false }),
    getRatingSummary({ sellerId: listing.sellerId }),
  ]);

  res.json({
    success: true,
    data: {
      reviews: page.reviews,
      summary: page.summary,
      sellerRating,
      pagination: page.pagination,
    },
  });
}

/** GET /api/sellers/:id/reviews - public reviews left for an approved seller. */
export async function listSellerReviews(req: Request, res: Response) {
  const id = objectIdSchema.parse(req.params.id);
  const query = reviewListQuerySchema.parse(req.query);

  const seller = await User.findOne({
    _id: id,
    role: "seller",
    sellerStatus: "approved",
  })
    .select("_id")
    .lean();
  if (!seller) throw new AppError("Seller not found.", 404);

  const page = await findReviewsPage(
    { sellerId: seller._id },
    query.page,
    query.limit,
    { withListing: true }
  );

  res.json({
    success: true,
    data: {
      reviews: page.reviews,
      summary: page.summary,
      pagination: page.pagination,
    },
  });
}

/** GET /api/seller/reviews - the signed-in approved seller's own reviews. */
export async function listMySellerReviews(req: Request, res: Response) {
  const userId = requireUserId(req);
  const query = reviewListQuerySchema.parse(req.query);

  const page = await findReviewsPage(
    { sellerId: new Types.ObjectId(userId) },
    query.page,
    query.limit,
    { withListing: true }
  );

  res.json({
    success: true,
    data: {
      reviews: page.reviews,
      summary: page.summary,
      pagination: page.pagination,
    },
  });
}
