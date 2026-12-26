import { Router } from "express";
import {
  adminGetOrder,
  adminListOrders,
  adminRefundOrder,
} from "../controllers/admin-order.controller.js";
import {
  adminGetStats,
  adminListSellers,
  adminModerateSeller,
} from "../controllers/seller.controller.js";
import {
  adminListListings,
  moderateListing,
} from "../controllers/listing.controller.js";
import { adminOnly } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const adminRouter = Router();

adminRouter.get("/stats", ...adminOnly, asyncHandler(adminGetStats));

adminRouter.get("/listings", ...adminOnly, asyncHandler(adminListListings));
adminRouter.patch("/listings/:id", ...adminOnly, asyncHandler(moderateListing));

adminRouter.get("/sellers", ...adminOnly, asyncHandler(adminListSellers));
adminRouter.patch("/sellers/:userId", ...adminOnly, asyncHandler(adminModerateSeller));

adminRouter.get("/orders", ...adminOnly, asyncHandler(adminListOrders));
adminRouter.get("/orders/:id", ...adminOnly, asyncHandler(adminGetOrder));
adminRouter.post("/orders/:id/refund", ...adminOnly, asyncHandler(adminRefundOrder));
