import { jsonError } from "@/auth/http";
import { SessionInvalidError } from "@/db/client";

import {
  CustomerForbiddenError,
  CustomerNotFoundError,
  CustomerValidationError,
} from "./service";

/** Map customer service errors to HTTP responses. */
export function customerErrorResponse(error: unknown): Response {
  if (error instanceof CustomerValidationError) {
    return jsonError(error.message, 400, { [error.field]: error.message });
  }
  if (error instanceof CustomerNotFoundError) return jsonError(error.message, 404);
  if (error instanceof CustomerForbiddenError) return jsonError(error.message, 403);
  if (error instanceof SessionInvalidError) return jsonError("Not authenticated.", 401);
  console.error("[customers] unexpected error:", error);
  return jsonError("An unexpected error occurred.", 500);
}
