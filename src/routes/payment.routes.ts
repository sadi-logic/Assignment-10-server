import { Router } from "express";
import {
  confirmCheckoutPayment,
  listMyPayments,
  listSellerPayments,
  stripeWebhook,
} from "../controllers/payment.controller.js";
import { authenticate, sellerOnly } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const paymentRouter = Router();

// Raw body is mounted in app.ts before express.json for signature verification.
paymentRouter.post("/webhook", asyncHandler(stripeWebhook));
// Success-page fallback: confirms a paid Checkout Session for the signed-in buyer.
paymentRouter.post("/confirm", authenticate, asyncHandler(confirmCheckoutPayment));
// Payment history for buyers and sellers.
paymentRouter.get("/mine", authenticate, asyncHandler(listMyPayments));
paymentRouter.get("/seller", ...sellerOnly, asyncHandler(listSellerPayments));
