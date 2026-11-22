import { jsonError, jsonOk } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { withSession } from "@/db/client";
import { stores } from "@/db/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const storeUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  active: z.boolean().optional(),
});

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
    const result = await withSession(principal.sessionId, async (db, ctx) => {
      const [store] = await db
        .select()
        .from(stores)
        .where(sql`${stores.id} = ${id} AND ${stores.tenantId} = ${ctx.tenantId}`)
        .limit(1);
      if (!store) throw new Error("Store not found");
      return store;
    });
    return jsonOk({ store: result });
  } catch (error: any) {
    return jsonError(error.message || "Failed to fetch store.", 404);
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params;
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
  const validation = storeUpdateSchema.safeParse(body);
  if (!validation.success) {
    return jsonError("Invalid store data.", 400);
  }
  try {
    const result = await withSession(principal.sessionId, async (db, ctx) => {
      const [store] = await db
        .update(stores)
        .set({
          ...validation.data,
          updatedAt: new Date(),
        })
        .where(sql`${stores.id} = ${id} AND ${stores.tenantId} = ${ctx.tenantId}`)
        .returning();
      if (!store) throw new Error("Store not found");
      return store;
    });
    return jsonOk({ store: result });
  } catch (error: any) {
    return jsonError(error.message || "Failed to update store.", 400);
  }
}
