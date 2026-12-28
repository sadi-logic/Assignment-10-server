import type { Request, Response } from "express";
import { Types } from "mongoose";
import { Notification } from "../models/index.js";
import { AppError } from "../utils/AppError.js";
import {
  notificationParamsSchema,
  notificationsQuerySchema,
} from "../validators/admin.validator.js";

function requireUserId(req: Request): string {
  if (!req.user) throw new AppError("Authentication required. Please log in.", 401);
  return req.user.id;
}

function serializeNotification(raw: object) {
  const record = raw as Record<string, unknown>;
  return {
    id: String(record._id),
    type: typeof record.type === "string" ? record.type : "",
    title: typeof record.title === "string" ? record.title : "",
    message: typeof record.message === "string" ? record.message : "",
    link: typeof record.link === "string" ? record.link : "",
    read: record.read === true,
    createdAt:
      record.createdAt instanceof Date
        ? record.createdAt.toISOString()
        : String(record.createdAt ?? ""),
  };
}

/** GET /api/notifications - the signed-in member's in-app notifications. */
export async function listNotifications(req: Request, res: Response) {
  const userId = requireUserId(req);
  const query = notificationsQuerySchema.parse(req.query);
  const ownerId = new Types.ObjectId(userId);

  const filter: Record<string, unknown> = { userId: ownerId };
  if (query.unreadOnly === "true") filter.read = false;

  const skip = (query.page - 1) * query.limit;
  const [total, unreadCount, docs] = await Promise.all([
    Notification.countDocuments(filter),
    Notification.countDocuments({ userId: ownerId, read: false }),
    Notification.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(query.limit)
      .lean(),
  ]);

  res.json({
    success: true,
    data: {
      notifications: docs.map(serializeNotification),
      unreadCount,
      pagination: {
        page: query.page,
        limit: query.limit,
        total,
        totalPages: Math.ceil(total / query.limit),
      },
    },
  });
}

/** PATCH /api/notifications/:id/read - mark one of the caller's notifications read. */
export async function markNotificationRead(req: Request, res: Response) {
  const userId = requireUserId(req);
  const { id } = notificationParamsSchema.parse(req.params);

  const updated = await Notification.findOneAndUpdate(
    { _id: id, userId: new Types.ObjectId(userId) },
    { $set: { read: true } },
    { new: true }
  ).lean();
  if (!updated) throw new AppError("Notification not found.", 404);

  const unreadCount = await Notification.countDocuments({
    userId: new Types.ObjectId(userId),
    read: false,
  });

  res.json({
    success: true,
    message: "Notification marked as read.",
    data: { notification: serializeNotification(updated), unreadCount },
  });
}

/** POST /api/notifications/read-all - mark every notification for the caller read. */
export async function markAllNotificationsRead(req: Request, res: Response) {
  const userId = requireUserId(req);
  const result = await Notification.updateMany(
    { userId: new Types.ObjectId(userId), read: false },
    { $set: { read: true } }
  );

  res.json({
    success: true,
    message: "All notifications marked as read.",
    data: { modified: result.modifiedCount, unreadCount: 0 },
  });
}
