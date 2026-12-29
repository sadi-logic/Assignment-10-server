import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { MAX_UPLOAD_BYTES } from "../services/upload.service.js";
import { AppError } from "../utils/AppError.js";

/**
 * Multer instance that keeps uploaded files in memory (nothing is written to
 * the server disk) and caps each upload at 4 MB / one file.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
    fields: 8,
    parts: 10,
  },
});

/**
 * Accepts a single image in the multipart field `file` (default) and converts
 * multer errors into the API's standard AppError shape.
 */
export function singleImageUpload(fieldName = "file") {
  const middleware = upload.single(fieldName);

  return (req: Request, res: Response, next: NextFunction) => {
    middleware(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          next(new AppError("Image is too large. Please upload a file under 4 MB.", 413));
          return;
        }
        if (err.code === "LIMIT_UNEXPECTED_FILE") {
          next(
            new AppError(
              `Unexpected upload field. Send the image as the multipart field "${fieldName}".`,
              400
            )
          );
          return;
        }
        next(new AppError("Upload failed. Please choose the image again.", 400));
        return;
      }
      next(err);
    });
  };
}
