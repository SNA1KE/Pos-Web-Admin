import { jsonError, jsonOk } from "@/auth/http";
import { __withPooledClient, createDrizzle } from "@/db/client";
import {
  createSupportSession,
  validateSupportSession,
  revokeSupportSession,
} from "@/support/service";
import { supportErrorResponse } from "@/support/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  // Get support session from cookie
  const cookies = request.headers.get("cookie") || "";
  const sessionMatch = cookies.match(/pos_support_session=([^;]+)/);
  const supportSessionId = sessionMatch ? sessionMatch[1] : null;

  if (!supportSessionId) {
    return jsonError("Support authentication required.", 401);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("Invalid JSON body.", 400);
  }

  const data = (body as Record<string, unknown>) || {};
  const targetTenantId = data.targetTenantId;
  const reason = data.reason;
  const caseReference = data.caseReference;
  const impersonation = data.impersonation;
  const expiryMinutes = data.expiryMinutes;

  if (typeof targetTenantId !== "string" || typeof reason !== "string") {
    return jsonError("targetTenantId and reason are required.", 400);
  }

  try {
    const result = await __withPooledClient(async (client) => {
      const db = createDrizzle(client);

      // Validate support session
      const validation = await validateSupportSession(db, supportSessionId);
      if (!validation) {
        throw new Error("Invalid support session");
      }

      const sessionId = await createSupportSession(
        db,
        validation.supportUser.id,
        targetTenantId,
        reason,
        typeof caseReference === "string" ? caseReference : null,
        typeof impersonation === "boolean" ? impersonation : false,
        Math.min(typeof expiryMinutes === "number" ? expiryMinutes : 15, 30),
      );

      return { sessionId, supportUserId: validation.supportUser.id };
    });

    const expiry = Math.min(typeof expiryMinutes === "number" ? expiryMinutes : 15, 30);
    return jsonOk({ sessionId: result.sessionId, expiresIn: expiry * 60 });
  } catch (error) {
    return supportErrorResponse(error);
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("sessionId");
  const revokedBy = url.searchParams.get("revokedBy");

  if (!sessionId || !revokedBy) {
    return jsonError("sessionId and revokedBy are required.", 400);
  }

  try {
    await __withPooledClient(async (client) => {
      const db = createDrizzle(client);
      await revokeSupportSession(db, sessionId, revokedBy);
    });
    return jsonOk({ revoked: true });
  } catch (error) {
    return supportErrorResponse(error);
  }
}
