import type { Request, Response } from "express";
import { Listing, User } from "../models/index.js";
import { getRatingSummary } from "../services/review.service.js";
import { AppError } from "../utils/AppError.js";
import { objectIdSchema } from "../validators/listing.validator.js";

const PUBLIC_STATUSES = ["approved", "active"] as const;

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** GET /api/sellers/:id - public shop profile for an approved seller. */
export async function getSellerProfile(req: Request, res: Response) {
  const id = objectIdSchema.parse(req.params.id);

  const seller = await User.findOne({
    _id: id,
    role: "seller",
    sellerStatus: "approved",
  })
    .select("name businessName businessDescription profileImage image createdAt")
    .lean();
  if (!seller) throw new AppError("Seller not found.", 404);

  const [listingCount, rating] = await Promise.all([
    Listing.countDocuments({
      sellerId: seller._id,
      status: { $in: PUBLIC_STATUSES },
    }),
    getRatingSummary({ sellerId: seller._id }),
  ]);

  res.json({
    success: true,
    data: {
      seller: {
        id: String(seller._id),
        name: text(seller.name),
        businessName: text(seller.businessName),
        businessDescription: text(seller.businessDescription),
        profileImage: text(seller.profileImage) || text(seller.image),
        verified: true,
        memberSince: seller.createdAt ? new Date(seller.createdAt).toISOString() : null,
        listingCount,
        rating,
      },
    },
  });
}
