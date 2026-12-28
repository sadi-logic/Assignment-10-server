import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Listing, User } from "../models/index.js";
import { LISTING_POPULATE, serializeListing } from "../services/listing.service.js";
import { AppError } from "../utils/AppError.js";
import { wishlistParamsSchema } from "../validators/admin.validator.js";

function requireUserId(req: Request): string {
  if (!req.user) throw new AppError("Authentication required. Please log in.", 401);
  return req.user.id;
}

function idList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((id) => String(id));
}

/** GET /api/wishlist - the signed-in member's saved listings. */
export async function listWishlist(req: Request, res: Response) {
  const userId = requireUserId(req);
  const user = await User.findById(userId).select("wishlist").lean();
  if (!user) throw new AppError("Account no longer exists.", 404);

  const rawIds = idList(user.wishlist);
  const docs =
    rawIds.length > 0
      ? await Listing.find({
          _id: { $in: user.wishlist },
          status: { $ne: "removed" },
        })
          .populate(LISTING_POPULATE)
          .lean()
      : [];

  const byId = new Map(docs.map((doc) => [String(doc._id), doc]));
  const items: ReturnType<typeof serializeListing>[] = [];
  for (const id of rawIds) {
    const doc = byId.get(id);
    if (doc) items.push(serializeListing(doc));
  }

  res.json({
    success: true,
    data: {
      items,
      ids: items.map((item) => item.id),
      count: items.length,
    },
  });
}

/** POST /api/wishlist/:listingId - save a listing to the member's wishlist. */
export async function addToWishlist(req: Request, res: Response) {
  const userId = requireUserId(req);
  const { listingId } = wishlistParamsSchema.parse(req.params);

  const listing = await Listing.findOne({
    _id: listingId,
    status: { $ne: "removed" },
  })
    .select("_id")
    .lean();
  if (!listing) throw new AppError("This listing is no longer available.", 404);

  const user = await User.findByIdAndUpdate(
    userId,
    { $addToSet: { wishlist: listing._id } },
    { new: true }
  )
    .select("wishlist")
    .lean();
  if (!user) throw new AppError("Account no longer exists.", 404);

  const ids = idList(user.wishlist);
  res.json({
    success: true,
    message: "Saved to your wishlist.",
    data: { ids, count: ids.length },
  });
}

/** DELETE /api/wishlist/:listingId - remove a listing from the wishlist. */
export async function removeFromWishlist(req: Request, res: Response) {
  const userId = requireUserId(req);
  const { listingId } = wishlistParamsSchema.parse(req.params);

  const user = await User.findByIdAndUpdate(
    userId,
    { $pull: { wishlist: new Types.ObjectId(listingId) } },
    { new: true }
  )
    .select("wishlist")
    .lean();
  if (!user) throw new AppError("Account no longer exists.", 404);

  const ids = idList(user.wishlist);
  res.json({
    success: true,
    message: "Removed from your wishlist.",
    data: { ids, count: ids.length },
  });
}
