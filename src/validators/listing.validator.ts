import { z } from "zod";

export const LISTING_CONDITIONS = ["new", "like-new", "used", "refurbished"] as const;
export const LISTING_STATUSES = [
  "pending",
  "approved",
  "rejected",
  "sold",
  "active",
  "removed",
] as const;

export const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, "Invalid identifier");

/** Query strings send empty values as "" — treat them as "not provided". */
const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const sortSchema = z.enum(["newest", "price-asc", "price-desc", "popular"]);

const pageSchema = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().min(1).default(1)
);

const limitSchema = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().min(1).max(48).default(12)
);

const searchSchema = z.preprocess(
  emptyToUndefined,
  z.string().trim().max(120, "Search term is too long").optional()
);

export const listListingsQuerySchema = z.object({
  search: searchSchema,
  category: z.preprocess(emptyToUndefined, z.string().trim().max(80).optional()),
  categoryId: z.preprocess(emptyToUndefined, objectIdSchema.optional()),
  condition: z.preprocess(emptyToUndefined, z.string().trim().max(120).optional()),
  location: z.preprocess(emptyToUndefined, z.string().trim().max(120).optional()),
  minPrice: z.preprocess(emptyToUndefined, z.coerce.number().min(0).optional()),
  maxPrice: z.preprocess(emptyToUndefined, z.coerce.number().min(0).optional()),
  featured: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).optional()),
  seller: z.preprocess(emptyToUndefined, objectIdSchema.optional()),
  sort: z.preprocess(emptyToUndefined, sortSchema.default("newest")),
  page: pageSchema,
  limit: limitSchema,
});

export const myListingsQuerySchema = z.object({
  search: searchSchema,
  status: z.preprocess(emptyToUndefined, z.enum(LISTING_STATUSES).optional()),
  sort: z.preprocess(emptyToUndefined, sortSchema.default("newest")),
  page: pageSchema,
  limit: limitSchema,
});

export const adminListingsQuerySchema = z.object({
  search: searchSchema,
  category: z.preprocess(emptyToUndefined, z.string().trim().max(80).optional()),
  status: z.preprocess(
    emptyToUndefined,
    z
      .enum(["all", "pending", "approved", "rejected", "sold", "active", "removed"])
      .default("all")
  ),
  featured: z.preprocess(emptyToUndefined, z.enum(["true", "false"]).optional()),
  sort: z.preprocess(emptyToUndefined, sortSchema.default("newest")),
  page: pageSchema,
  limit: limitSchema,
});

export const createListingSchema = z.object({
  title: z
    .string()
    .trim()
    .min(4, "Title must be at least 4 characters")
    .max(160, "Title can be at most 160 characters"),
  description: z
    .string()
    .trim()
    .min(20, "Description must be at least 20 characters")
    .max(5000, "Description is too long"),
  images: z
    .array(z.url("Each photo must be a valid URL"))
    .min(1, "Add at least one photo")
    .max(6, "You can add up to 6 photos"),
  price: z.coerce
    .number()
    .positive("Price must be greater than 0")
    .max(100_000_000, "Price is too large"),
  categoryId: objectIdSchema,
  condition: z.enum(LISTING_CONDITIONS),
  location: z
    .string()
    .trim()
    .min(2, "Location is required")
    .max(120, "Location is too long"),
});

export const updateListingSchema = createListingSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update",
  });

export const moderateListingSchema = z
  .object({
    action: z.enum(["approve", "reject", "feature", "unfeature", "remove"]),
    rejectionReason: z.preprocess(
      emptyToUndefined,
      z.string().trim().max(500, "Reason is too long").optional()
    ),
  })
  .superRefine((value, ctx) => {
    if (value.action === "reject" && !value.rejectionReason) {
      ctx.addIssue({
        code: "custom",
        path: ["rejectionReason"],
        message: "Tell the seller why the listing was rejected.",
      });
    }
  });
