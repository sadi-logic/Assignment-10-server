import { Router } from "express";
import {
  createListing,
  deleteListing,
  getListingById,
  getMyListingById,
  listListings,
  listMyListings,
  updateListing,
} from "../controllers/listing.controller.js";
import { listListingReviews } from "../controllers/review.controller.js";
import { sellerOnly } from "../middlewares/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const listingRouter = Router();

// Public catalog
listingRouter.get("/", asyncHandler(listListings));

// Seller's own listings — registered before "/:id" so "mine" is not read as an id
listingRouter.get("/mine", ...sellerOnly, asyncHandler(listMyListings));
listingRouter.get("/mine/:id", ...sellerOnly, asyncHandler(getMyListingById));

listingRouter.get("/:id/reviews", asyncHandler(listListingReviews));
listingRouter.get("/:id", asyncHandler(getListingById));
listingRouter.post("/", ...sellerOnly, asyncHandler(createListing));
listingRouter.patch("/:id", ...sellerOnly, asyncHandler(updateListing));
listingRouter.delete("/:id", ...sellerOnly, asyncHandler(deleteListing));
