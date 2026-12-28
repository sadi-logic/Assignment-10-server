import mongoose, { Schema, model, type Document, type Types } from "mongoose";

export type UserRole = "admin" | "user" | "seller";
export type SellerStatus = "pending" | "approved" | "rejected";

export interface IUser extends Document {
  _id: Types.ObjectId;
  name: string;
  email: string;
  profileImage?: string;
  image?: string;
  phone?: string;
  address?: string;
  role: UserRole;
  sellerStatus?: SellerStatus;
  businessName?: string;
  businessDescription?: string;
  isBanned: boolean;
  isSuspended: boolean;
  wishlist: Types.ObjectId[];
  emailVerified?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * The `users` collection is owned by BetterAuth (MongoDB adapter with usePlural: true).
 * We keep the schema permissive so BetterAuth's own fields remain untouched,
 * while still registering the domain fields required by the assignment.
 */
const userSchema = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    profileImage: { type: String, default: "" },
    image: { type: String },
    phone: { type: String, default: "" },
    address: { type: String, default: "" },
    role: {
      type: String,
      enum: ["admin", "user", "seller"],
      default: "user",
      index: true,
    },
    sellerStatus: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: undefined,
    },
    businessName: { type: String, default: "" },
    businessDescription: { type: String, default: "" },
    isBanned: { type: Boolean, default: false },
    isSuspended: { type: Boolean, default: false },
    wishlist: [{ type: Schema.Types.ObjectId, ref: "Listing", default: [] }],
    emailVerified: { type: Boolean, default: false },
  },
  {
    collection: "users",
    strict: false,
    timestamps: true,
  }
);

export const User = model<IUser>("User", userSchema);
