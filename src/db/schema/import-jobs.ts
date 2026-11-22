import { sql } from "drizzle-orm";
import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

import { stores } from "./stores";
import { tenants } from "./tenants";
import { users } from "./auth";

export const importJobs = pgTable(
  "import_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    storeId: uuid("store_id").references(() => stores.id),
    userId: uuid("user_id").references(() => users.id),
    type: text("type").notNull(), // 'products', 'opening_stock'
    status: text("status").notNull().default("pending"), // 'pending', 'processing', 'completed', 'failed'
    filename: text("filename"),
    mode: text("mode").default("create_only"), // 'create_only', 'update_existing'
    totalRows: integer("total_rows").default(0),
    validRows: integer("valid_rows").default(0),
    createdRows: integer("created_rows").default(0),
    updatedRows: integer("updated_rows").default(0),
    failedRows: integer("failed_rows").default(0),
    errors: jsonb("errors").$type<Array<{ row: number; field?: string; message: string }>>(),
    summary: jsonb("summary"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
);