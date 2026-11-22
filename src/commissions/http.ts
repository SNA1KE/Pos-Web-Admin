import { jsonError } from "@/auth/http";

export class CommissionNotFoundError extends Error {
  constructor(msg = "Commission not found.") { super(msg); this.name = "CommissionNotFoundError"; }
}

export function commissionErrorResponse(error: unknown): Response {
  if (error instanceof CommissionNotFoundError) {
    return jsonError(error.message, 404);
  }
  return jsonError("An unexpected error occurred.", 500);
}