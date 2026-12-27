import type { PopulateOptions } from "mongoose";
import type { ListingStatus } from "../models/index.js";

/** Statuses that may be shown to the public (catalog, assistant, seller shop). */
export const PUBLIC_LISTING_STATUSES: ListingStatus[] = ["approved", "active"];

/** Shared population for public listing cards (category + seller snapshot). */
export const LISTING_POPULATE: PopulateOptions[] = [
  { path: "categoryId", select: "name slug" },
  { path: "sellerId", select: "name profileImage businessName sellerStatus" },
];

export type SerializedListing = Record<string, unknown> & { id: string };

/** Drops Mongo internals and exposes a string `id` next to `_id`. */
export function serializeListing(raw: object): SerializedListing {
  const { __v: _version, ...rest } = raw as Record<string, unknown>;
  return { ...rest, id: String(rest._id) };
}
