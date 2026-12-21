import { and, asc, eq, isNull } from "drizzle-orm";

import { recordAuditEvent } from "@/audit/service";
import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { catalogErrorResponse, currentPrincipal } from "@/catalog/http";
import { withSession } from "@/db/client";
import { stores } from "@/db/schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  try {
    const list = await withSession(principal.sessionId, (db, ctx) =>
      db
        .select()
        .from(stores)
        .where(and(eq(stores.tenantId, ctx.tenantId), isNull(stores.deletedAt)))
        .orderBy(asc(stores.name)),
    );
    return jsonOk({ stores: list });
  } catch (error) {
    return catalogErrorResponse(error);
  }
}

/** POST /api/stores `{name}` — owner only; managers are limited to assigned stores. */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return jsonError("Request rejected.", 403);
  const principal = await currentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  if (principal.role !== "owner") return jsonError("Only the owner can add a store.", 403);
  const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 200) {
    return jsonError("Enter a store name of 1 to 200 characters.", 400);
  }
  try {
    const store = await withSession(principal.sessionId, async (db, ctx) => {
      const created = (await db.insert(stores).values({ tenantId: ctx.tenantId, name }).returning())[0]!;
      await recordAuditEvent(db, {
        tenantId: ctx.tenantId,
        storeId: created.id,
        actorUserId: ctx.userId,
        actorType: "web",
        action: "store.created",
        entityType: "store",
        entityId: created.id,
        metadata: { name },
      });
      return created;
    });
    return jsonOk({ store }, 201);
  } catch (error) {
    return catalogErrorResponse(error);
  }
}
