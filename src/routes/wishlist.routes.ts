import { Router } from "express";
import {
  addToWishlist,
  listWishlist,
  removeFromWishlist,
} from "../controllers/wishlist.controller.js";
import { authenticate } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const wishlistRouter = Router();

wishlistRouter.use(authenticate);
wishlistRouter.get("/", asyncHandler(listWishlist));
wishlistRouter.post("/:listingId", asyncHandler(addToWishlist));
wishlistRouter.delete("/:listingId", asyncHandler(removeFromWishlist));
