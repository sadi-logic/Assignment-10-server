import { Types } from "mongoose";
import { Notification, type NotificationType } from "../models/index.js";

export interface NotificationInput {
  userId: string | Types.ObjectId;
  type: NotificationType;
  title: string;
  message: string;
  link?: string;
}

/**
 * Creates an in-app notification. Notification delivery must never break the
 * business action that triggered it, so failures are logged and swallowed.
 */
export async function notify(input: NotificationInput): Promise<void> {
  try {
    if (!Types.ObjectId.isValid(String(input.userId))) return;
    await Notification.create({
      userId: new Types.ObjectId(String(input.userId)),
      type: input.type,
      title: input.title.trim().slice(0, 160),
      message: input.message.trim().slice(0, 600),
      link: (input.link ?? "").trim().slice(0, 300),
    });
  } catch (error) {
    console.error("[notifications] failed to create notification:", error);
  }
}
