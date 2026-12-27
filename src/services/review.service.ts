import { Types, type PopulateOptions, type QueryFilter } from "mongoose";
import { Review, type IReview } from "../models/index.js";

export type RatingDistribution = Record<"1" | "2" | "3" | "4" | "5", number>;

export interface RatingSummary {
  average: number;
  count: number;
  distribution: RatingDistribution;
}

export interface SerializedReviewReviewer {
  id: string;
  name: string;
  image: string;
}

export interface SerializedReviewListing {
  id: string;
  title: string;
  status: string;
  image: string;
}

export interface SerializedReview extends Record<string, unknown> {
  id: string;
  orderId: string;
  rating: number;
  comment: string;
  createdAt: string;
  verified: true;
  reviewer: SerializedReviewReviewer;
  listing: SerializedReviewListing | null;
}

export interface ReviewPageOptions {
  /** Include the reviewed listing snapshot (seller shop + seller dashboard views). */
  withListing?: boolean;
}

const REVIEWER_SELECT = "name profileImage image";
const LISTING_SELECT = "title status images";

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

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return "";
}

function reviewerOf(value: unknown): SerializedReviewReviewer {
  const record = plainRecord(value);
  if (!record || record.name === undefined) {
    return { id: refId(value), name: "Bechedaw buyer", image: "" };
  }
  return {
    id: String(record._id ?? ""),
    name: text(record.name),
    image: text(record.profileImage) || text(record.image),
  };
}

function listingOf(value: unknown): SerializedReviewListing | null {
  const record = plainRecord(value);
  if (!record || record.title === undefined) return null;
  const images = Array.isArray(record.images)
    ? record.images.filter((image): image is string => typeof image === "string")
    : [];
  return {
    id: String(record._id ?? ""),
    title: text(record.title),
    status: text(record.status),
    image: images[0] ?? "",
  };
}

/** Reviews always prove a delivered, paid purchase - hence `verified: true`. */
export function serializeReview(
  raw: object,
  options: ReviewPageOptions = {}
): SerializedReview {
  const record = raw as Record<string, unknown>;
  return {
    id: String(record._id),
    orderId: refId(record.orderId),
    rating: typeof record.rating === "number" ? record.rating : Number(record.rating) || 0,
    comment: text(record.comment),
    createdAt: toIso(record.createdAt),
    verified: true,
    reviewer: reviewerOf(record.reviewerId),
    listing: options.withListing ? listingOf(record.listingId) : null,
  };
}

/** Population shared by every review list (reviewer identity + optional listing). */
export function reviewPopulate(withListing = false): PopulateOptions[] {
  const populate: PopulateOptions[] = [
    { path: "reviewerId", select: REVIEWER_SELECT },
  ];
  if (withListing) {
    populate.push({ path: "listingId", select: LISTING_SELECT });
  }
  return populate;
}

/** Average, total and 1-5 star distribution for any review filter. */
export async function getRatingSummary(
  filter: QueryFilter<IReview>
): Promise<RatingSummary> {
  const rows = await Review.aggregate<{ _id: number; count: number }>([
    { $match: filter },
    { $group: { _id: "$rating", count: { $sum: 1 } } },
  ]);

  const distribution: RatingDistribution = { "1": 0, "2": 0, "3": 0, "4": 0, "5": 0 };
  let count = 0;
  let total = 0;

  for (const row of rows) {
    const key = String(Math.round(Number(row._id)));
    if (!(key in distribution)) continue;
    distribution[key as keyof RatingDistribution] = row.count;
    count += row.count;
    total += row.count * Number(row._id);
  }

  return {
    average: count > 0 ? Math.round((total / count) * 10) / 10 : 0,
    count,
    distribution,
  };
}

/** Newest-first review page with its rating summary and pagination meta. */
export async function findReviewsPage(
  filter: QueryFilter<IReview>,
  page: number,
  limit: number,
  options: ReviewPageOptions = {}
) {
  const skip = (page - 1) * limit;
  const [summary, docs] = await Promise.all([
    getRatingSummary(filter),
    Review.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
      .populate(reviewPopulate(Boolean(options.withListing)))
      .lean(),
  ]);

  return {
    reviews: docs.map((doc) => serializeReview(doc, options)),
    summary,
    pagination: {
      page,
      limit,
      total: summary.count,
      totalPages: Math.ceil(summary.count / limit),
    },
  };
}
