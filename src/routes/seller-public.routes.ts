import { Router } from "express";
import { listSellerReviews } from "../controllers/review.controller.js";
import { getSellerProfile } from "../controllers/seller-public.controller.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const sellerPublicRouter = Router();

// Public shop profile + reviews for approved sellers. Reviews first so "/:id"
// does not swallow "/:id/reviews".
sellerPublicRouter.get("/:id/reviews", asyncHandler(listSellerReviews));
sellerPublicRouter.get("/:id", asyncHandler(getSellerProfile));
