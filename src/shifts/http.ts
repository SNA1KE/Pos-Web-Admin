import { NextResponse } from "next/server";

import { jsonError, noStore } from "@/auth/http";
import { EmployeeSessionInvalidError } from "@/employees/session";
import {
  ShiftAlreadyOpenError,
  ShiftClosedError,
  ShiftForbiddenError,
  ShiftNotFoundError,
  ShiftValidationError,
} from "./service";

/** Stable HTTP mapping for shift lifecycle errors. */
export function shiftErrorResponse(error: unknown): Response {
  if (error instanceof EmployeeSessionInvalidError) {
    return jsonError(error.message, 401);
  }
  if (error instanceof ShiftValidationError) {
    return jsonError(error.message, 400, { [error.field]: error.message });
  }
  if (error instanceof ShiftAlreadyOpenError || error instanceof ShiftClosedError) {
    return noStore(
      NextResponse.json(
        { error: error.message, code: error instanceof ShiftClosedError ? "SHIFT_CLOSED" : "SHIFT_OPEN" },
        { status: 409 },
      ),
    );
  }
  if (error instanceof ShiftForbiddenError) {
    return jsonError(error.message, 403);
  }
  if (error instanceof ShiftNotFoundError) {
    return jsonError(error.message, 404);
  }
  return noStore(NextResponse.json({ error: "The request could not be completed." }, { status: 500 }));
}
