import type { Request, Response } from "express";
import { User } from "../models/index.js";
import { AppError } from "../utils/AppError.js";
import { updateProfileSchema } from "../validators/seller.validator.js";

function requireUserId(req: Request): string {
  if (!req.user) throw new AppError("Authentication required. Please log in.", 401);
  return req.user.id;
}

function serializeProfile(input: object) {
  const user = input as Record<string, unknown>;
  return {
    id: String(user._id),
    name: typeof user.name === "string" ? user.name : "",
    email: typeof user.email === "string" ? user.email : "",
    phone: typeof user.phone === "string" ? user.phone : "",
    address: typeof user.address === "string" ? user.address : "",
    profileImage:
      (typeof user.profileImage === "string" && user.profileImage) ||
      (typeof user.image === "string" && user.image) ||
      "",
    role: typeof user.role === "string" ? user.role : "user",
    sellerStatus: typeof user.sellerStatus === "string" ? user.sellerStatus : null,
    businessName: typeof user.businessName === "string" ? user.businessName : "",
    businessDescription:
      typeof user.businessDescription === "string" ? user.businessDescription : "",
    createdAt: user.createdAt,
  };
}

const PROFILE_FIELDS =
  "name email phone address profileImage image role sellerStatus businessName businessDescription createdAt";

/** GET /api/profile — the signed-in member's own profile. */
export async function getProfile(req: Request, res: Response) {
  const userId = requireUserId(req);
  const user = await User.findById(userId).select(PROFILE_FIELDS).lean();
  if (!user) throw new AppError("Account no longer exists.", 404);

  res.json({
    success: true,
    data: { profile: serializeProfile(user) },
  });
}

/** PATCH /api/profile — update name, phone, address and profile photo URL. */
export async function updateProfile(req: Request, res: Response) {
  const userId = requireUserId(req);
  const payload = updateProfileSchema.parse(req.body);

  const user = await User.findById(userId);
  if (!user) throw new AppError("Account no longer exists.", 404);

  const wantsBusinessFields =
    payload.businessName !== undefined || payload.businessDescription !== undefined;
  if (wantsBusinessFields && user.role !== "seller") {
    throw new AppError("Only seller accounts can update business details.", 403);
  }

  user.name = payload.name;
  if (payload.phone !== undefined) user.phone = payload.phone;
  if (payload.address !== undefined) user.address = payload.address;
  if (payload.profileImage !== undefined) user.profileImage = payload.profileImage;
  if (user.role === "seller") {
    if (payload.businessName !== undefined) user.businessName = payload.businessName;
    if (payload.businessDescription !== undefined) {
      user.businessDescription = payload.businessDescription;
    }
  }
  await user.save();

  const saved = await User.findById(userId).select(PROFILE_FIELDS).lean();
  if (!saved) throw new AppError("Account no longer exists.", 404);

  res.json({
    success: true,
    message: "Profile updated.",
    data: { profile: serializeProfile(saved) },
  });
}
