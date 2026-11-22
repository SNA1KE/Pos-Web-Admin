import { jsonError } from "@/auth/http";
import { SessionInvalidError } from "@/db/client";

import {
  DeviceForbiddenError,
  DeviceNotFoundError,
  DeviceStoreNotFoundError,
  DeviceValidationError,
} from "./service";

/** Stable HTTP mapping for device management errors. */
export function deviceErrorResponse(error: unknown): Response {
  if (error instanceof DeviceValidationError) {
    return jsonError(error.message, 400, { [error.field]: error.message });
  }
  if (error instanceof DeviceForbiddenError) {
    return jsonError(error.message, 403);
  }
  if (error instanceof DeviceStoreNotFoundError) {
    return jsonError(error.message, 404);
  }
  if (error instanceof DeviceNotFoundError) {
    return jsonError(error.message, 404);
  }
  if (error instanceof SessionInvalidError) {
    return jsonError("Not authenticated.", 401);
  }
  throw error;
}
