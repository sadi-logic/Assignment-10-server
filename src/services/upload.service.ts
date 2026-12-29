import { v2 as cloudinary } from "cloudinary";
import type { UploadApiOptions, UploadApiResponse } from "cloudinary";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";

/** Vercel serverless functions cap request bodies at ~4.5 MB, so keep uploads below that. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

export const DOCUMENT_REF_PREFIX = "cld:doc:";
export const DOCUMENT_LABEL = "Uploaded document";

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

export function documentFolderForUser(userId: string): string {
  return `bechedaw/private/documents/${userId}`;
}

/** Stored reference format: `cld:doc:<publicId>|<format>`. */
export function buildDocumentReference(publicId: string, format: string): string {
  return `${DOCUMENT_REF_PREFIX}${publicId}|${format.toLowerCase()}`;
}

export interface ParsedDocumentReference {
  publicId: string;
  format: ImageFormat;
}

export function parseDocumentReference(value: string): ParsedDocumentReference | null {
  if (typeof value !== "string" || !value.startsWith(DOCUMENT_REF_PREFIX)) return null;
  const rest = value.slice(DOCUMENT_REF_PREFIX.length);
  const separator = rest.lastIndexOf("|");
  if (separator <= 0) return null;
  const publicId = rest.slice(0, separator);
  const format = rest.slice(separator + 1).toLowerCase();
  if (!/^[A-Za-z0-9_\-/]+$/.test(publicId) || publicId.includes("..")) return null;
  if (!ALLOWED_IMAGE_FORMATS.includes(format as ImageFormat)) return null;
  return { publicId, format: format as ImageFormat };
}

/** True when `value` is an uploaded document that belongs to `userId`'s private folder. */
export function isOwnedDocumentReference(value: string, userId: string): boolean {
  const parsed = parseDocumentReference(value);
  if (!parsed) return false;
  return parsed.publicId.startsWith(`${documentFolderForUser(userId)}/`);
}

/**
 * Uploads a seller's NID / business document as a Cloudinary *authenticated*
 * asset. Authenticated assets cannot be fetched from a plain URL; admins get a
 * short-lived signed link via `createDocumentDownloadUrl`.
 */
export async function uploadSellerDocument(
  userId: string,
  file: Express.Multer.File | undefined
): Promise<{ reference: string; format: ImageFormat; bytes: number }> {
  const { buffer, format } = validateImageFile(file);
  const result = await uploadBuffer(buffer, {
    folder: documentFolderForUser(userId),
    type: "authenticated",
    tags: ["seller-document"],
  });
  return {
    reference: buildDocumentReference(result.public_id, format),
    format,
    bytes: result.bytes,
  };
}

export interface SignedDocumentLink {
  url: string;
  format: ImageFormat;
  expiresAt: string;
}

/** Builds a short-lived (5 minute) signed download URL for an authenticated asset. */
export function createDocumentDownloadUrl(reference: string): SignedDocumentLink | null {
  const parsed = parseDocumentReference(reference);
  if (!parsed) return null;
  ensureCloudinaryConfigured();
  const expiresAtSeconds = Math.floor(Date.now() / 1000) + 5 * 60;
  const url = cloudinary.utils.private_download_url(parsed.publicId, parsed.format, {
    resource_type: "image",
    type: "authenticated",
    expires_at: expiresAtSeconds,
  });
  return {
    url,
    format: parsed.format,
    expiresAt: new Date(expiresAtSeconds * 1000).toISOString(),
  };
}

/** Best-effort removal of a replaced private document; never throws. */
export async function destroyPrivateDocument(reference: string): Promise<void> {
  const parsed = parseDocumentReference(reference);
  if (!parsed || !isCloudinaryConfigured()) return;
  try {
    ensureCloudinaryConfigured();
    await cloudinary.uploader.destroy(parsed.publicId, {
      resource_type: "image",
      type: "authenticated",
      invalidate: true,
    });
  } catch {
    // Cleanup is best-effort; the replaced asset is no longer referenced.
  }
}
