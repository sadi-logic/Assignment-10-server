import { z } from "zod";

const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, "Invalid identifier");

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

const optionalDateSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .refine((value) => !Number.isNaN(Date.parse(value)), "Enter a valid date")
    .optional()
);

const isHttpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

/** GET /api/admin/users - searchable member directory. */
export const adminUsersQuerySchema = z.object({
  search: searchSchema,
  role: z.preprocess(
    emptyToUndefined,
    z.enum(["all", "user", "seller", "admin"]).default("all")
  ),
  page: pageSchema,
  limit: limitSchema,
});

/** PATCH /api/admin/users/:id/status - ban or unban a member. */
export const adminUserStatusSchema = z.object({
  action: z.enum(["ban", "unban"]),
});

/** PATCH /api/admin/users/:id/promote - promote a buyer to approved seller. */
export const promoteUserSchema = z.object({}).strict();

/** PATCH /api/admin/sellers/:userId/access - suspend or ban a seller. */
export const adminSellerAccessSchema = z.object({
  action: z.enum(["suspend", "unsuspend", "ban", "unban"]),
});

/** GET /api/admin/reviews - moderate every review. */
export const adminReviewsQuerySchema = z.object({
  search: searchSchema,
  page: pageSchema,
  limit: limitSchema,
});

/** GET /api/admin/transactions - payment ledger with filters. */
export const adminTransactionsQuerySchema = z
  .object({
    search: searchSchema,
    status: z.preprocess(
      emptyToUndefined,
      z.enum(["all", "pending", "paid", "failed", "refunded"]).default("all")
    ),
    from: optionalDateSchema,
    to: optionalDateSchema,
    page: pageSchema,
    limit: limitSchema,
  })
  .superRefine((value, ctx) => {
    if (value.from && value.to) {
      const from = Date.parse(value.from);
      const to = Date.parse(value.to);
      if (!Number.isNaN(from) && !Number.isNaN(to) && from > to) {
        ctx.addIssue({
          code: "custom",
          path: ["from"],
          message: "The start date must be before the end date.",
        });
      }
    }
  });

/** Shared entity id params for admin routes. */
export const adminIdParamsSchema = z.object({ id: objectIdSchema });

/** POST /api/admin/categories - create a category. */
export const createCategorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Category name must be at least 2 characters")
    .max(60, "Category name can be at most 60 characters"),
  description: z
    .string()
    .trim()
    .max(300, "Description can be at most 300 characters")
    .optional()
    .default(""),
  image: z
    .string()
    .trim()
    .max(500, "Image URL is too long")
    .refine((value) => value === "" || isHttpUrl(value), "Image must be a valid http(s) URL")
    .optional()
    .default(""),
  isActive: z.boolean().optional().default(true),
});

/** PATCH /api/admin/categories/:id - update category fields. */
export const updateCategorySchema = createCategorySchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, {
    message: "Provide at least one field to update",
  });

/** Payment history query shared by buyer and seller views. */
export const paymentsHistoryQuerySchema = z.object({
  status: z.preprocess(
    emptyToUndefined,
    z.enum(["all", "pending", "paid", "failed", "refunded"]).default("all")
  ),
  page: pageSchema,
  limit: limitSchema,
});

/** Query for the member's own notifications. */
export const notificationsQuerySchema = z.object({
  unreadOnly: z.preprocess(
    emptyToUndefined,
    z.enum(["true", "false"]).optional()
  ),
  page: pageSchema,
  limit: limitSchema,
});

/** Route params with a listing id for wishlist operations. */
export const wishlistParamsSchema = z.object({ listingId: objectIdSchema });

/** Route params with a notification id. */
export const notificationParamsSchema = z.object({ id: objectIdSchema });
