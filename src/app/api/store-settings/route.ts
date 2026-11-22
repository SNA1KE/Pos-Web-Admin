import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { withSession } from "@/db/client";
import { currentPrincipal } from "@/catalog/http";
import { storeSettingsErrorResponse } from "@/store-settings/http";
import {
  getStoreSettings,
  createStoreSettings,
  updateStoreSettings,
  archiveStoreSettings,
} from "@/store-settings/service";
import { insertStoreSettingsSchema, updateStoreSettingsSchema } from "@/store-settings/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/store-settings — get current store settings. */
export async function GET(request: Request): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  try {
    const storeId = new URL(request.url).searchParams.get("storeId");
    if (!storeId) return jsonError("storeId is required.", 400);
    const settings = await withSession(principal.sessionId, (db, ctx) =>
      getStoreSettings(db, storeId, ctx),
    );
    return jsonOk({ settings });
  } catch (error) {
    return storeSettingsErrorResponse(error);
  }
}

/** POST /api/store-settings — create/store settings. Owner/manager only. */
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
  const validation = insertStoreSettingsSchema.safeParse(body);
  if (!validation.success) {
    const field = String(validation.error.issues[0]?.path[0] ?? "form");
    return storeSettingsErrorResponse(
      new (await import("@/store-settings/service")).StoreSettingsValidationError(
        field,
        validation.error.issues[0]?.message ?? "Check the store settings.",
      ),
    );
  }
  try {
    const settings = await withSession(principal.sessionId, (db, ctx) =>
      createStoreSettings(db, validation.data.storeId, ctx.tenantId, validation.data, ctx),
    );
    return jsonOk({ settings }, 201);
  } catch (error) {
    return storeSettingsErrorResponse(error);
  }
}

/** PUT /api/store-settings — update store settings. Owner/manager only. */
export async function PUT(request: Request): Promise<Response> {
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
  const validation = updateStoreSettingsSchema.safeParse(body);
  if (!validation.success) {
    const field = String(validation.error.issues[0]?.path[0] ?? "form");
    return storeSettingsErrorResponse(
      new (await import("@/store-settings/service")).StoreSettingsValidationError(
        field,
        validation.error.issues[0]?.message ?? "Check the store settings.",
      ),
    );
  }
  try {
    const settings = await withSession(principal.sessionId, (db, ctx) =>
      updateStoreSettings(db, validation.data.storeId, validation.data, ctx),
    );
    return jsonOk({ settings });
  } catch (error) {
    return storeSettingsErrorResponse(error);
  }
}

/** DELETE /api/store-settings — archive store settings. Owner only. */
export async function DELETE(request: Request): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  if (!isSameOrigin(request)) {
    return jsonError("Request rejected.", 403);
  }
  try {
    const storeId = new URL(request.url).searchParams.get("storeId");
    if (!storeId) return jsonError("storeId is required.", 400);
    const settings = await withSession(principal.sessionId, (db, ctx) =>
      archiveStoreSettings(db, storeId, ctx),
    );
    return jsonOk({ settings });
  } catch (error) {
    return storeSettingsErrorResponse(error);
  }
}