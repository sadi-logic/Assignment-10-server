import { z } from "zod";

export const ASSISTANT_MAX_HISTORY = 8;

export const assistantHistoryItemSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z
    .string()
    .trim()
    .min(1, "History entries cannot be empty")
    .max(2000, "History entry is too long"),
});

/** POST /api/assistant - shopper message plus optional recent chat turns. */
export const assistantQuerySchema = z.object({
  message: z
    .string()
    .trim()
    .min(2, "Tell us what you're looking for in at least 2 characters")
    .max(500, "Keep your message under 500 characters"),
  history: z
    .array(assistantHistoryItemSchema)
    .max(ASSISTANT_MAX_HISTORY, "Too many previous messages")
    .optional()
    .default([]),
});
