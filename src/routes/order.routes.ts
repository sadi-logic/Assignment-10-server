import { Router } from "express";
import {
  cancelMyOrder,
  createOrderCheckout,
  getMyOrder,
  listMyOrders,
} from "../controllers/order.controller.js";
import { authenticate, requireRole } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const orderRouter = Router();

/** Checkout and order history are for buyers; sellers can buy from other shops too. */
const buyerAccess = [authenticate, requireRole("user", "seller")];

orderRouter.post("/", ...buyerAccess, asyncHandler(createOrderCheckout));
orderRouter.get("/", ...buyerAccess, asyncHandler(listMyOrders));
orderRouter.post("/:id/cancel", ...buyerAccess, asyncHandler(cancelMyOrder));
orderRouter.get("/:id", ...buyerAccess, asyncHandler(getMyOrder));
