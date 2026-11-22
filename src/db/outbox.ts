import { sql } from "drizzle-orm";

import type { Db } from "./client";

/**
 * Minimal transactional-outbox writer (CAT-01).
 *
 * The approved v1 cursor is a per-tenant serialized counter, not `xid8` and not a
 * sequence (a transaction id does not encode commit order). The position is taken by
 * an upsert that locks the tenant's counter row:
 *
 *   INSERT ... ON CONFLICT (tenant_id) DO UPDATE SET next_position = next_position + 1
 *
 * Because `db` is always the transaction bound by `withSession()`, the counter
 * increment, the business rows and the emitted event commit or roll back together.
 * A rollback releases the increment, so no position is burned and no consumer can
 * observe a gap that never corresponded to a committed change.
 *
 * Tenant identity is read from `pos.current_tenant_id()` in SQL — never passed in by
 * a caller. If the transaction has no proven session context the insert fails on the
 * NOT NULL / RLS checks rather than writing to a guessed tenant.
 */

export const OUTBOX_PAYLOAD_VERSION = 1;

export interface OutboxEventInput {
  /** Stable machine name, e.g. `product.created`. */
  eventType: string;
  /** Entity family, e.g. `product`. */
  aggregateType: string;
  aggregateId: string;
  /** Versioned, self-contained snapshot. */
  payload: Record<string, unknown>;
}

/**
 * Appends one event and returns the committed sync position.
 *
 * Must be called inside the same `withSession()` transaction as the business write.
 */
export async function appendOutboxEvent(db: Db, input: OutboxEventInput): Promise<number> {
  const counter = await db.execute(sql`
    INSERT INTO "sync_counters" ("tenant_id", "next_position", "updated_at")
    VALUES (pos.current_tenant_id(), 1, now())
    ON CONFLICT ("tenant_id") DO UPDATE
      SET "next_position" = "sync_counters"."next_position" + 1,
          "updated_at" = now()
    RETURNING "next_position"
  `);

  const raw = (counter.rows as Array<{ next_position: string | number }>)[0]?.next_position;
  const position = Number(raw);
  if (!Number.isSafeInteger(position) || position < 1) {
    // Should be unreachable; a silent zero/NaN here would poison the cursor.
    throw new Error("Outbox counter returned an invalid sync position");
  }

  // `payload` is stringified by us and cast explicitly, so a nested value can never
  // be interpolated as SQL and a JS number is never used for a monetary amount
  // (callers put money in payload as strings).
  await db.execute(sql`
    INSERT INTO "outbox_events"
      ("tenant_id", "sync_position", "event_type", "aggregate_type", "aggregate_id", "payload")
    VALUES (
      pos.current_tenant_id(),
      ${position},
      ${input.eventType},
      ${input.aggregateType},
      ${input.aggregateId},
      ${JSON.stringify({ v: OUTBOX_PAYLOAD_VERSION, ...input.payload })}::jsonb
    )
  `);

  return position;
}
