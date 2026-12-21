import { isSameOrigin, jsonError, jsonOk } from "@/auth/http";
import { catalogErrorResponse, currentPrincipal } from "@/catalog/http";
import {
  exportProducts,
  ImportError,
  importProducts,
  importStock,
  PRODUCT_TEMPLATE,
  STOCK_TEMPLATE,
} from "@/imports/service";
import { isUuid } from "@/inventory/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_CHARACTERS = 1_000_000;

/** GET /api/imports?file=catalog|product-template|stock-template — CSV download. */
export async function GET(request: Request): Promise<Response> {
  const principal = await currentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  const file = new URL(request.url).searchParams.get("file");
  try {
    const csv =
      file === "catalog"
        ? await exportProducts(principal.sessionId)
        : file === "product-template"
          ? PRODUCT_TEMPLATE
          : file === "stock-template"
            ? STOCK_TEMPLATE
            : null;
    if (csv === null) return jsonError("Unknown file.", 404);
    // The byte order mark makes Excel read accented names correctly.
    return new Response(`\uFEFF${csv}`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return catalogErrorResponse(error);
  }
}

/** POST /api/imports `{type: "products" | "stock", csv, storeId?}` */
export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return jsonError("Request rejected.", 403);
  const principal = await currentPrincipal();
  if (!principal) return jsonError("Not authenticated.", 401);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (typeof body?.csv !== "string" || body.csv.length > MAX_CHARACTERS) {
    return jsonError("Choose a CSV file smaller than 1 MB.", 400);
  }
  try {
    if (body.type === "products") {
      return jsonOk(await importProducts(principal.sessionId, body.csv));
    }
    if (body.type === "stock") {
      if (!isUuid(body.storeId)) return jsonError("Choose a store.", 400);
      return jsonOk(await importStock(principal.sessionId, body.storeId, body.csv));
    }
    return jsonError("Unknown import type.", 400);
  } catch (error) {
    if (error instanceof ImportError) return jsonError(error.message, 400);
    return catalogErrorResponse(error);
  }
}
