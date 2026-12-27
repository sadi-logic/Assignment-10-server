import { Router } from "express";
import { chatWithAssistant } from "../controllers/assistant.controller.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export const assistantRouter = Router();

// Public shopping assistant — rate limited per IP in the controller.
assistantRouter.post("/", asyncHandler(chatWithAssistant));
