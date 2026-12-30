import { Schema, model, type Document, type Types } from "mongoose";

/**
 * Private seller verification files (NID / business documents). The binary
 * payload lives only in this collection and is never written to a public host.
 * `data` is excluded from normal queries; only the admin download path selects it.
 */
export interface ISellerDocument extends Document {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  originalName: string;
  format: string;
  mimeType: string;
  bytes: number;
  data: Buffer;
  createdAt: Date;
  updatedAt: Date;
}

const sellerDocumentSchema = new Schema<ISellerDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    originalName: { type: String, default: "", trim: true, maxlength: 200 },
    format: { type: String, required: true },
    mimeType: { type: String, required: true },
    bytes: { type: Number, required: true },
    data: { type: Buffer, required: true, select: false },
  },
  { collection: "sellerDocuments", timestamps: true }
);

export const SellerDocument = model<ISellerDocument>(
  "SellerDocument",
  sellerDocumentSchema
);
