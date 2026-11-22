import { jsonError, noStore } from "@/auth/http";
import { NextResponse } from "next/server";

import {
  EmployeeEmailTakenError,
  EmployeeForbiddenError,
  EmployeeNotFoundError,
  EmployeeOpenShiftError,
  EmployeeSelfPrivilegeError,
  EmployeeStoreNotFoundError,
  EmployeeValidationError,
} from "./service";
import {
  EmployeePinInvalidError,
  EmployeePinLockedError,
  EmployeeSessionInvalidError,
  EmployeeShiftOpenError,
} from "./session";

/** Stable HTTP mapping for employee/PIN/session domain errors. */
export function employeeErrorResponse(error: unknown): Response {
  if (error instanceof EmployeeValidationError) {
    return jsonError(error.message, 400, { [error.field]: error.message });
  }
  if (error instanceof EmployeeEmailTakenError) {
    return jsonError(error.message, 409, { email: error.message });
  }
  if (error instanceof EmployeePinInvalidError) {
    return jsonError(error.message, 401);
  }
  if (error instanceof EmployeePinLockedError) {
    const response = jsonError(error.message, 429);
    if (error.lockedUntil) {
      const seconds = Math.max(
        1,
        Math.ceil((new Date(error.lockedUntil).getTime() - Date.now()) / 1000),
      );
      response.headers.set("Retry-After", String(seconds));
    }
    return response;
  }
  if (error instanceof EmployeeSessionInvalidError) {
    return jsonError(error.message, 401);
  }
  if (
    error instanceof EmployeeOpenShiftError ||
    error instanceof EmployeeShiftOpenError
  ) {
    return jsonError(error.message, 409, { shift: error.message });
  }
  if (error instanceof EmployeeSelfPrivilegeError) {
    return jsonError(error.message, 403);
  }
  if (error instanceof EmployeeForbiddenError) {
    return jsonError(error.message, 403);
  }
  if (
    error instanceof EmployeeNotFoundError ||
    error instanceof EmployeeStoreNotFoundError
  ) {
    return jsonError(error.message, 404);
  }
  return noStore(NextResponse.json({ error: "The request could not be completed." }, { status: 500 }));
}
