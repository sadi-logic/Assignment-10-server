import { Router } from "express";
import {
  getMyApplication,
  submitMyApplication,
} from "../controllers/seller.controller.js";
import { authenticate } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const sellerRouter = Router();

// Any signed-in member (buyer, pending/rejected seller) can read or submit their application.
sellerRouter.get("/me", authenticate, asyncHandler(getMyApplication));
sellerRouter.put("/me", authenticate, asyncHandler(submitMyApplication));
