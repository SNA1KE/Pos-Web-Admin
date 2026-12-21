import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { customerErrorResponse } from "@/customers/http";
import {
  getCustomerById,
  setCustomerArchived,
  updateCustomer,
  type Customer,
} from "@/customers/service";
import { updateCustomerSchema } from "@/customers/validation";
import { withSession, type Db, type SessionContext } from "@/db/client";
import { isUuid } from "@/sales/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

async function run(
  request: Request,
  { params }: RouteContext,
  work: (db: Db, id: string, ctx: SessionContext) => Promise<Customer>,
): Promise<Response> {
  if (!isSameOrigin(request)) return jsonError("Request rejected.", 403);
  const principal = await currentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  const { id } = await params;
  if (!isUuid(id)) return jsonError("Customer not found.", 404);
  try {
    const customer = await withSession(principal.sessionId, (db, ctx) => work(db, id, ctx));
    return jsonOk({ customer });
  } catch (error) {
    return customerErrorResponse(error);
  }
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return run(request, context, getCustomerById);
}

/** PUT — edit. Owner/manager only. */
export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  const parsed = updateCustomerSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const message = issue?.message ?? "Check the customer details.";
    return jsonError(message, 400, { [String(issue?.path[0] ?? "form")]: message });
  }
  return run(request, context, (db, id, ctx) => updateCustomer(db, id, parsed.data, ctx));
}

/** DELETE — archive (soft delete). Owner/manager only. */
export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return run(request, context, (db, id, ctx) => setCustomerArchived(db, id, true, ctx));
}

/** POST — restore an archived customer. Owner/manager only. */
export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return run(request, context, (db, id, ctx) => setCustomerArchived(db, id, false, ctx));
}
