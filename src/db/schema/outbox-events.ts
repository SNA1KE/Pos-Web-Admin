import { sql } from "drizzle-orm";
import { bigint, check, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { tenants } from "./tenants";

/**
 * Append-only transactional outbox.
 *
 * Written in the same transaction as the business change and the counter
 * increment. The runtime role is granted SELECT and INSERT only: no UPDATE and no
 * DELETE, so an event cannot be silently rewritten or removed. `payload` is a
 * self-contained, versioned snapshot (`v: 1`) because the consumer may read it
 * long after later edits.
 *
 * `UNIQUE (tenant_id, sync_position)` includes `tenant_id` (guard G9) and makes a
 * duplicate position impossible.
 */
export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    syncPosition: bigint("sync_position", { mode: "number" }).notNull(),
    eventType: text("event_type").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: uuid("aggregate_id").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("outbox_events_tenant_position_unique").on(table.tenantId, table.syncPosition),
    index("outbox_events_tenant_created_idx").on(table.tenantId, table.createdAt),
    check("outbox_events_event_type_length_check", sql`char_length(${table.eventType}) between 1 and 100`),
    check(
      "outbox_events_aggregate_type_length_check",
      sql`char_length(${table.aggregateType}) between 1 and 100`,
    ),
    check("outbox_events_position_positive_check", sql`${table.syncPosition} > 0`),
  ],
);
