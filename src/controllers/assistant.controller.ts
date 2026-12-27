import type { Request, Response } from "express";
import { env } from "../config/env.js";
import { askAssistant } from "../services/assistant.service.js";
import { AppError } from "../utils/AppError.js";
import { assistantQuerySchema } from "../validators/assistant.validator.js";

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;
const MAX_BUCKETS = 5000;

/** Per-IP sliding window for the public assistant endpoint. */
const rateBuckets = new Map<string, number[]>();

function clientKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

function consumeRateLimit(key: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - WINDOW_MS;

  if (rateBuckets.size > MAX_BUCKETS) {
    for (const [bucketKey, stamps] of rateBuckets) {
      const last = stamps[stamps.length - 1];
      if (last === undefined || last <= cutoff) rateBuckets.delete(bucketKey);
    }
  }

  const recent = (rateBuckets.get(key) ?? []).filter((stamp) => stamp > cutoff);
  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + WINDOW_MS - now) / 1000));
    rateBuckets.set(key, recent);
    return { allowed: false, retryAfterSeconds };
  }

  recent.push(now);
  rateBuckets.set(key, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

/** POST /api/assistant - public shopping assistant backed by Gemini. */
export async function chatWithAssistant(req: Request, res: Response) {
  const limit = consumeRateLimit(clientKey(req));
  if (!limit.allowed) {
    res.setHeader("Retry-After", String(limit.retryAfterSeconds));
    throw new AppError(
      "You're sending messages a little too quickly. Please wait a moment and try again.",
      429
    );
  }

  const payload = assistantQuerySchema.parse(req.body);

  if (!env.GEMINI_API_KEY.trim()) {
    throw new AppError(
      "The shopping assistant isn't available right now. Please browse listings in the meantime.",
      503
    );
  }

  const answer = await askAssistant(payload.message, payload.history);
  res.json({ success: true, data: answer });
}
