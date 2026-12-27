import { Router } from "express";
import { listMySellerReviews } from "../controllers/review.controller.js";
import { sellerOnly } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const sellerReviewRouter = Router();

// Approved sellers only: reviews left for their shop.
sellerReviewRouter.use(...sellerOnly);
sellerReviewRouter.get("/", asyncHandler(listMySellerReviews));
