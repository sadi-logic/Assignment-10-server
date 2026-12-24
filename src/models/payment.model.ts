import { Schema, model, type Document, type Types } from "mongoose";

export type PaymentRecordStatus = "pending" | "paid" | "failed" | "refunded";

export interface IPayment extends Document {
  _id: Types.ObjectId;
  orderId: Types.ObjectId;
  transactionId: string;
  amount: number;
  method: string;
  status: PaymentRecordStatus;
  gatewayResponse: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const paymentSchema = new Schema<IPayment>(
  {
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    transactionId: { type: String, required: true, unique: true },
    amount: { type: Number, required: true, min: 0 },
    method: { type: String, default: "card" },
    status: {
      type: String,
      enum: ["pending", "paid", "failed", "refunded"],
      default: "pending",
      index: true,
    },
    gatewayResponse: { type: Schema.Types.Mixed, default: {} },
  },
  { collection: "payments", timestamps: true }
);

export const Payment = model<IPayment>("Payment", paymentSchema);
