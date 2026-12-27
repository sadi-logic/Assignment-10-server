import { z } from "zod";

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[0-9a-fA-F]{24}$/, "Invalid identifier");

/** Query strings send empty values as "" - treat them as "not provided". */
const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

const pageSchema = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().min(1).default(1)
);

const limitSchema = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().min(1).max(48).default(10)
);

/** POST /api/reviews - a buyer rates a delivered, paid order once. */
export const createReviewSchema = z.object({
  orderId: objectIdSchema,
  rating: z.coerce
    .number()
    .int("Rating must be a whole number")
    .min(1, "Choose a rating from 1 to 5 stars")
    .max(5, "Choose a rating from 1 to 5 stars"),
  comment: z
    .string()
    .trim()
    .min(3, "Tell other buyers a little more (at least 3 characters)")
    .max(1000, "Your review can be at most 1000 characters"),
});

/** Shared pagination query for listing, seller and dashboard review lists. */
export const reviewListQuerySchema = z.object({
  page: pageSchema,
  limit: limitSchema,
});
