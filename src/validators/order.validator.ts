import { z } from "zod";

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
] as const;

export const PAYMENT_STATUSES = ["unpaid", "paid", "failed", "refunded"] as const;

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

const searchSchema = z.preprocess(
  emptyToUndefined,
  z.string().trim().max(120, "Search term is too long").optional()
);

const statusFilterSchema = z.preprocess(
  emptyToUndefined,
  z.enum(["all", ...ORDER_STATUSES]).default("all")
);

/** POST /api/orders - a buyer starts secure checkout for an approved listing. */
export const createOrderSchema = z.object({
  listingId: objectIdSchema,
  shippingAddress: z
    .string()
    .trim()
    .min(10, "Enter your full delivery address (at least 10 characters)")
    .max(500, "Delivery address can be at most 500 characters"),
});

/** GET /api/orders - a buyer's own order history. */
export const buyerOrdersQuerySchema = z.object({
  status: statusFilterSchema,
  page: pageSchema,
  limit: limitSchema,
});

/** Route params for order-scoped actions. */
export const orderIdParamsSchema = z.object({ id: objectIdSchema });

/** PATCH /api/orders/:id/deliver - no body fields are accepted. */
export const buyerDeliverSchema = z.object({}).strict();

/** GET /api/seller/orders - incoming orders for a seller's listings. */
export const sellerOrdersQuerySchema = z.object({
  search: searchSchema,
  status: statusFilterSchema,
  page: pageSchema,
  limit: limitSchema,
});

const optionalDateSchema = z.preprocess(
  emptyToUndefined,
  z
    .string()
    .trim()
    .refine((value) => !Number.isNaN(Date.parse(value)), "Enter a valid date")
    .optional()
);

/** GET /api/admin/orders - marketplace-wide order oversight with date range. */
export const adminOrdersQuerySchema = z
  .object({
    search: searchSchema,
    status: statusFilterSchema,
    paymentStatus: z.preprocess(
      emptyToUndefined,
      z.enum(["all", ...PAYMENT_STATUSES]).default("all")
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

/** PATCH /api/seller/orders/:id - fulfilment steps after payment is confirmed. */
export const updateSellerOrderSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("ship"),
    trackingNote: z.preprocess(
      emptyToUndefined,
      z.string().trim().max(300, "Handover note can be at most 300 characters").optional()
    ),
  }),
  z.object({
    action: z.literal("deliver"),
  }),
]);

/** POST /api/payments/confirm - verifies a Stripe Checkout Session on return. */
export const confirmSessionSchema = z.object({
  sessionId: z
    .string()
    .trim()
    .max(200, "Invalid checkout session")
    .regex(/^cs_[A-Za-z0-9_]+$/, "Invalid checkout session"),
});
