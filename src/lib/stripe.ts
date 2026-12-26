import Stripe from "stripe";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";

/** All Bechedaw listings are priced in Bangladeshi Taka. Stripe charges in paisa (2 decimals). */
export const STRIPE_CURRENCY = "bdt";

let stripeClient: Stripe | null = null;

/** True when a secret key is present so checkout can be offered. */
export function isStripeConfigured(): boolean {
  return Boolean(env.STRIPE_SECRET_KEY.trim());
}

/** Lazily created Stripe test/live client. Never logs or exposes the secret key. */
export function getStripe(): Stripe {
  const secretKey = env.STRIPE_SECRET_KEY.trim();
  if (!secretKey) {
    throw new AppError(
      "Online payments aren't configured yet. Please try again later.",
      503
    );
  }
  if (!stripeClient) {
    stripeClient = new Stripe(secretKey);
  }
  return stripeClient;
}

/** Converts a whole-taka price into the smallest Stripe currency unit (paisa). */
export function toStripeAmount(amount: number): number {
  return Math.round(amount * 100);
}

/** First allowed client origin, used for Stripe redirect URLs. */
export function getClientBaseUrl(): string {
  const first = env.CLIENT_URL.split(",")[0]?.trim() ?? "";
  return (first || "http://localhost:3000").replace(/\/+$/, "");
}
