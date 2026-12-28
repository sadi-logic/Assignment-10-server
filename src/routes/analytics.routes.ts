import { Router } from "express";
import {
  getAdminAnalytics,
  getBuyerAnalytics,
  getSellerAnalytics,
} from "../controllers/analytics.controller.js";
import { adminOnly, authenticate, sellerOnly } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const analyticsRouter = Router();

analyticsRouter.get("/buyer", authenticate, asyncHandler(getBuyerAnalytics));
analyticsRouter.get("/seller", ...sellerOnly, asyncHandler(getSellerAnalytics));
analyticsRouter.get("/admin", ...adminOnly, asyncHandler(getAdminAnalytics));
