import { Router } from "express";
import {
  adminListListings,
  moderateListing,
} from "../controllers/listing.controller.js";
import { adminOnly } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const adminRouter = Router();

adminRouter.get("/listings", ...adminOnly, asyncHandler(adminListListings));
adminRouter.patch("/listings/:id", ...adminOnly, asyncHandler(moderateListing));
