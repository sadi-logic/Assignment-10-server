import { Router } from "express";
import {
  adminDeleteCategory,
  adminCreateCategory,
  adminListCategories,
  adminUpdateCategory,
} from "../controllers/admin-category.controller.js";
import {
  adminGetOrder,
  adminListOrders,
  adminRefundOrder,
} from "../controllers/admin-order.controller.js";
import { adminListTransactions } from "../controllers/admin-transaction.controller.js";
import {
  adminGetUser,
  adminListUsers,
  adminPromoteUser,
  adminUpdateUserStatus,
} from "../controllers/admin-user.controller.js";
import {
  adminGetSellerDetail,
  adminGetSellerDocument,
  adminGetStats,
  adminListSellers,
  adminModerateSeller,
  adminUpdateSellerAccess,
} from "../controllers/seller.controller.js";
import {
  adminListListings,
  moderateListing,
} from "../controllers/listing.controller.js";
import { adminOnly } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { adminReviewRouter } from "./review.routes.js";

export const adminRouter = Router();

adminRouter.get("/stats", ...adminOnly, asyncHandler(adminGetStats));

adminRouter.get("/listings", ...adminOnly, asyncHandler(adminListListings));
adminRouter.patch("/listings/:id", ...adminOnly, asyncHandler(moderateListing));

adminRouter.get("/sellers", ...adminOnly, asyncHandler(adminListSellers));
adminRouter.get(
  "/sellers/:userId/document",
  ...adminOnly,
  asyncHandler(adminGetSellerDocument)
);
adminRouter.get("/sellers/:userId", ...adminOnly, asyncHandler(adminGetSellerDetail));
adminRouter.patch("/sellers/:userId", ...adminOnly, asyncHandler(adminModerateSeller));
adminRouter.patch(
  "/sellers/:userId/access",
  ...adminOnly,
  asyncHandler(adminUpdateSellerAccess)
);

adminRouter.get("/orders", ...adminOnly, asyncHandler(adminListOrders));
adminRouter.get("/orders/:id", ...adminOnly, asyncHandler(adminGetOrder));
adminRouter.post("/orders/:id/refund", ...adminOnly, asyncHandler(adminRefundOrder));

adminRouter.get("/users", ...adminOnly, asyncHandler(adminListUsers));
adminRouter.get("/users/:id", ...adminOnly, asyncHandler(adminGetUser));
adminRouter.patch("/users/:id/status", ...adminOnly, asyncHandler(adminUpdateUserStatus));
adminRouter.patch("/users/:id/promote", ...adminOnly, asyncHandler(adminPromoteUser));

adminRouter.get("/categories", ...adminOnly, asyncHandler(adminListCategories));
adminRouter.post("/categories", ...adminOnly, asyncHandler(adminCreateCategory));
adminRouter.patch("/categories/:id", ...adminOnly, asyncHandler(adminUpdateCategory));
adminRouter.delete("/categories/:id", ...adminOnly, asyncHandler(adminDeleteCategory));

adminRouter.get("/transactions", ...adminOnly, asyncHandler(adminListTransactions));

adminRouter.use("/reviews", adminReviewRouter);
