import { jsonError, jsonOk } from "@/auth/http";
import { __withPooledClient, createDrizzle } from "@/db/client";
import {
  getTenantDiagnostics,
  validateSupportSession,
} from "@/support/service";
import { supportErrorResponse } from "@/support/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params;
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("sessionId");

  if (!sessionId) {
    return jsonError("Support session ID required.", 401);
  }

  try {
    const result = await __withPooledClient(async (client) => {
      const db = createDrizzle(client);
      const validation = await validateSupportSession(db, sessionId);
      if (!validation) {
        throw new Error("Invalid support session");
      }

      return await getTenantDiagnostics(db, id);
    });

    return jsonOk(result);
  } catch (error) {
    return supportErrorResponse(error);
  }
}