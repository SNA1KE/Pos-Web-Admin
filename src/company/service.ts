import { eq, sql } from "drizzle-orm";

import { recordAuditEvent } from "@/audit/service";
import { withSession, type Db } from "@/db/client";
import { tenants } from "@/db/schema";

import { DEFAULT_COLORS, parseColors, type CompanyColors } from "./colors";

/** The colours a company chose, or null while it uses the default. */
export async function readCompanyColors(db: Db, tenantId: string): Promise<CompanyColors | null> {
  const [row] = await db
    .select({
      main: tenants.colorMain,
      background: tenants.colorBackground,
      text: tenants.colorText,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId));
  return parseColors(row);
}

export async function getCompanyColors(sessionId: string): Promise<CompanyColors> {
  const chosen = await withSession(sessionId, (db, ctx) => readCompanyColors(db, ctx.tenantId));
  return chosen ?? DEFAULT_COLORS;
}

/** Saves the company's colours; null goes back to the default. The database allows only the owner. */
export async function setCompanyColors(
  sessionId: string,
  input: CompanyColors | null,
): Promise<void> {
  // Picking the default colours by hand is the same as going back to the default.
  const colors = JSON.stringify(input) === JSON.stringify(DEFAULT_COLORS) ? null : input;
  await withSession(sessionId, async (db, ctx) => {
    await db.execute(
      sql`select auth.set_company_colors(${colors?.main ?? null}, ${colors?.background ?? null}, ${colors?.text ?? null})`,
    );
    await recordAuditEvent(db, {
      tenantId: ctx.tenantId,
      actorUserId: ctx.userId,
      actorType: "web",
      action: "company.colors_changed",
      entityType: "tenant",
      entityId: ctx.tenantId,
      metadata: { colors },
    });
  });
}
