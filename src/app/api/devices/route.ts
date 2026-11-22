import { jsonError, jsonOk, isSameOrigin } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";

import { deviceErrorResponse } from "@/devices/http";
import { enrollDevice, listDevices } from "@/devices/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/devices — list registered POS devices for the caller's tenant.
 * POST /api/devices — enroll a device against one of the caller's stores.
 *
 * The tenant comes from the session and the store is validated by the database
 * function. The response of POST is the only place the plaintext device token ever
 * appears; it is not retrievable afterwards.
 */
export async function GET(): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }

  try {
    const devices = await listDevices(principal.sessionId);
    return jsonOk({ devices });
  } catch (error) {
    return deviceErrorResponse(error);
  }
}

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

  if (!body || typeof body !== "object") {
    return jsonError("Request body must be an object.", 400);
  }
  const candidate = body as { name?: unknown; storeId?: unknown };
  if (typeof candidate.name !== "string" || typeof candidate.storeId !== "string") {
    return jsonError("A device name and store are required.", 400, {
      name: "A device name is required.",
      storeId: "A store is required.",
    });
  }

  try {
    const enrolled = await enrollDevice(principal.sessionId, {
      name: candidate.name,
      storeId: candidate.storeId,
    });
    return jsonOk({ ...enrolled }, 201);
  } catch (error) {
    return deviceErrorResponse(error);
  }
}
