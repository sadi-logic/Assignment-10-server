import cors from "cors";
import cookieParser from "cookie-parser";
import express from "express";
// Pulls the global Express.Request augmentation into builds that start from
// an entrypoint TypeScript program with a restricted file list (e.g. Vercel).
import type {} from "./types/express.js";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middlewares/errorHandler.js";
import { apiRouter } from "./routes/index.js";

export function createApp() {
  const app = express();

  // Behind Vercel's (or any single reverse proxy's) edge, trust the
  // X-Forwarded-For header so req.ip - used by the assistant rate limiter -
  // resolves to the real visitor instead of the proxy address.
  app.set("trust proxy", 1);

  app.use(
    cors({
      origin: env.CLIENT_URL.split(",").map((origin) => origin.trim()),
      credentials: true,
    })
  );

  // Keep raw body for Stripe webhook signature verification (see payments module).
  app.use("/api/payments/webhook", express.raw({ type: "application/json" }));

  app.use(express.json({ limit: "10mb" }));
  app.use(express.urlencoded({ extended: true }));
  app.use(cookieParser());

  app.get("/", (_req, res) => {
    res.json({
      success: true,
      name: "Bechedaw.com API",
      message: "Community Buy & Sell Marketplace",
      endpoints: {
        health: "/api/health",
        assistant: "/api/assistant",
        categories: "/api/categories",
        listings: "/api/listings",
        reviews: "/api/reviews",
        sellers: "/api/sellers",
        orders: "/api/orders",
        payments: "/api/payments/confirm",
        stripeWebhook: "/api/payments/webhook",
        sellerOrders: "/api/seller/orders",
        sellerReviews: "/api/seller/reviews",
        sellerApplications: "/api/seller-applications/me",
        profile: "/api/profile",
        uploads: "/api/uploads/avatar",
        adminOrders: "/api/admin/orders",
        admin: "/api/admin/stats",
      },
    });
  });

  app.get("/api/health", (_req, res) => {
    res.json({
      success: true,
      message: "Bechedaw API is healthy",
      environment: env.NODE_ENV,
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api", apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp();
