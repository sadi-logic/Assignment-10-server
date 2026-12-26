import { Schema, model, type Document, type Types } from "mongoose";

export type OrderStatus =
  | "pending"
  | "confirmed"
  | "shipped"
  | "delivered"
  | "cancelled"
  | "refunded";
export type PaymentStatus = "unpaid" | "paid" | "failed" | "refunded";

export interface IOrder extends Document {
  _id: Types.ObjectId;
  buyerId: Types.ObjectId;
  sellerId: Types.ObjectId;
  listingId: Types.ObjectId;
  amount: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  shippingAddress: string;
  trackingNote?: string;
  paidAt?: Date;
  shippedAt?: Date;
  deliveredAt?: Date;
  cancelledAt?: Date;
  /** Stripe Checkout Session currently attached to this order. */
  stripeSessionId?: string;
  /** Stripe PaymentIntent that settled this order (used for refunds). */
  stripePaymentIntentId?: string;
  createdAt: Date;
  updatedAt: Date;
}

const orderSchema = new Schema<IOrder>(
  {
    buyerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true, index: true },
    amount: { type: Number, required: true, min: 0 },
    status: {
      type: String,
      enum: ["pending", "confirmed", "shipped", "delivered", "cancelled", "refunded"],
      default: "pending",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "paid", "failed", "refunded"],
      default: "unpaid",
      index: true,
    },
    shippingAddress: { type: String, required: true },
    trackingNote: { type: String, default: "" },
    paidAt: { type: Date },
    shippedAt: { type: Date },
    deliveredAt: { type: Date },
    cancelledAt: { type: Date },
    stripeSessionId: { type: String, default: "", index: true },
    stripePaymentIntentId: { type: String, default: "" },
  },
  { collection: "orders", timestamps: true }
);

export const Order = model<IOrder>("Order", orderSchema);
