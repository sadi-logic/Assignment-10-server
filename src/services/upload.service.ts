import { Types } from "mongoose";
import { v2 as cloudinary } from "cloudinary";
import type { UploadApiOptions, UploadApiResponse } from "cloudinary";
import { env } from "../config/env.js";
import { SellerDocument } from "../models/index.js";
import { AppError } from "../utils/AppError.js";

/** Vercel serverless functions cap request bodies at ~4.5 MB, so keep uploads below that. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Stored reference format for private MongoDB documents: `db:doc:<documentId>`. */
export const DOCUMENT_REF_PREFIX = "db:doc:";
/** Old Cloudinary references are detected only so we can explain why they can't open. */
export const LEGACY_DOCUMENT_REF_PREFIX = "cld:doc:";
export const DOCUMENT_LABEL = "Uploaded document";
export const LEGACY_DOCUMENT_MESSAGE =
  "This document was uploaded to the old Cloudinary storage and can no longer be opened. Ask the seller to upload their document again from the seller application.";

export type ImageFormat = "jpg" | "png" | "webp";

export const ALLOWED_IMAGE_FORMATS: readonly ImageFormat[] = ["jpg", "png", "webp"];

const MIME_BY_FORMAT: Record<ImageFormat, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

const UPLOAD_UNAVAILABLE_MESSAGE =
  "File uploads are not available yet. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET to the server environment and restart.";

let configured = false;

/** True when all three Cloudinary credentials are present in the environment. */
export function isCloudinaryConfigured(): boolean {
  return Boolean(
    env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
  );
}

function ensureCloudinaryConfigured(): void {
  if (!isCloudinaryConfigured()) {
    throw new AppError(UPLOAD_UNAVAILABLE_MESSAGE, 503);
  }
  if (!configured) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    configured = true;
  }
}

/**
 * Detects the real image format from the file's magic bytes instead of
 * trusting the browser-provided MIME type or file extension.
 */
export function detectImageFormat(buffer: Buffer): ImageFormat | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpg";
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "png";
  }
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

/**
 * Validates an uploaded image buffer. Only JPG, PNG and WebP are accepted and
 * the declared MIME type must match the detected magic bytes.
 */
export function validateImageFile(file: Express.Multer.File | undefined): {
  buffer: Buffer;
  format: ImageFormat;
  mimetype: string;
} {
  if (!file || !file.buffer || file.buffer.length === 0) {
    throw new AppError('Choose an image to upload (multipart form field "file").', 400);
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new AppError("Image is too large. Please upload a file under 4 MB.", 413);
  }
  const format = detectImageFormat(file.buffer);
  if (!format || !ALLOWED_IMAGE_FORMATS.includes(format)) {
    throw new AppError("Unsupported image type. Upload a JPG, PNG or WebP photo.", 400);
  }
  const mimetype = typeof file.mimetype === "string" ? file.mimetype.toLowerCase() : "";
  if (mimetype !== MIME_BY_FORMAT[format]) {
    throw new AppError(
      "The file contents do not match its image type. Upload a JPG, PNG or WebP photo.",
      400
    );
  }
  return { buffer: file.buffer, format, mimetype };
}

export interface UploadedImage {
  url: string;
  publicId: string;
  width: number;
  height: number;
  bytes: number;
  format: string;
}

interface UploadImageOptions {
  folder: string;
  transformation?: string;
  type?: "upload" | "authenticated";
  tags?: string[];
}

function uploadBuffer(buffer: Buffer, options: UploadImageOptions): Promise<UploadApiResponse> {
  ensureCloudinaryConfigured();

  const uploadOptions: UploadApiOptions = {
    folder: options.folder,
    resource_type: "image",
    type: options.type ?? "upload",
    unique_filename: true,
    overwrite: false,
    ...(options.transformation ? { transformation: options.transformation } : {}),
    ...(options.tags ? { tags: options.tags } : {}),
  };

  return new Promise<UploadApiResponse>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
      if (error) {
        const detail =
          typeof error.message === "string" && error.message
            ? error.message
            : "Cloudinary rejected the upload.";
        reject(new AppError(`Image upload failed: ${detail}`, 502));
        return;
      }
      if (!result) {
        reject(new AppError("Image upload failed. Please try again.", 502));
        return;
      }
      resolve(result);
    });
    stream.on("error", () => {
      reject(new AppError("Image upload failed. Please try again.", 502));
    });
    stream.end(buffer);
  });
}

/* ------------------------------------------------------------------ */
/* Public images: avatars + listing photos                             */
/* ------------------------------------------------------------------ */

/** Avatar uploads live under `bechedaw/avatars/<userId>` and are cropped square. */
export async function uploadAvatarImage(
  userId: string,
  file: Express.Multer.File | undefined
): Promise<UploadedImage> {
  const { buffer } = validateImageFile(file);
  const result = await uploadBuffer(buffer, {
    folder: `bechedaw/avatars/${userId}`,
    transformation: "c_fill,g_face,w_512,h_512,q_auto:good",
    tags: ["avatar"],
  });
  return {
    url: result.secure_url,
    publicId: result.public_id,
    width: result.width,
    height: result.height,
    bytes: result.bytes,
    format: result.format,
  };
}

/** Listing photos live under `bechedaw/listings/<userId>` and are capped at 1600px. */
export async function uploadListingImage(
  userId: string,
  file: Express.Multer.File | undefined
): Promise<UploadedImage> {
  const { buffer } = validateImageFile(file);
  const result = await uploadBuffer(buffer, {
    folder: `bechedaw/listings/${userId}`,
    transformation: "c_limit,w_1600,h_1600,q_auto:good",
    tags: ["listing"],
  });
  return {
    url: result.secure_url,
    publicId: result.public_id,
    width: result.width,
    height: result.height,
    bytes: result.bytes,
    format: result.format,
  };
}

/* ------------------------------------------------------------------ */
/* Private seller documents (NID / business papers)                    */
/* ------------------------------------------------------------------ */

/** Stored reference format: `db:doc:<documentId>`. */
export function buildDocumentReference(documentId: string): string {
  return `${DOCUMENT_REF_PREFIX}${documentId}`;
}

export function parseDocumentReference(value: string): string | null {
  if (typeof value !== "string" || !value.startsWith(DOCUMENT_REF_PREFIX)) return null;
  const documentId = value.slice(DOCUMENT_REF_PREFIX.length).trim();
  if (!/^[0-9a-fA-F]{24}$/.test(documentId)) return null;
  return documentId;
}

/** True when `value` is a stored document reference owned by `userId`. */
export async function isOwnedDocumentReference(
  value: string,
  userId: string
): Promise<boolean> {
  const documentId = parseDocumentReference(value);
  if (!documentId || !Types.ObjectId.isValid(userId)) return false;
  const exists = await SellerDocument.exists({
    _id: new Types.ObjectId(documentId),
    userId: new Types.ObjectId(userId),
  });
  return Boolean(exists);
}

/**
 * Stores a seller's NID / business document in the private `sellerDocuments`
 * MongoDB collection. Nothing is sent to imgbb or any other public host.
 */
export async function uploadSellerDocument(
  userId: string,
  file: Express.Multer.File | undefined
): Promise<{ reference: string; format: ImageFormat; bytes: number }> {
  const { buffer, format, mimetype } = validateImageFile(file);
  const originalName =
    typeof file?.originalname === "string"
      ? file.originalname.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 200)
      : "";

  const created = await SellerDocument.create({
    userId: new Types.ObjectId(userId),
    originalName: originalName || "seller-document",
    format,
    mimeType: mimetype,
    bytes: buffer.length,
    data: buffer,
  });

  return {
    reference: buildDocumentReference(String(created._id)),
    format,
    bytes: buffer.length,
  };
}

export interface StoredSellerDocument {
  reference: string;
  filename: string;
  format: ImageFormat;
  mimeType: string;
  bytes: number;
  data: Buffer;
}

/** Loads a private document (including its binary payload) for an admin request. */
export async function readSellerDocument(
  reference: string,
  userId: string
): Promise<StoredSellerDocument | null> {
  const documentId = parseDocumentReference(reference);
  if (!documentId || !Types.ObjectId.isValid(userId)) return null;

  const stored = await SellerDocument.findOne({
    _id: new Types.ObjectId(documentId),
    userId: new Types.ObjectId(userId),
  })
    .select("+data")
    .lean();

  if (!stored) return null;
  const rawData = (stored as unknown as { data?: unknown }).data;
  if (!Buffer.isBuffer(rawData) || rawData.length === 0) return null;

  const format = ALLOWED_IMAGE_FORMATS.includes(stored.format as ImageFormat)
    ? (stored.format as ImageFormat)
    : "jpg";
  return {
    reference,
    filename: stored.originalName || "seller-document",
    format,
    mimeType: MIME_BY_FORMAT[format],
    bytes: rawData.length,
    data: rawData,
  };
}

/** Best-effort removal of a replaced private document; never throws. */
export async function destroyPrivateDocument(reference: string): Promise<void> {
  const documentId = parseDocumentReference(reference);
  if (!documentId) return;
  try {
    await SellerDocument.deleteOne({ _id: new Types.ObjectId(documentId) });
  } catch {
    // Cleanup is best-effort; the replaced document is no longer referenced.
  }
}
