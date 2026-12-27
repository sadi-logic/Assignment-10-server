import { Router } from "express";
import { createReview } from "../controllers/review.controller.js";
import { authenticate } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const reviewRouter = Router();

// Any signed-in member who owns a delivered, paid order can review it.
reviewRouter.post("/", authenticate, asyncHandler(createReview));
