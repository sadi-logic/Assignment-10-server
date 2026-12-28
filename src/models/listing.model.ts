import { Schema, model, type Document, type Types } from "mongoose";

export type ListingCondition = "new" | "like-new" | "used" | "refurbished";
export type ListingStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "sold"
  | "active"
  | "removed";

export interface IListing extends Document {
  _id: Types.ObjectId;
  title: string;
  description: string;
  images: string[];
  price: number;
  categoryId: Types.ObjectId;
  condition: ListingCondition;
  location: string;
  sellerId: Types.ObjectId;
  status: ListingStatus;
  isFeatured: boolean;
  views: number;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const listingSchema = new Schema<IListing>(
  {
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, required: true },
    images: { type: [String], default: [] },
    price: { type: Number, required: true, min: 1 },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", required: true, index: true },
    condition: {
      type: String,
      enum: ["new", "like-new", "used", "refurbished"],
      required: true,
    },
    location: { type: String, required: true, trim: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    status: {
      type: String,
      enum: ["pending", "approved", "rejected", "sold", "active", "removed"],
      default: "pending",
      index: true,
    },
    isFeatured: { type: Boolean, default: false, index: true },
    views: { type: Number, default: 0 },
    rejectionReason: { type: String, default: "" },
  },
  { collection: "listings", timestamps: true }
);

listingSchema.index({ status: 1, createdAt: -1 });
listingSchema.index({ title: "text", description: "text" });

export const Listing = model<IListing>("Listing", listingSchema);
