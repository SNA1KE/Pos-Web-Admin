import { jsonError, jsonOk } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { withSession } from "@/db/client";
import { stores } from "@/db/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const storeSchema = z.object({
  name: z.string().min(1).max(200),
});

export async function GET(): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  try {
    const result = await withSession(principal.sessionId, async (db, ctx) => {
      const storeList = await db
        .select()
        .from(stores)
        .where(sql`${stores.tenantId} = ${ctx.tenantId} AND ${stores.deletedAt} IS NULL`)
        .orderBy(stores.name);
      return storeList;
    });
    return jsonOk({ stores: result });
  } catch (error) {
    return jsonError("Failed to fetch stores.", 500);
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
  const validation = storeSchema.safeParse(body);
  if (!validation.success) {
    return jsonError("Invalid store data.", 400);
  }
  try {
    const result = await withSession(principal.sessionId, async (db, ctx) => {
      const [store] = await db
        .insert(stores)
        .values({
          tenantId: ctx.tenantId,
          name: validation.data.name,
        })
        .returning();
      return store;
    });
    return jsonOk({ store: result }, 201);
  } catch (error) {
    return jsonError("Failed to create store.", 500);
  }
}