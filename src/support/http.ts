import { jsonError } from "@/auth/http";
import {
  SupportAuthError,
  SupportForbiddenError,
  SupportSessionExpiredError,
  SupportTenantNotFoundError,
  SupportReadOnlyError,
} from "./service";

export function supportErrorResponse(error: unknown): Response {
  if (error instanceof SupportAuthError) {
    return jsonError(error.message, 401);
  }
  if (error instanceof SupportForbiddenError) {
    return jsonError(error.message, 403);
  }
  if (error instanceof SupportSessionExpiredError) {
    return jsonError(error.message, 401);
  }
  if (error instanceof SupportTenantNotFoundError) {
    return jsonError(error.message, 404);
  }
  if (error instanceof SupportReadOnlyError) {
    return jsonError(error.message, 403);
  }
  return jsonError("An unexpected error occurred.", 500);
}