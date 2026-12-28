import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { User, type UserRole } from "../models/index.js";
import { AppError } from "../utils/AppError.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const baseUrl = env.BETTER_AUTH_URL.replace(/\/+$/, "");

/** Remote JWKS exposed by the BetterAuth JWT plugin in the Next.js client. */
const JWKS = createRemoteJWKSet(new URL(`${baseUrl}/api/auth/jwks`));

export interface VerifiedTokenPayload extends JWTPayload {
  id?: string;
  role?: UserRole;
}

/**
 * Extracts a Bearer token from the Authorization header, verifies it against
 * BetterAuth's JWKS (issuer + audience = BETTER_AUTH_URL), then loads the
 * current user from MongoDB so bans / role changes take effect immediately.
 */
export const authenticate = asyncHandler(
  async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;

    if (!header || !header.startsWith("Bearer ")) {
      throw new AppError("Authentication required. Please log in.", 401);
    }

    const token = header.slice("Bearer ".length).trim();
    if (!token) {
      throw new AppError("Authentication required. Please log in.", 401);
    }

    let payload: VerifiedTokenPayload;
    try {
      const verified = await jwtVerify(token, JWKS, {
        issuer: baseUrl,
        audience: baseUrl,
      });
      payload = verified.payload as VerifiedTokenPayload;
    } catch {
      throw new AppError("Invalid or expired session token. Please log in again.", 401);
    }

    const userId = payload.sub ?? payload.id;
    if (!userId || !mongoose.Types.ObjectId.isValid(userId)) {
      throw new AppError("Invalid session token.", 401);
    }

    const user = await User.findById(userId).select(
      "name email role sellerStatus isBanned isSuspended profileImage"
    );

    if (!user) {
      throw new AppError("Account no longer exists.", 401);
    }

    if (user.isBanned) {
      throw new AppError("Your account has been banned. Please contact support.", 403);
    }

    req.user = {
      id: String(user._id),
      name: user.name,
      email: user.email,
      role: user.role,
      sellerStatus: user.sellerStatus,
      isSuspended: Boolean(user.isSuspended),
      profileImage: user.profileImage,
    };

    next();
  }
);

/** Allows only the listed roles. Must be used after `authenticate`. */
export const requireRole =
  (...roles: UserRole[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new AppError("Authentication required. Please log in.", 401));
    }
    if (!roles.includes(req.user.role)) {
      return next(
        new AppError("You do not have permission to perform this action.", 403)
      );
    }
    next();
  };

/** Blocks sellers whose application has not been approved by an admin. */
export const requireApprovedSeller = (req: Request, _res: Response, next: NextFunction) => {
  if (!req.user) {
    return next(new AppError("Authentication required. Please log in.", 401));
  }
  if (req.user.isSuspended) {
    return next(
      new AppError(
        "Your seller account is suspended. Contact support for help restoring it.",
        403
      )
    );
  }
  if (req.user.role !== "seller" || req.user.sellerStatus !== "approved") {
    return next(
      new AppError(
        "Seller account is not approved yet. Please wait for admin approval.",
        403
      )
    );
  }
  next();
};

/** Full guard for seller-only write APIs: authenticated + seller + approved. */
export const sellerOnly = [authenticate, requireRole("seller"), requireApprovedSeller];

/** Full guard for admin-only APIs. */
export const adminOnly = [authenticate, requireRole("admin")];
