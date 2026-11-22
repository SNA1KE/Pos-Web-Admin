import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { withSession } from "@/db/client";
import { currentPrincipal } from "@/catalog/http";
import { customerErrorResponse } from "@/customers/http";
import { updateCustomer, archiveCustomer, getCustomerById, CustomerValidationError } from "@/customers/service";
import { updateCustomerSchema } from "@/customers/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/customers/[id] — get a single customer by ID. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params;
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  try {
    const customer = await withSession(principal.sessionId, (db, ctx) =>
      getCustomerById(db, id, ctx),
    );
    return jsonOk({ customer });
  } catch (error) {
    return customerErrorResponse(error);
  }
}

/** PUT /api/customers/[id] — edit/ update a customer. Owner/manager only. */
export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params;
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }
  const validation = updateCustomerSchema.safeParse(body);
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
      updateCustomer(db, id, validation.data, ctx),
    );
    return jsonOk({ customer });
  } catch (error) {
    return customerErrorResponse(error);
  }
}

/** DELETE /api/customers/[id] — archive a customer (soft delete). Owner/manager only. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params;
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }
  try {
    const customer = await withSession(principal.sessionId, (db, ctx) =>
      archiveCustomer(db, id, ctx),
    );
    return jsonOk({ customer });
  } catch (error) {
    return customerErrorResponse(error);
  }
}

/** POST /api/customers/[id]/restore — restore an archived customer. Owner only. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params;
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }
  try {
    const customer = await withSession(principal.sessionId, (db, ctx) =>
      updateCustomer(db, id, { status: "active" }, ctx),
    );
    return jsonOk({ customer });
  } catch (error) {
    return customerErrorResponse(error);
  }
}