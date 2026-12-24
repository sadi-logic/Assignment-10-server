import type { Request, Response } from "express";
import { Types, type PipelineStage, type QueryFilter } from "mongoose";
import { Category, type ICategory } from "../models/index.js";
import { AppError } from "../utils/AppError.js";

const PUBLIC_LISTING_STATUSES = ["approved", "active"];

/** Adds a live count of approved listings to each category document. */
function categoryPipeline(match: QueryFilter<ICategory>): PipelineStage[] {
  return [
    { $match: match },
    { $sort: { createdAt: 1, _id: 1 } },
    {
      $lookup: {
        from: "listings",
        let: { categoryId: "$_id" },
        pipeline: [
          {
            $match: {
              $expr: {
                $and: [
                  { $eq: ["$categoryId", "$$categoryId"] },
                  { $in: ["$status", PUBLIC_LISTING_STATUSES] },
                ],
              },
            },
          },
          { $count: "count" },
        ],
        as: "listingStats",
      },
    },
    {
      $addFields: {
        listingCount: { $ifNull: [{ $arrayElemAt: ["$listingStats.count", 0] }, 0] },
      },
    },
    { $project: { listingStats: 0, __v: 0 } },
  ];
}

/** GET /api/categories — active categories with live listing counts. */
export async function listCategories(_req: Request, res: Response) {
  const categories = await Category.aggregate(categoryPipeline({ isActive: true }));

  res.json({
    success: true,
    data: { categories },
  });
}

/** GET /api/categories/:slug — a single category by slug (or id). */
export async function getCategory(req: Request, res: Response) {
  const raw = req.params.slug;
  const value = (typeof raw === "string" ? raw : "").trim().toLowerCase();
  if (!value) throw new AppError("Category not found.", 404);

  const isObjectId = /^[0-9a-f]{24}$/.test(value);
  const match: QueryFilter<ICategory> = isObjectId
    ? { _id: new Types.ObjectId(value), isActive: true }
    : { slug: value, isActive: true };

  const [category] = await Category.aggregate(categoryPipeline(match));
  if (!category) throw new AppError("Category not found.", 404);

  res.json({
    success: true,
    data: { category },
  });
}
