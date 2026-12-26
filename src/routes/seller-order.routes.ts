import { Router } from "express";
import {
  getSellerOrder,
  listSellerOrders,
  updateSellerOrder,
} from "../controllers/seller-order.controller.js";
import { sellerOnly } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const sellerOrderRouter = Router();

// Approved sellers only: incoming sales and fulfilment status transitions.
sellerOrderRouter.use(...sellerOnly);

sellerOrderRouter.get("/", asyncHandler(listSellerOrders));
sellerOrderRouter.get("/:id", asyncHandler(getSellerOrder));
sellerOrderRouter.patch("/:id", asyncHandler(updateSellerOrder));
