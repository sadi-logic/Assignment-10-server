import type { Request, Response } from "express";
import {
  uploadAvatarImage,
  uploadCategoryImage,
  uploadListingImage,
  uploadSellerDocument,
} from "../services/upload.service.js";
import { AppError } from "../utils/AppError.js";

function requireUserId(req: Request): string {
  if (!req.user) throw new AppError("Authentication required. Please log in.", 401);
  return req.user.id;
}

/**
 * POST /api/uploads/avatar - any signed-in member uploads a profile photo.
 * Returns a public imgbb URL that the client then saves through PATCH /api/profile.
 */
export async function uploadProfileAvatar(req: Request, res: Response) {
  const userId = requireUserId(req);
  const upload = await uploadAvatarImage(userId, req.file);

  res.status(201).json({
    success: true,
    message: "Profile photo uploaded.",
    data: { upload },
  });
}

/**
 * POST /api/uploads/listing - an approved, active seller uploads a listing photo.
 * Returns a public imgbb URL that the client stores in `images` on the listing form.
 */
export async function uploadListingPhoto(req: Request, res: Response) {
  const userId = requireUserId(req);
  const upload = await uploadListingImage(userId, req.file);

  res.status(201).json({
    success: true,
    message: "Listing photo uploaded.",
    data: { upload },
  });
}

/**
 * POST /api/uploads/category - an admin uploads a category cover photo.
 * Returns a public imgbb URL that the client stores in the category form.
 */
export async function uploadCategoryPhoto(req: Request, res: Response) {
  const userId = requireUserId(req);
  const upload = await uploadCategoryImage(userId, req.file);

  res.status(201).json({
    success: true,
    message: "Category image uploaded.",
    data: { upload },
  });
}

/**
 * POST /api/uploads/document - a buyer / seller stores their NID or business
 * document privately in MongoDB and receives an opaque reference
 * (`db:doc:...`) to submit with their seller application. The file itself is
 * never publicly reachable; only admins can read it through the API.
 */
export async function uploadVerificationDocument(req: Request, res: Response) {
  const userId = requireUserId(req);
  const document = await uploadSellerDocument(userId, req.file);

  res.status(201).json({
    success: true,
    message: "Document uploaded securely.",
    data: { document },
  });
}
