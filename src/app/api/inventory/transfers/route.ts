import { jsonError, jsonOk } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { withSession } from "@/db/client";
import { inventoryTransfers } from "@/db/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { createTransfer } from "@/inventory/transfers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const transferSchema = z.object({
  fromStoreId: z.string().uuid(),
  toStoreId: z.string().uuid(),
  variantId: z.string().uuid(),
  quantity: z.string(),
  reference: z.string().optional(),
  reason: z.string().optional(),
  note: z.string().optional(),
});

export async function GET(): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  try {
    const result = await withSession(principal.sessionId, async (db, ctx) => {
      const transfers = await db
        .select()
        .from(inventoryTransfers)
        .where(sql`${inventoryTransfers.tenantId} = ${ctx.tenantId}`)
        .orderBy(sql`${inventoryTransfers.createdAt} DESC`);
      return transfers;
    });
    return jsonOk({ transfers: result });
  } catch (error) {
    return jsonError("Failed to fetch transfers.", 500);
  }
}

export async function POST(request: Request): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  if (principal.role !== "owner" && principal.role !== "manager") {
    return jsonError("Not authorized.", 403);
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Request body must be valid JSON.", 400);
  }
  const validation = transferSchema.safeParse(body);
  if (!validation.success) {
    return jsonError("Invalid transfer data.", 400);
  }
  try {
    const result = await withSession(principal.sessionId, async (db, ctx) => {
      return await createTransfer(db, ctx, validation.data);
    });
    return jsonOk({ transfer: result }, 201);
  } catch (error: any) {
    return jsonError(error.message || "Failed to create transfer.", 400);
  }
}
