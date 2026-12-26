import { Router } from "express";
import { getProfile, updateProfile } from "../controllers/profile.controller.js";
import { authenticate } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const profileRouter = Router();

profileRouter.get("/", authenticate, asyncHandler(getProfile));
profileRouter.patch("/", authenticate, asyncHandler(updateProfile));
