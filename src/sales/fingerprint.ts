import { createHash } from "node:crypto";

import type { SaleInput } from "./validation";

/**
 * Canonical fingerprint for sale idempotency.
 *
 * The exact same logical request must hash identically regardless of object key
 * order or JSON whitespace. Material differences (employee, checkout configuration,
 * line qty/price, tender details or client timestamp) change the fingerprint. Reusing
 * a client sale id with a different fingerprint is a conflict and produces no writes.
 */
export function saleRequestFingerprint(input: SaleInput): string {
  const canonical = {
    v: 2,
    clientSaleId: input.clientSaleId,
    clientCreatedAt: input.clientCreatedAt,
    employeeUserId: input.employeeUserId,
    shiftId: input.shiftId,
    checkout: {
      currencyCode: input.currencyCode,
      currencyScale: input.currencyScale,
      taxRate: input.taxRate,
      taxInclusive: input.taxInclusive,
      taxRounding: input.taxRounding,
    },
    lines: input.lines.map((line) => ({
      variantId: line.variantId,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
    })),
    tenders: input.tenders.map((tender) => ({
      tenderType: tender.tenderType,
      amount: tender.amount,
      reference: tender.reference,
      externalResult: tender.externalResult,
    })),
  };
  return createHash("sha256").update(JSON.stringify(canonical), "utf8").digest("hex");
}
