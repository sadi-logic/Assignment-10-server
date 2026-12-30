/// <reference path="../src/types/express.d.ts" />
import type { IncomingMessage, ServerResponse } from "node:http";
import mongoose from "mongoose";
import { createApp } from "../src/app.js";
import { connectDB } from "../src/config/db.js";

/**
 * Vercel serverless entry point.
 *
 * `vercel.json` rewrites every incoming request to this function, which
 * reuses the same Express app that `src/index.ts` serves locally. MongoDB is
 * connected lazily and shared across warm invocations; the connection promise
 * is cached so concurrent cold-start requests wait on a single handshake.
 */
const app = createApp();
let connecting: Promise<void> | null = null;

async function ensureDatabase(): Promise<void> {
  if (mongoose.connection.readyState === 1) return;
  if (!connecting) {
    connecting = connectDB().finally(() => {
      connecting = null;
    });
  }
  await connecting;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  try {
    await ensureDatabase();
  } catch {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(
      JSON.stringify({
        success: false,
        message: "The database is unavailable right now. Please try again shortly.",
      })
    );
    return;
  }

  await new Promise<void>((resolve) => {
    res.once("finish", resolve);
    res.once("close", resolve);
    app(
      req as unknown as Parameters<typeof app>[0],
      res as unknown as Parameters<typeof app>[1]
    );
  });
}
