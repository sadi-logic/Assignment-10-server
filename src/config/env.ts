import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().default(5000),
  CLIENT_URL: z.string().default("http://localhost:3000"),
  MONGODB_URI: z.string().optional().default(""),
  BETTER_AUTH_URL: z.string().default("http://localhost:3000"),
  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),
  GEMINI_API_KEY: z.string().optional().default(""),
  CLOUDINARY_CLOUD_NAME: z.string().trim().optional().default(""),
  CLOUDINARY_API_KEY: z.string().trim().optional().default(""),
  CLOUDINARY_API_SECRET: z.string().trim().optional().default(""),
  GEMINI_MODEL: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().trim().optional().default("gemini-3.5-flash-lite")
  ),
  ADMIN_NAME: z.string().default("Bechedaw Admin"),
  ADMIN_EMAIL: z.string().email().optional().default("admin@bechedaw.com"),
  ADMIN_PASSWORD: z.string().optional().default(""),
});

export const env = envSchema.parse(process.env);

export const isProduction = env.NODE_ENV === "production";
