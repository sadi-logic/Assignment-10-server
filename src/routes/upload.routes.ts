import { Router } from "express";
import {
  uploadListingPhoto,
  uploadProfileAvatar,
  uploadVerificationDocument,
} from "../controllers/upload.controller.js";
import { authenticate, requireRole, sellerOnly } from "../middlewares/auth.js";
import { singleImageUpload } from "../middlewares/upload.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const uploadRouter = Router();

// Profile photo: any signed-in (non-banned) member.
uploadRouter.post(
  "/avatar",
  authenticate,
  singleImageUpload(),
  asyncHandler(uploadProfileAvatar)
);

// Listing photos: authenticated + approved, non-suspended sellers only.
uploadRouter.post(
  "/listing",
  ...sellerOnly,
  singleImageUpload(),
  asyncHandler(uploadListingPhoto)
);

// Seller verification documents: buyers and sellers (admins never apply).
uploadRouter.post(
  "/document",
  authenticate,
  requireRole("user", "seller"),
  singleImageUpload(),
  asyncHandler(uploadVerificationDocument)
);
