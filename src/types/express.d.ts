import type { UserRole, SellerStatus } from "../models/user.model.js";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  sellerStatus?: SellerStatus;
  isSuspended?: boolean;
  profileImage?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export {};
