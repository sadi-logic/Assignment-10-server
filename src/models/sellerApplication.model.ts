import { Schema, model, type Document, type Types } from "mongoose";

export type ApplicationStatus = "pending" | "approved" | "rejected";

export interface ISellerApplication extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  businessName: string;
  businessDescription: string;
  nidOrDocument: string;
  status: ApplicationStatus;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const sellerApplicationSchema = new Schema<ISellerApplication>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    businessName: { type: String, required: true, trim: true },
    businessDescription: { type: String, required: true, trim: true },
    nidOrDocument: { type: String, required: true },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
      index: true,
    },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
    reviewedAt: { type: Date },
    rejectionReason: { type: String, default: "" },
  },
  { collection: "sellerApplications", timestamps: true }
);

export const SellerApplication = model<ISellerApplication>(
  "SellerApplication",
  sellerApplicationSchema
);
