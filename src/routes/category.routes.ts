import { Router } from "express";
import { getCategory, listCategories } from "../controllers/category.controller.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const categoryRouter = Router();

categoryRouter.get("/", asyncHandler(listCategories));
categoryRouter.get("/:slug", asyncHandler(getCategory));
