import { jsonError } from "@/auth/http";
import {
  StoreSettingsValidationError,
  StoreSettingsNotFoundError,
  StoreTenantError,
} from "@/store-settings/service";

/** Map store settings service errors to HTTP responses. */
export function storeSettingsErrorResponse(error: unknown): Response {
  if (error instanceof StoreSettingsValidationError) {
    const field = (error as any).field ?? "form";
    const message = (error as any).message ?? "Check the store settings.";
    return jsonError(message, 400, { [field]: message });
  }
  if (error instanceof StoreSettingsNotFoundError) {
    return jsonError(error.message, 404);
  }
  if (error instanceof StoreTenantError) {
    return jsonError(error.message, 403);
  }
  // Generic fallback
  return jsonError("An unexpected error occurred.", 500);
}

/** Safe store settings data for serialization. */
export function storeSettingsToDto(settings: any): any {
  const {
    taxRate,
    taxInclusive,
    taxRounding,
    currencyScale,
    currencyCode,
    ...rest
  } = settings;
  return {
    ...rest,
    taxRate: Number(taxRate ?? 0),
    taxInclusive: taxInclusive ?? false,
    taxRounding: taxRounding ?? "half_up",
    currencyScale: currencyScale ?? 2,
    currencyCode: currencyCode ?? "USD",
  };
}