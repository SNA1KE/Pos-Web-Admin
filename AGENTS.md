# Pos-Web-Admin - OpenCode Instructions

## Overview
Next.js (App Router) Web Administration + API/BFF for POS platform. Backend must enforce tenant isolation, authz, and sync contracts.

## Before Changes
1. Read [../docs/README.md](../docs/README.md) and [../docs/architecture/ARCHITECTURE.md](../docs/architecture/ARCHITECTURE.md)
2. Check [../docs/implementation/ROADMAP.md](../docs/implementation/ROADMAP.md) for dependencies
3. Review git status/diff in this repo

## Architecture Requirements
- **ORM:** **Drizzle ORM + pg driver** (replacing Prisma). Don't add Prisma migrations/schema changes.
- **Database:** PostgreSQL with 	enant_id + **database-enforced RLS** on tenant-owned tables
- **Auth:** Custom auth (jose/argon2), token-based device auth, **DB-level permission/token verification**
- **API:** RESTful, align with mobile contract. Sync via /api/sync per [../docs/api/SYNC-CONTRACT.md](../docs/api/SYNC-CONTRACT.md)
- **Sync:** Implement xid8 cursor safely (validate per OPEN-DECISIONS), duplicate UUID = success, halve-and-retry
- **Data:** Soft deletes generally; **append-only ledgers: no deleted_at, no audit triggers**. Customer anonymization (GDPR)
- **Precision:** 3-decimal (0.000). Push tax/rounding settings in sync payload
- **Audit:** Append-only audit logs for critical actions
- **Email:** Resend for transactional emails

## Rules
- Enforce tenant isolation and authz in API routes/server actions/middleware - DB is final boundary
- Keep contract aligned with mobile; coordinate sync changes
- Don't guess unresolved decisions - flag them ([../docs/architecture/OPEN-DECISIONS.md](../docs/architecture/OPEN-DECISIONS.md))
- No migrations/deps/app code changes without approval. No commit/push/deploy unless asked
- Follow existing Next.js patterns in repo; avoid unrelated refactoring
- Update docs if approved architecture changes
