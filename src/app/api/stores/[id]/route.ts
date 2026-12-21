import { and, eq, isNull } from "drizzle-orm";

import { recordAuditEvent } from "@/audit/service";
import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { catalogErrorResponse, currentPrincipal } from "@/catalog/http";
import { withSession } from "@/db/client";
import { stores } from "@/db/schema";
import { isUuid } from "@/inventory/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  const principal = await currentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  if (!isUuid(id)) return jsonError("Store not found.", 404);
  try {
    const store = await withSession(principal.sessionId, async (db, ctx) => {
      const rows = await db
        .select()
        .from(stores)
        .where(and(eq(stores.id, id), eq(stores.tenantId, ctx.tenantId), isNull(stores.deletedAt)))
        .limit(1);
      return rows[0];
    });
    return store ? jsonOk({ store }) : jsonError("Store not found.", 404);
  } catch (error) {
    return catalogErrorResponse(error);
  }
}

/** PUT /api/stores/:id `{name}` — rename. Owner only. */
export async function PUT(request: Request, { params }: Params): Promise<Response> {
  if (!isSameOrigin(request)) return jsonError("Request rejected.", 403);
  const { id } = await params;
  const principal = await currentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  if (principal.role !== "owner") return jsonError("Only the owner can rename a store.", 403);
  if (!isUuid(id)) return jsonError("Store not found.", 404);
  const body = (await request.json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 200) {
    return jsonError("Enter a store name of 1 to 200 characters.", 400);
  }
  try {
    const store = await withSession(principal.sessionId, async (db, ctx) => {
      const updated = (
        await db
          .update(stores)
          .set({ name, updatedAt: new Date() })
          .where(
            and(eq(stores.id, id), eq(stores.tenantId, ctx.tenantId), isNull(stores.deletedAt)),
          )
          .returning()
      )[0];
      if (updated) {
        await recordAuditEvent(db, {
          tenantId: ctx.tenantId,
          storeId: id,
          actorUserId: ctx.userId,
          actorType: "web",
          action: "store.renamed",
          entityType: "store",
          entityId: id,
          metadata: { name },
        });
      }
      return updated;
    });
    return store ? jsonOk({ store }) : jsonError("Store not found.", 404);
  } catch (error) {
    return catalogErrorResponse(error);
  }
}
