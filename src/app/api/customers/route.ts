import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { customerErrorResponse } from "@/customers/http";
import { createCustomer, listCustomers } from "@/customers/service";
import { insertCustomerSchema } from "@/customers/validation";
import { withSession } from "@/db/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function bounded(raw: string | null, fallback: number, max: number): number {
  const value = Number(raw ?? fallback);
  return Number.isInteger(value) && value >= 1 ? Math.min(value, max) : fallback;
}

/** GET /api/customers — tenant customer directory with pagination and filtering. */
export async function GET(request: Request): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  const params = new URL(request.url).searchParams;
  try {
    return jsonOk(
      await withSession(principal.sessionId, (db, ctx) =>
        listCustomers(db, ctx, {
          search: params.get("search") ?? undefined,
          status: params.get("status") ?? undefined,
          page: bounded(params.get("page"), 1, 100_000),
          pageSize: bounded(params.get("pageSize"), 20, 100),
        }),
      ),
    );
  } catch (error) {
    return customerErrorResponse(error);
  }
}

/** POST /api/customers — create a customer. Owner/manager only. */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return jsonError("Request rejected.", 403);
  const principal = await currentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  const parsed = insertCustomerSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const message = issue?.message ?? "Check the customer details.";
    return jsonError(message, 400, { [String(issue?.path[0] ?? "form")]: message });
  }
  try {
    const customer = await withSession(principal.sessionId, (db, ctx) =>
      createCustomer(db, parsed.data, ctx),
    );
    return jsonOk({ customer }, 201);
  } catch (error) {
    return customerErrorResponse(error);
  }
}
