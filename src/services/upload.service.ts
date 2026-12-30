import { Types } from "mongoose";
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

const IMGBB_UPLOAD_URL = "https://api.imgbb.com/1/upload";
const IMGBB_TIMEOUT_MS = 20_000;

const UPLOAD_UNAVAILABLE_MESSAGE =
  "File uploads are not available yet. Add IMGBB_API_KEY to the server environment and restart.";

/** True when the imgbb API key is present in the server environment. */
export function isImgbbConfigured(): boolean {
  return Boolean(env.IMGBB_API_KEY);
}

function ensureImgbbConfigured(): void {
  if (!isImgbbConfigured()) {
    throw new AppError(UPLOAD_UNAVAILABLE_MESSAGE, 503);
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

interface ImgbbUploadResponse {
  success?: boolean;
  data?: {
    id?: string;
    url?: string;
    width?: string | number;
    height?: string | number;
    size?: string | number;
    image?: { extension?: string };
  };
  error?: { message?: string };
}

/**
 * Sends a validated image to imgbb and returns the hosted `data.url`.
 * The API key is read from the server environment and never sent to the client.
 */
async function uploadToImgbb(
  buffer: Buffer,
  format: ImageFormat,
  originalName?: string
): Promise<UploadedImage> {
  ensureImgbbConfigured();

  const form = new FormData();
  // imgbb accepts the image as a base64 string in the multipart `image` field.
  form.append("image", buffer.toString("base64"));
  const safeName = typeof originalName === "string"
    ? originalName.replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "-").slice(0, 60)
    : "";
  if (safeName) form.append("name", `bechedaw-${safeName}`);

  let response: Response;
  try {
    response = await fetch(
      `${IMGBB_UPLOAD_URL}?key=${encodeURIComponent(env.IMGBB_API_KEY)}`,
      {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(IMGBB_TIMEOUT_MS),
      }
    );
  } catch {
    throw new AppError("Image upload failed. Please try again.", 502);
  }

  let payload: ImgbbUploadResponse | null = null;
  try {
    payload = (await response.json()) as ImgbbUploadResponse;
  } catch {
    payload = null;
  }

  const data = payload?.data;
  const url = typeof data?.url === "string" ? data.url.trim() : "";
  if (!response.ok || payload?.success === false || !data || !/^https?:\/\//i.test(url)) {
    throw new AppError("Image upload failed. Please try again.", 502);
  }

  const width = Number(data.width);
  const height = Number(data.height);
  const bytes = Number(data.size);

  return {
    url,
    publicId: typeof data.id === "string" ? data.id : "",
    width: Number.isFinite(width) && width > 0 ? Math.round(width) : 0,
    height: Number.isFinite(height) && height > 0 ? Math.round(height) : 0,
    bytes: Number.isFinite(bytes) && bytes > 0 ? Math.round(bytes) : buffer.length,
    format,
  };
}

/* ------------------------------------------------------------------ */
/* Public images: avatars, listing photos, category covers (via imgbb) */
/* ------------------------------------------------------------------ */

/** Avatar uploads are stored publicly on imgbb; only the returned URL is kept. */
export async function uploadAvatarImage(
  _userId: string,
  file: Express.Multer.File | undefined
): Promise<UploadedImage> {
  const { buffer, format } = validateImageFile(file);
  return uploadToImgbb(buffer, format, file?.originalname);
}

/** Listing photos are stored publicly on imgbb; only the returned URL is kept. */
export async function uploadListingImage(
  _userId: string,
  file: Express.Multer.File | undefined
): Promise<UploadedImage> {
  const { buffer, format } = validateImageFile(file);
  return uploadToImgbb(buffer, format, file?.originalname);
}

/** Category cover images are stored publicly on imgbb; only the returned URL is kept. */
export async function uploadCategoryImage(
  _userId: string,
  file: Express.Multer.File | undefined
): Promise<UploadedImage> {
  const { buffer, format } = validateImageFile(file);
  return uploadToImgbb(buffer, format, file?.originalname);
}

/* ------------------------------------------------------------------ */
/* Private seller documents (NID / business papers) in MongoDB         */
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

/**
 * `lean()` queries bypass Mongoose casting, so the MongoDB driver returns a
 * BSON `Binary` for the Buffer `data` field instead of a Node Buffer. Convert
 * either representation (or a plain Uint8Array) into a Buffer.
 */
function toDocumentBuffer(value: unknown): Buffer | null {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) {
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  if (
    value !== null &&
    typeof value === "object" &&
    (value as { _bsontype?: unknown })._bsontype === "Binary"
  ) {
    const inner = (value as { buffer?: unknown }).buffer;
    if (Buffer.isBuffer(inner)) return inner;
    if (inner instanceof Uint8Array) {
      return Buffer.from(inner.buffer, inner.byteOffset, inner.byteLength);
    }
  }
  return null;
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
  const rawData = toDocumentBuffer((stored as unknown as { data?: unknown }).data);
  if (!rawData || rawData.length === 0) return null;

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
