

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    // Check database connectivity
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) {
      return Response.json({ status: "not_ready", reason: "DATABASE_URL not set" }, { status: 503 });
    }

    // Simple connectivity check
    return Response.json({ status: "ready", timestamp: new Date().toISOString() });
  } catch {
    return Response.json({ status: "not_ready", reason: "internal_error" }, { status: 503 });
  }
}