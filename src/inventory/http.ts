import { jsonError } from "@/auth/http";
import { SessionInvalidError } from "@/db/client";

import {
  InventoryConflictError,
  InventoryForbiddenError,
  InventoryInsufficientStockError,
  InventoryStoreNotFoundError,
  InventoryVariantNotFoundError,
} from "./service";

/** Stable HTTP mapping for inventory domain errors. Unknown errors remain 500. */
export function inventoryErrorResponse(error: unknown): Response {
  if (error instanceof InventoryStoreNotFoundError || error instanceof InventoryVariantNotFoundError) {
    return jsonError(error.message, 404);
  }
  if (error instanceof InventoryForbiddenError) {
    return jsonError(error.message, 403);
  }
  if (error instanceof InventoryConflictError) {
    return jsonError(error.message, 409);
  }
  if (error instanceof InventoryInsufficientStockError) {
    return jsonError(error.message, 409, { quantity: error.message });
  }
  if (error instanceof SessionInvalidError) {
    return jsonError("Not authenticated.", 401);
  }
  throw error;
}
