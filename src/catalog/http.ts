import { jsonError } from "@/auth/http";
import { getCurrentPrincipal, type Principal } from "@/auth/principal";
import { SessionInvalidError } from "@/db/client";

import {
  CatalogConflictError,
  CatalogForbiddenError,
  ProductNotFoundError,
} from "./service";

/**
 * Shared HTTP concerns for catalog routes.
 *
 * The route layer never resolves a tenant: it forwards the session id that the single
 * server-side principal resolver produced. A missing/invalid session is 401 before any
 * tenant data is read.
 */
export async function currentPrincipal(): Promise<Principal | null> {
  return getCurrentPrincipal();
}

/** Maps domain errors to stable HTTP responses; unknown errors stay 500. */
export function catalogErrorResponse(error: unknown): Response {
  if (error instanceof ProductNotFoundError) {
    return jsonError(error.message, 404);
  }
  if (error instanceof CatalogForbiddenError) {
    return jsonError(error.message, 403);
  }
  if (error instanceof CatalogConflictError) {
    return jsonError(error.message, 409, { [error.field]: error.message });
  }
  if (error instanceof SessionInvalidError) {
    return jsonError("Not authenticated.", 401);
  }
  throw error;
}
