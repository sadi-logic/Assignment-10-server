import { z } from "zod";

/** Query strings send empty values as "" — treat them as "not provided". */
const emptyToUndefined = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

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

const isHttpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

/** PUT /api/seller-applications/me — buyer applies, or a rejected seller reapplies. */
export const sellerApplicationSchema = z.object({
  businessName: z
    .string()
    .trim()
    .min(2, "Shop or business name must be at least 2 characters")
    .max(80, "Shop name can be at most 80 characters"),
  businessDescription: z
    .string()
    .trim()
    .min(20, "Tell buyers about your shop in at least 20 characters")
    .max(600, "Description can be at most 600 characters"),
  // A `cld:doc:...` reference returned by POST /api/uploads/document, a legacy
  // text value (NID number / link), or "" to keep the document already on file.
  nidOrDocument: z
    .string()
    .trim()
    .max(200, "Document reference is too long")
    .refine(
      (value) => value === "" || value.length >= 5,
      "Enter your NID number, a link to your document, or upload a file"
    )
    .optional(),
});

export const adminSellersQuerySchema = z.object({
  search: searchSchema,
  status: z.preprocess(
    emptyToUndefined,
    z.enum(["all", "pending", "approved", "rejected"]).default("all")
  ),
  page: pageSchema,
  limit: limitSchema,
});

export const moderateSellerSchema = z
  .object({
    action: z.enum(["approve", "reject"]),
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
        message: "Tell the seller why their application was rejected.",
      });
    }
  });

/** PATCH /api/profile — a member updates their own basic profile details. */
export const updateProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name can be at most 80 characters"),
  phone: z
    .string()
    .trim()
    .max(24, "Phone number is too long")
    .refine(
      (value) => value === "" || /^[+0-9()\-\s]{6,24}$/.test(value),
      "Enter a valid phone number (digits, spaces, + or -)"
    )
    .optional(),
  address: z
    .string()
    .trim()
    .max(200, "Address can be at most 200 characters")
    .optional(),
  profileImage: z
    .string()
    .trim()
    .max(500, "Photo URL is too long")
    .refine(
      (value) => value === "" || isHttpUrl(value),
      "Photo must be a valid http(s) image URL"
    )
    .optional(),
  businessName: z
    .string()
    .trim()
    .min(2, "Business name must be at least 2 characters")
    .max(80, "Business name can be at most 80 characters")
    .optional(),
  businessDescription: z
    .string()
    .trim()
    .max(600, "Business description can be at most 600 characters")
    .optional(),
});
