import { NextResponse } from "next/server";

import { noStore } from "@/auth/http";
import { DeviceInvalidError, SessionInvalidError } from "@/db/client";
import { EmployeeSessionInvalidError } from "@/employees/session";

import {
  SaleCheckoutNotConfiguredError,
  SaleCheckoutSettingsChangedError,
  SaleConflictError,
  SaleEmployeeNotFoundError,
  SaleForbiddenError,
  SaleInsufficientStockError,
  SaleNotFoundError,
  SalePriceChangedError,
  SaleShiftClosedError,
  SaleShiftNotFoundError,
  SaleStoreNotFoundError,
  SaleTenderError,
  SaleVariantNotFoundError,
} from "./service";

/** Stable HTTP mapping for SALE-01 domain errors. Unknown errors remain 500. */
export function saleErrorResponse(error: unknown): Response {
  if (
    error instanceof SaleStoreNotFoundError ||
    error instanceof SaleEmployeeNotFoundError ||
    error instanceof SaleVariantNotFoundError ||
    error instanceof SaleNotFoundError
  ) {
    return jsonSaleError(error.message, 404);
  }
  if (error instanceof SaleForbiddenError) {
    return jsonSaleError(error.message, 403, "FORBIDDEN");
  }
  if (error instanceof SaleConflictError) {
    return jsonSaleError(error.message, 409, "IDEMPOTENCY_CONFLICT");
  }
  if (error instanceof SalePriceChangedError) {
    return jsonSaleError(error.message, 409, "PRICE_CHANGED", {
      variantIds: error.variantIds.join(","),
    });
  }
  if (error instanceof SaleInsufficientStockError) {
    return jsonSaleError(error.message, 409, "INSUFFICIENT_STOCK", {
      variantIds: error.variantIds.join(","),
    });
  }
  if (error instanceof SaleCheckoutNotConfiguredError) {
    return jsonSaleError(error.message, 409, "CHECKOUT_NOT_CONFIGURED");
  }
  if (error instanceof SaleCheckoutSettingsChangedError) {
    return jsonSaleError(error.message, 409, "CHECKOUT_SETTINGS_CHANGED");
  }
  if (error instanceof SaleTenderError) {
    return jsonSaleError(error.message, 400, "INVALID_TENDER", {
      [error.field]: error.message,
    });
  }
  if (error instanceof SaleShiftClosedError) {
    return jsonSaleError(error.message, 409, "SHIFT_CLOSED");
  }
  if (error instanceof SaleShiftNotFoundError) {
    return jsonSaleError(error.message, 409, "SHIFT_REQUIRED");
  }
  if (
    error instanceof DeviceInvalidError ||
    error instanceof SessionInvalidError ||
    error instanceof EmployeeSessionInvalidError
  ) {
    return jsonSaleError("Authentication required.", 401);
  }
  throw error;
}

export function jsonSaleError(
  message: string,
  status: number,
  code?: string,
  fields?: Record<string, string>,
): NextResponse {
  return noStore(
    NextResponse.json(
      { error: message, ...(code ? { code } : {}), ...(fields ? { fields } : {}) },
      { status },
    ),
  );
}
