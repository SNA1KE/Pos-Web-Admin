import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { withSession } from "@/db/client";
import { currentPrincipal } from "@/catalog/http";
import { customerErrorResponse } from "@/customers/http";
import { createCustomer, listCustomers, CustomerValidationError } from "@/customers/service";
import { insertCustomerSchema } from "@/customers/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/customers — tenant customer directory with pagination and filtering. */
export async function GET(request: Request): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  try {
    const params = new URL(request.url).searchParams;
    const { customers, total } = await withSession(principal.sessionId, (db, ctx) =>
      listCustomers(db, ctx, {
        search: params.get("search") ?? undefined,
        status: params.get("status") ?? undefined,
        page: Number(params.get("page") ?? 1),
        pageSize: Number(params.get("pageSize") ?? 20),
      }),
    );
    return jsonOk({ customers, total });
  } catch (error) {
    return customerErrorResponse(error);
  }
}

/** POST /api/customers — create a new customer. */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }
  const validation = insertCustomerSchema.safeParse(body);
  if (!validation.success) {
    const field = String(validation.error.issues[0]?.path[0] ?? "form");
    return customerErrorResponse(
      new CustomerValidationError(
        field,
        validation.error.issues[0]?.message ?? "Check the customer details.",
      ),
    );
  }
  try {
    const customer = await withSession(principal.sessionId, (db, ctx) =>
      createCustomer(db, validation.data, ctx),
    );
    return jsonOk({ customer }, 201);
  } catch (error) {
    return customerErrorResponse(error);
  }
}