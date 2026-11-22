import { jsonOk } from "@/auth/http";
import { revokeSupportSessionById } from "@/support/auth";
import { SUPPORT_ACCESS_TOKEN_COOKIE } from "@/support/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const cookies = request.headers.get("cookie") || "";
  const sessionMatch = cookies.match(/pos_support_session=([^;]+)/);
  const sessionId = sessionMatch ? sessionMatch[1] : null;

  if (sessionId) {
    try {
      await revokeSupportSessionById(sessionId);
    } catch {
      // Ignore errors during logout
    }
  }

  const response = jsonOk({ success: true });
  response.cookies.set({
    name: SUPPORT_ACCESS_TOKEN_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  response.cookies.set({
    name: "pos_support_session",
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });

  return response;
}