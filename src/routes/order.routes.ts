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

/** Checkout and order history are for buyer accounts only. */
const buyerOnly = [authenticate, requireRole("user")];

orderRouter.post("/", ...buyerOnly, asyncHandler(createOrderCheckout));
orderRouter.get("/", ...buyerOnly, asyncHandler(listMyOrders));
orderRouter.post("/:id/cancel", ...buyerOnly, asyncHandler(cancelMyOrder));
orderRouter.get("/:id", ...buyerOnly, asyncHandler(getMyOrder));
