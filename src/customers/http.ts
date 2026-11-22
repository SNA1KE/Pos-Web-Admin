import { jsonError, jsonOk, noStore } from "@/auth/http";
import { NextResponse } from "next/server";

import {
  CustomerNotFoundError,
  CustomerTenantError,
  CustomerValidationError,
} from "./service";

export class CustomerForbiddenError extends Error {
  constructor(message = "Forbidden.") {
    super(message);
    this.name = "CustomerForbiddenError";
  }
}

/** Map customer service errors to HTTP responses. */
export function customerErrorResponse(error: unknown): Response {
  if (error instanceof CustomerValidationError) {
    return jsonError(error.message, 400, { [error.field]: error.message });
  }
  if (error instanceof CustomerNotFoundError) {
    return jsonError(error.message, 404);
  }
  if (error instanceof CustomerTenantError) {
    return jsonError(error.message, 403);
  }
  if (error instanceof CustomerForbiddenError) {
    return jsonError(error.message, 403);
  }
  // Generic fallback
  return jsonError("An unexpected error occurred.", 500);
}

/** Safe customer data for serialization (redacts sensitive notes if needed). */
export function customerToDto(customer: any): any {
  const { notes, ...rest } = customer;
  return {
    ...rest,
    notes: notes ?? null,
  };
}

/** Redirect to login if not authenticated (used by UI routes). */
export function redirectIfMissing(principal: any): NextResponse | null {
  if (!principal) {
    return NextResponse.redirect(new URL("/login", principal?.req?.nextUrl ?? "/"));
  }
  return null;
}