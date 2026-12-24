import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { AppError } from "../utils/AppError.js";

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  // Normalise known error shapes into { statusCode, message, errors? }
  let statusCode = 500;
  let message = "Internal server error";
  let errors: unknown;

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    message = err.message;
  } else if (err instanceof ZodError) {
    statusCode = 400;
    message = "Validation failed";
    errors = err.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
  } else if (err instanceof Error) {
    // Mongoose / Mongo duplicate key
    const anyErr = err as Error & {
      code?: number;
      keyValue?: Record<string, unknown>;
      name?: string;
      path?: string;
    };
    if (anyErr.code === 11000) {
      statusCode = 409;
      const field = anyErr.keyValue ? Object.keys(anyErr.keyValue)[0] : undefined;
      message = field ? `Duplicate value for ${field}` : "Duplicate value";
    } else if (anyErr.name === "CastError") {
      statusCode = 400;
      message = "Invalid resource identifier";
    } else if (anyErr.name === "ValidationError") {
      statusCode = 400;
      message = err.message;
    } else {
      message = process.env.NODE_ENV === "production" ? "Internal server error" : err.message;
    }
  }

  if (statusCode >= 500) {
    console.error("[error]", err);
  }

  res.status(statusCode).json({
    success: false,
    message,
    ...(errors ? { errors } : {}),
  });
}
