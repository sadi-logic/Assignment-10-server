import { Router } from "express";
import {
  adminDeleteReview,
  adminListReviews,
  createReview,
  listMyReviews,
  listTestimonials,
} from "../controllers/review.controller.js";
import { adminOnly, authenticate } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const reviewRouter = Router();

// Public testimonials (registered before "/" for clarity; distinct path).
reviewRouter.get("/testimonials", asyncHandler(listTestimonials));
// Signed-in member's own reviews + creating a verified-purchase review.
reviewRouter.get("/mine", authenticate, asyncHandler(listMyReviews));
reviewRouter.post("/", authenticate, asyncHandler(createReview));

// Admin review moderation.
export const adminReviewRouter = Router();
adminReviewRouter.get("/", ...adminOnly, asyncHandler(adminListReviews));
adminReviewRouter.delete("/:id", ...adminOnly, asyncHandler(adminDeleteReview));
