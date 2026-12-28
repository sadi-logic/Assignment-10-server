import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Category, Listing } from "../models/index.js";
import { AppError } from "../utils/AppError.js";
import { escapeRegex } from "../utils/query.js";
import {
  adminIdParamsSchema,
  createCategorySchema,
  updateCategorySchema,
} from "../validators/admin.validator.js";

function slugify(value: string): string {
  const base = value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return base || "category";
}

async function uniqueSlug(name: string, excludeId?: Types.ObjectId): Promise<string> {
  const base = slugify(name);
  let candidate = base;
  let suffix = 2;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const filter: Record<string, unknown> = { slug: candidate };
    if (excludeId) filter._id = { $ne: excludeId };
    const exists = await Category.exists(filter);
    if (!exists) return candidate;
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
}

function serializeCategory(raw: Record<string, unknown>) {
  return {
    id: String(raw._id),
    name: typeof raw.name === "string" ? raw.name : "",
    slug: typeof raw.slug === "string" ? raw.slug : "",
    description: typeof raw.description === "string" ? raw.description : "",
    image: typeof raw.image === "string" ? raw.image : "",
    isActive: raw.isActive !== false,
    listingCount: Number(raw.listingCount) || 0,
    createdAt: raw.createdAt ?? null,
    updatedAt: raw.updatedAt ?? null,
  };
}

/** GET /api/admin/categories - all categories (including inactive) with listing counts. */
export async function adminListCategories(_req: Request, res: Response) {
  const categories = await Category.aggregate([
    {
      $lookup: {
        from: "listings",
        let: { categoryId: "$_id" },
        pipeline: [
          { $match: { $expr: { $eq: ["$categoryId", "$$categoryId"] } } },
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
    { $sort: { createdAt: 1, _id: 1 } },
  ]);

  res.json({
    success: true,
    data: { categories: categories.map(serializeCategory) },
  });
}

/** POST /api/admin/categories - create a marketplace category. */
export async function adminCreateCategory(req: Request, res: Response) {
  const payload = createCategorySchema.parse(req.body);
  const namePattern = new RegExp(`^${escapeRegex(payload.name)}$`, "i");
  const duplicate = await Category.exists({ name: namePattern });
  if (duplicate) {
    throw new AppError("A category with this name already exists.", 409);
  }

  const slug = await uniqueSlug(payload.name);
  const created = await Category.create({
    name: payload.name,
    slug,
    description: payload.description ?? "",
    image: payload.image ?? "",
    isActive: payload.isActive ?? true,
  });

  res.status(201).json({
    success: true,
    message: "Category created.",
    data: {
      category: serializeCategory({ ...created.toObject(), listingCount: 0 }),
    },
  });
}

/** PATCH /api/admin/categories/:id - edit name, description, image or active state. */
export async function adminUpdateCategory(req: Request, res: Response) {
  const { id } = adminIdParamsSchema.parse(req.params);
  const payload = updateCategorySchema.parse(req.body);

  const category = await Category.findById(id);
  if (!category) throw new AppError("Category not found.", 404);

  if (payload.name !== undefined && payload.name !== category.name) {
    const namePattern = new RegExp(`^${escapeRegex(payload.name)}$`, "i");
    const duplicate = await Category.exists({
      _id: { $ne: category._id },
      name: namePattern,
    });
    if (duplicate) {
      throw new AppError("A category with this name already exists.", 409);
    }
    category.name = payload.name;
    category.slug = await uniqueSlug(payload.name, category._id);
  }
  if (payload.description !== undefined) category.description = payload.description;
  if (payload.image !== undefined) category.image = payload.image;
  if (payload.isActive !== undefined) category.isActive = payload.isActive;

  await category.save();
  const listingCount = await Listing.countDocuments({ categoryId: category._id });

  res.json({
    success: true,
    message: "Category updated.",
    data: {
      category: serializeCategory({ ...category.toObject(), listingCount }),
    },
  });
}

/** DELETE /api/admin/categories/:id - block deletion while listings reference it. */
export async function adminDeleteCategory(req: Request, res: Response) {
  const { id } = adminIdParamsSchema.parse(req.params);
  const category = await Category.findById(id).select("_id name").lean();
  if (!category) throw new AppError("Category not found.", 404);

  const attached = await Listing.exists({ categoryId: category._id });
  if (attached) {
    throw new AppError(
      "This category still has listings attached. Remove or reassign those listings before deleting the category.",
      400
    );
  }

  await Category.deleteOne({ _id: category._id });

  res.json({
    success: true,
    message: "Category deleted.",
    data: { id },
  });
}
