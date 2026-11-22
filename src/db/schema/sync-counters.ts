import { bigint, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

import { tenants } from "./tenants";

/**
 * Per-tenant monotonic sync counter — the approved v1 cursor mechanism.
 *
 * A writer obtains the next position with
 * `INSERT ... ON CONFLICT (tenant_id) DO UPDATE SET next_position = next_position + 1
 *  RETURNING next_position`, inside the same transaction that writes the business
 * rows and the outbox event. The UPDATE takes the row lock, so writers for one
 * tenant serialize deterministically and positions are contiguous. A rollback
 * rolls the increment back, so no position is consumed and no event is leaked.
 *
 * `xid8` is not used anywhere: a transaction id does not encode commit order.
 */
export const syncCounters = pgTable("sync_counters", {
  tenantId: uuid("tenant_id")
    .primaryKey()
    .references(() => tenants.id),
  nextPosition: bigint("next_position", { mode: "number" }).notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
