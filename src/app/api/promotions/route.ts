import { jsonError, jsonOk } from "@/auth/http";
import { currentPrincipal } from "@/catalog/http";
import { sql } from "drizzle-orm";
import { withSession } from "@/db/client";
import { promotions } from "@/db/schema";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const promotionSchema = z.object({
  name: z.string().min(1),
  description: z.string().optional(),
  type: z.enum(["percentage", "fixed_amount"]),
  discountValue: z.string(),
  scope: z.enum(["order", "line", "product", "category"]),
  productId: z.string().uuid().optional(),
  variantId: z.string().uuid().optional(),
  code: z.string().optional(),
  minimumPurchase: z.string().optional(),
  usageLimit: z.number().optional(),
  usageLimitPerCustomer: z.number().optional(),
  startsAt: z.string(),
  endsAt: z.string().optional().nullable(),
  active: z.boolean().optional(),
  priority: z.number().optional(),
  stackable: z.boolean().optional(),
});

export async function GET(): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) {
    return jsonError("Not authenticated.", 401);
  }
  try {
    const result = await withSession(principal.sessionId, async (db, ctx) => {
      const promos = await db
        .select()
        .from(promotions)
        .where(sql`${promotions.tenantId} = ${ctx.tenantId} AND ${promotions.deletedAt} IS NULL`)
        .orderBy(sql`${promotions.priority} DESC, ${promotions.createdAt} DESC`);
      return promos;
    });
    return jsonOk({ promotions: result });
  } catch (error) {
    return jsonError("Failed to fetch promotions.", 500);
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
  const validation = promotionSchema.safeParse(body);
  if (!validation.success) {
    return jsonError("Invalid promotion data.", 400);
  }
  try {
    const result = await withSession(principal.sessionId, async (db, ctx) => {
      const [promo] = await db
        .insert(promotions)
        .values({
          tenantId: ctx.tenantId,
          name: validation.data.name,
          description: validation.data.description,
          type: validation.data.type,
          discountValue: validation.data.discountValue,
          scope: validation.data.scope,
          productId: validation.data.productId,
          variantId: validation.data.variantId,
          code: validation.data.code,
          minimumPurchase: validation.data.minimumPurchase,
          usageLimit: validation.data.usageLimit,
          usageLimitPerCustomer: validation.data.usageLimitPerCustomer,
          startsAt: new Date(validation.data.startsAt),
          endsAt: validation.data.endsAt ? new Date(validation.data.endsAt) : null,
          active: validation.data.active ?? true,
          priority: validation.data.priority ?? 0,
          stackable: validation.data.stackable ?? false,
          createdBy: ctx.userId,
        })
        .returning();
      return promo;
    });
    return jsonOk({ promotion: result }, 201);
  } catch (error) {
    return jsonError("Failed to create promotion.", 500);
  }
}