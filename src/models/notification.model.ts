import { Schema, model, type Document, type Types } from "mongoose";

export type NotificationType =
  | "listing_approved"
  | "listing_rejected"
  | "listing_removed"
  | "seller_approved"
  | "seller_rejected"
  | "seller_promoted"
  | "seller_suspended"
  | "new_order"
  | "payment_success"
  | "order_delivered"
  | "order_shipped";

export interface INotification extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  link: string;
  read: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    type: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    message: { type: String, required: true, trim: true, maxlength: 600 },
    link: { type: String, default: "" },
    read: { type: Boolean, default: false, index: true },
  },
  { collection: "notifications", timestamps: true }
);

notificationSchema.index({ userId: 1, createdAt: -1 });

export const Notification = model<INotification>("Notification", notificationSchema);
