-- OPS-01: employee PIN sessions, shifts, shift events and append-only audit trail.
--
-- The privilege model mirrors SYNC-01: `pos_app` still has no table privileges on
-- schema `auth`. Every employee/PIN/session operation is a reviewed SECURITY DEFINER
-- function with a pinned search_path. Shift and audit tables live in `public` so the
-- admin can read them under the same proven-tenant RLS policy as sales.
--
-- Cash reconciliation is deliberately exact and limited to provable movements:
--   expected cash = opening float + cash tenders - change.
-- Cash-in/out is not implemented and therefore is never inferred.

-- ---------------------------------------------------------------------------
-- Existing owner memberships get access to all current stores. New owners receive
-- the assignment inside auth.register_merchant(). Managers/cashiers must be assigned
-- explicitly by an owner or manager; this migration does not broaden their access.
-- ---------------------------------------------------------------------------
INSERT INTO auth.employee_stores (tenant_id, user_id, store_id, created_by_user_id)
SELECT m.tenant_id, m.user_id, s.id, m.user_id
  FROM auth.memberships m
  JOIN public.stores s
    ON s.tenant_id = m.tenant_id
   AND s.deleted_at IS NULL
 WHERE m.role = 'owner'
   AND m.revoked_at IS NULL
ON CONFLICT DO NOTHING;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Tenant-owned shift/audit tables: same policy pair as every other tenant table.
-- ---------------------------------------------------------------------------
ALTER TABLE "shifts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "shifts" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_shifts" ON "shifts"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

ALTER TABLE "shift_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "shift_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_shift_events" ON "shift_events"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE "audit_events" FORCE ROW LEVEL SECURITY;--> statement-breakpoint

CREATE POLICY "tenant_isolation_audit_events" ON "audit_events"
  FOR ALL
  USING ("tenant_id" = pos.current_tenant_id())
  WITH CHECK ("tenant_id" = pos.current_tenant_id());--> statement-breakpoint

-- Shift rows need the one-way open -> closed update; append-only transition rows and
-- audit history get SELECT + INSERT only. DELETE/TRUNCATE is never granted.
GRANT SELECT, INSERT, UPDATE ON "shifts" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT ON "shift_events" TO pos_app;--> statement-breakpoint

GRANT SELECT, INSERT ON "audit_events" TO pos_app;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Auth table defence-in-depth. No policies are added: the definer functions are the
-- only route, exactly like auth.devices.
-- ---------------------------------------------------------------------------
ALTER TABLE auth.employee_stores ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE auth.employee_sessions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

REVOKE ALL ON TABLE auth.employee_stores FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON TABLE auth.employee_sessions FROM PUBLIC;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Internal authorization helpers. Each is a definer function, so nested calls from
-- other definer functions resolve the same reviewed context.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.actor_membership()
RETURNS TABLE (user_id uuid, tenant_id uuid, role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT s.user_id, s.tenant_id, m.role
    FROM auth.sessions s
    JOIN auth.memberships m
      ON m.user_id = s.user_id
     AND m.tenant_id = s.tenant_id
   WHERE s.id = pos.current_session_id()
     AND s.revoked_at IS NULL
     AND s.expires_at > now()
     AND m.revoked_at IS NULL
   LIMIT 1
$$;--> statement-breakpoint

-- True when the current web actor may assign an employee to this store. Owners can
-- use every live store in their tenant; managers can only use stores assigned to them.
CREATE OR REPLACE FUNCTION auth.actor_can_use_store(p_store_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor record;
BEGIN
  SELECT * INTO v_actor FROM auth.actor_membership();
  IF v_actor.user_id IS NULL THEN
    RETURN false;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.stores s
     WHERE s.id = p_store_id
       AND s.tenant_id = v_actor.tenant_id
       AND s.deleted_at IS NULL
  ) THEN
    RETURN false;
  END IF;

  IF v_actor.role = 'owner' THEN
    RETURN true;
  END IF;

  IF v_actor.role <> 'manager' THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM auth.employee_stores es
     WHERE es.tenant_id = v_actor.tenant_id
       AND es.user_id = v_actor.user_id
       AND es.store_id = p_store_id
  );
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Employee listing and management. These functions only ever return metadata; the
-- PIN hash is never exposed.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.list_employees()
RETURNS TABLE (
  user_id uuid,
  email text,
  display_name text,
  role text,
  revoked_at timestamptz,
  pin_configured boolean,
  store_ids uuid[]
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor record;
BEGIN
  SELECT * INTO v_actor FROM auth.actor_membership();
  IF v_actor.user_id IS NULL OR v_actor.role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
    SELECT u.id,
           u.email,
           u.display_name,
           m.role,
           m.revoked_at,
           m.pin_hash IS NOT NULL,
           COALESCE(
             array_agg(es.store_id ORDER BY es.store_id)
               FILTER (WHERE es.store_id IS NOT NULL),
             ARRAY[]::uuid[]
           )
      FROM auth.memberships m
      JOIN auth.users u ON u.id = m.user_id
      LEFT JOIN auth.employee_stores es
        ON es.tenant_id = m.tenant_id
       AND es.user_id = m.user_id
     WHERE m.tenant_id = v_actor.tenant_id
       AND u.deleted_at IS NULL
     GROUP BY u.id, u.email, u.display_name, m.role, m.revoked_at, m.pin_hash
     ORDER BY lower(COALESCE(u.display_name, u.email)), u.email;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.create_employee(
  p_email text,
  p_display_name text,
  p_role text,
  p_password_hash text,
  p_pin_hash text,
  p_store_ids uuid[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor record;
  v_user uuid;
  v_membership uuid;
  v_store uuid;
BEGIN
  SELECT * INTO v_actor FROM auth.actor_membership();
  IF v_actor.user_id IS NULL OR v_actor.role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;

  IF p_role NOT IN ('owner', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'INVALID_ROLE' USING ERRCODE = 'P0001';
  END IF;
  IF p_role = 'owner' AND v_actor.role <> 'owner' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;
  IF v_actor.role = 'manager' AND p_role <> 'cashier' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;
  IF p_email IS NULL OR char_length(p_email) < 3 OR char_length(p_email) > 254 THEN
    RAISE EXCEPTION 'INVALID_EMAIL' USING ERRCODE = 'P0001';
  END IF;
  IF p_display_name IS NULL OR char_length(p_display_name) < 1 OR char_length(p_display_name) > 100 THEN
    RAISE EXCEPTION 'INVALID_DISPLAY_NAME' USING ERRCODE = 'P0001';
  END IF;
  IF p_password_hash IS NULL OR char_length(p_password_hash) < 20 THEN
    RAISE EXCEPTION 'INVALID_PASSWORD_HASH' USING ERRCODE = 'P0001';
  END IF;
  IF p_pin_hash IS NULL OR char_length(p_pin_hash) < 20 OR char_length(p_pin_hash) > 500 THEN
    RAISE EXCEPTION 'INVALID_PIN_HASH' USING ERRCODE = 'P0001';
  END IF;
  IF p_store_ids IS NULL OR cardinality(p_store_ids) < 1 THEN
    RAISE EXCEPTION 'STORE_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  FOR v_store IN SELECT DISTINCT value FROM unnest(p_store_ids) AS value LOOP
    IF NOT auth.actor_can_use_store(v_store) THEN
      RAISE EXCEPTION 'STORE_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  INSERT INTO auth.users (email, display_name, password_hash)
  VALUES (p_email, p_display_name, p_password_hash)
  RETURNING id INTO v_user;

  INSERT INTO auth.memberships (tenant_id, user_id, role, pin_hash, pin_updated_at)
  VALUES (v_actor.tenant_id, v_user, p_role, p_pin_hash, now())
  RETURNING id INTO v_membership;

  INSERT INTO auth.employee_stores (tenant_id, user_id, store_id, created_by_user_id)
  SELECT v_actor.tenant_id, v_user, value, v_actor.user_id
    FROM (SELECT DISTINCT value FROM unnest(p_store_ids) AS value) stores;

  RETURN v_user;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.update_employee(
  p_user_id uuid,
  p_display_name text,
  p_role text,
  p_store_ids uuid[]
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor record;
  v_target record;
  v_store uuid;
BEGIN
  SELECT * INTO v_actor FROM auth.actor_membership();
  IF v_actor.user_id IS NULL OR v_actor.role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;

  SELECT m.user_id, m.role, m.revoked_at
    INTO v_target
    FROM auth.memberships m
   WHERE m.tenant_id = v_actor.tenant_id
     AND m.user_id = p_user_id
   FOR UPDATE;
  IF NOT FOUND OR v_target.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'EMPLOYEE_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  IF p_role NOT IN ('owner', 'manager', 'cashier') THEN
    RAISE EXCEPTION 'INVALID_ROLE' USING ERRCODE = 'P0001';
  END IF;
  IF v_actor.user_id = p_user_id AND p_role <> v_target.role THEN
    RAISE EXCEPTION 'SELF_PRIVILEGE' USING ERRCODE = 'P0001';
  END IF;
  IF v_actor.role = 'manager' AND v_target.role <> 'cashier' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;
  IF v_actor.role = 'manager' AND p_role <> 'cashier' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;
  IF p_display_name IS NULL OR char_length(p_display_name) < 1 OR char_length(p_display_name) > 100 THEN
    RAISE EXCEPTION 'INVALID_DISPLAY_NAME' USING ERRCODE = 'P0001';
  END IF;
  IF p_store_ids IS NULL OR cardinality(p_store_ids) < 1 THEN
    RAISE EXCEPTION 'STORE_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  FOR v_store IN SELECT DISTINCT value FROM unnest(p_store_ids) AS value LOOP
    IF NOT auth.actor_can_use_store(v_store) THEN
      RAISE EXCEPTION 'STORE_NOT_FOUND' USING ERRCODE = 'P0001';
    END IF;
  END LOOP;

  UPDATE auth.users SET display_name = p_display_name, updated_at = now()
   WHERE id = p_user_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'EMPLOYEE_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  UPDATE auth.memberships SET role = p_role
   WHERE tenant_id = v_actor.tenant_id AND user_id = p_user_id;

  DELETE FROM auth.employee_stores
   WHERE tenant_id = v_actor.tenant_id AND user_id = p_user_id;

  INSERT INTO auth.employee_stores (tenant_id, user_id, store_id, created_by_user_id)
  SELECT v_actor.tenant_id, p_user_id, value, v_actor.user_id
    FROM (SELECT DISTINCT value FROM unnest(p_store_ids) AS value) stores;

  RETURN true;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.deactivate_employee(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor record;
  v_target record;
BEGIN
  SELECT * INTO v_actor FROM auth.actor_membership();
  IF v_actor.user_id IS NULL OR v_actor.role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;
  IF v_actor.user_id = p_user_id THEN
    RAISE EXCEPTION 'SELF_PRIVILEGE' USING ERRCODE = 'P0001';
  END IF;

  SELECT m.user_id, m.role, m.revoked_at
    INTO v_target
    FROM auth.memberships m
   WHERE m.tenant_id = v_actor.tenant_id
     AND m.user_id = p_user_id
   FOR UPDATE;
  IF NOT FOUND OR v_target.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'EMPLOYEE_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;
  IF v_actor.role = 'manager' AND v_target.role <> 'cashier' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.shifts s
     WHERE s.tenant_id = v_actor.tenant_id
       AND s.employee_user_id = p_user_id
       AND s.status = 'open'
  ) THEN
    RAISE EXCEPTION 'OPEN_SHIFT' USING ERRCODE = 'P0001';
  END IF;

  UPDATE auth.memberships SET revoked_at = now()
   WHERE tenant_id = v_actor.tenant_id AND user_id = p_user_id AND revoked_at IS NULL;

  UPDATE auth.employee_sessions SET revoked_at = now()
   WHERE tenant_id = v_actor.tenant_id AND user_id = p_user_id AND revoked_at IS NULL;

  UPDATE auth.sessions SET revoked_at = now()
   WHERE tenant_id = v_actor.tenant_id AND user_id = p_user_id AND revoked_at IS NULL;

  UPDATE auth.refresh_tokens t SET revoked_at = now()
    FROM auth.sessions s
   WHERE t.session_id = s.id
     AND s.tenant_id = v_actor.tenant_id
     AND s.user_id = p_user_id
     AND t.revoked_at IS NULL;

  RETURN true;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.reset_employee_pin(p_user_id uuid, p_pin_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor record;
  v_target record;
BEGIN
  SELECT * INTO v_actor FROM auth.actor_membership();
  IF v_actor.user_id IS NULL OR v_actor.role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;
  IF p_pin_hash IS NULL OR char_length(p_pin_hash) < 20 OR char_length(p_pin_hash) > 500 THEN
    RAISE EXCEPTION 'INVALID_PIN_HASH' USING ERRCODE = 'P0001';
  END IF;

  SELECT m.user_id, m.role, m.revoked_at
    INTO v_target
    FROM auth.memberships m
   WHERE m.tenant_id = v_actor.tenant_id
     AND m.user_id = p_user_id
   FOR UPDATE;
  IF NOT FOUND OR v_target.revoked_at IS NOT NULL THEN
    RAISE EXCEPTION 'EMPLOYEE_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;
  IF v_actor.role = 'manager' AND v_target.role <> 'cashier' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;

  UPDATE auth.memberships
     SET pin_hash = p_pin_hash,
         pin_updated_at = now(),
         pin_failed_attempts = 0,
         pin_locked_until = null
   WHERE tenant_id = v_actor.tenant_id AND user_id = p_user_id;

  UPDATE auth.employee_sessions SET revoked_at = now()
   WHERE tenant_id = v_actor.tenant_id AND user_id = p_user_id AND revoked_at IS NULL;

  RETURN true;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Terminal employee login (online PIN; offline PIN is intentionally not implemented
-- here). The attempt counter is incremented atomically under a row lock. Node still
-- performs the Argon2id comparison and never sends a plaintext PIN to PostgreSQL.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.claim_pin_attempt(
  p_user_id uuid,
  p_max_attempts integer,
  p_lock_seconds integer
)
RETURNS TABLE (
  status text,
  membership_id uuid,
  user_id uuid,
  tenant_id uuid,
  store_id uuid,
  role text,
  email text,
  display_name text,
  pin_hash text,
  locked_until timestamptz,
  attempts_remaining integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_device record;
  v_membership record;
  v_attempts integer;
  v_locked_until timestamptz;
  v_status text;
BEGIN
  IF p_max_attempts < 1 OR p_max_attempts > 20
     OR p_lock_seconds < 1 OR p_lock_seconds > 86400 THEN
    RAISE EXCEPTION 'INVALID_RATE_LIMIT' USING ERRCODE = 'P0001';
  END IF;

  SELECT d.id, d.tenant_id, d.store_id INTO v_device
    FROM auth.devices d
   WHERE d.id = pos.current_device_id()
     AND d.revoked_at IS NULL
     AND d.expires_at > now();
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
                        NULL::text, NULL::text, NULL::text, NULL::text, NULL::timestamptz, 0;
    RETURN;
  END IF;

  SELECT m.id, m.user_id, m.role, m.pin_hash, m.pin_failed_attempts, m.pin_locked_until,
         u.email, u.display_name
    INTO v_membership
    FROM auth.memberships m
    JOIN auth.users u ON u.id = m.user_id
   WHERE m.tenant_id = v_device.tenant_id
     AND m.user_id = p_user_id
     AND m.revoked_at IS NULL
     AND u.deleted_at IS NULL
     AND EXISTS (
       SELECT 1 FROM auth.employee_stores es
        WHERE es.tenant_id = m.tenant_id
          AND es.user_id = m.user_id
          AND es.store_id = v_device.store_id
     )
   FOR UPDATE OF m;

  IF NOT FOUND OR v_membership.pin_hash IS NULL THEN
    RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::uuid,
                        NULL::text, NULL::text, NULL::text, NULL::text, NULL::timestamptz, 0;
    RETURN;
  END IF;

  v_locked_until := v_membership.pin_locked_until;
  IF v_locked_until IS NOT NULL AND v_locked_until > now() THEN
    RETURN QUERY SELECT 'LOCKED'::text, v_membership.id, v_membership.user_id,
                        v_device.tenant_id, v_device.store_id, v_membership.role,
                        v_membership.email, v_membership.display_name,
                        NULL::text, v_locked_until, 0;
    RETURN;
  END IF;

  IF v_locked_until IS NOT NULL AND v_locked_until <= now() THEN
    v_attempts := 0;
  ELSE
    v_attempts := v_membership.pin_failed_attempts;
  END IF;

  v_attempts := v_attempts + 1;
  IF v_attempts >= p_max_attempts THEN
    v_attempts := p_max_attempts;
    v_locked_until := now() + make_interval(secs => p_lock_seconds);
    v_status := 'VERIFY';
  ELSE
    v_locked_until := NULL;
    v_status := 'VERIFY';
  END IF;

  UPDATE auth.memberships
     SET pin_failed_attempts = v_attempts,
         pin_locked_until = v_locked_until
   WHERE id = v_membership.id;

  RETURN QUERY SELECT v_status, v_membership.id, v_membership.user_id,
                      v_device.tenant_id, v_device.store_id, v_membership.role,
                      v_membership.email, v_membership.display_name,
                      v_membership.pin_hash, v_locked_until,
                      GREATEST(p_max_attempts - v_attempts, 0);
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.create_employee_session(
  p_user_id uuid,
  p_token_hash text,
  p_expires_at timestamptz
)
RETURNS TABLE (
  employee_session_id uuid,
  membership_id uuid,
  user_id uuid,
  tenant_id uuid,
  store_id uuid,
  role text,
  email text,
  display_name text,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_device record;
  v_membership record;
  v_session uuid;
BEGIN
  IF p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'INVALID_SESSION_TOKEN' USING ERRCODE = 'P0001';
  END IF;
  IF p_expires_at <= now() OR p_expires_at > now() + interval '1 day' THEN
    RAISE EXCEPTION 'INVALID_SESSION_EXPIRY' USING ERRCODE = 'P0001';
  END IF;

  SELECT d.id, d.tenant_id, d.store_id INTO v_device
    FROM auth.devices d
   WHERE d.id = pos.current_device_id()
     AND d.revoked_at IS NULL
     AND d.expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_DEVICE' USING ERRCODE = 'P0001';
  END IF;

  SELECT m.id, m.user_id, m.role, u.email, u.display_name
    INTO v_membership
    FROM auth.memberships m
    JOIN auth.users u ON u.id = m.user_id
   WHERE m.tenant_id = v_device.tenant_id
     AND m.user_id = p_user_id
     AND m.revoked_at IS NULL
     AND u.deleted_at IS NULL
     AND EXISTS (
       SELECT 1 FROM auth.employee_stores es
        WHERE es.tenant_id = m.tenant_id
          AND es.user_id = m.user_id
          AND es.store_id = v_device.store_id
     );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_MEMBERSHIP' USING ERRCODE = 'P0001';
  END IF;

  -- A device has one active employee session. The previous token remains usable only
  -- for sales whose client timestamp is before this revocation (historical uploads).
  UPDATE auth.employee_sessions
     SET revoked_at = now(), last_seen_at = now()
   WHERE device_id = v_device.id
     AND revoked_at IS NULL;

  UPDATE auth.memberships
     SET pin_failed_attempts = 0, pin_locked_until = null
   WHERE id = v_membership.id;

  INSERT INTO auth.employee_sessions
    (tenant_id, store_id, device_id, membership_id, user_id, token_hash, expires_at, last_seen_at)
  VALUES
    (v_device.tenant_id, v_device.store_id, v_device.id, v_membership.id,
     v_membership.user_id, p_token_hash, p_expires_at, now())
  RETURNING id INTO v_session;

  RETURN QUERY SELECT v_session, v_membership.id, v_membership.user_id,
                      v_device.tenant_id, v_device.store_id, v_membership.role,
                      v_membership.email, v_membership.display_name, p_expires_at;
END;
$$;--> statement-breakpoint

-- Resolves a token at a supplied instant. For live operations the caller passes now();
-- for a queued sale it passes clientCreatedAt, which preserves a sale created before
-- the session was revoked while still rejecting a token replayed later.
CREATE OR REPLACE FUNCTION auth.resolve_employee_session(
  p_token_hash text,
  p_at timestamptz
)
RETURNS TABLE (
  employee_session_id uuid,
  membership_id uuid,
  user_id uuid,
  tenant_id uuid,
  store_id uuid,
  device_id uuid,
  role text,
  email text,
  display_name text,
  expires_at timestamptz,
  revoked_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT es.id, es.membership_id, es.user_id, es.tenant_id, es.store_id,
         es.device_id, m.role, u.email, u.display_name, es.expires_at, es.revoked_at
    FROM auth.employee_sessions es
    JOIN auth.memberships m
      ON m.id = es.membership_id
     AND m.tenant_id = es.tenant_id
     AND m.user_id = es.user_id
    JOIN auth.users u ON u.id = es.user_id
   WHERE p_token_hash ~ '^[0-9a-f]{64}$'
     AND es.token_hash = p_token_hash
     AND es.device_id = pos.current_device_id()
     AND es.tenant_id = pos.current_tenant_id()
     AND es.store_id = pos.current_device_store_id()
     AND p_at >= es.created_at
     AND p_at <= es.expires_at
     AND (es.revoked_at IS NULL OR p_at <= es.revoked_at)
     AND (m.revoked_at IS NULL OR p_at <= m.revoked_at)
     AND u.deleted_at IS NULL
     AND EXISTS (
       SELECT 1 FROM auth.employee_stores s
        WHERE s.tenant_id = es.tenant_id
          AND s.user_id = es.user_id
          AND s.store_id = es.store_id
     )
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.touch_employee_session(p_token_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE auth.employee_sessions
     SET last_seen_at = now()
   WHERE token_hash = p_token_hash
     AND device_id = pos.current_device_id()
     AND revoked_at IS NULL
     AND expires_at > now();
  RETURN FOUND;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.revoke_employee_session(p_token_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE auth.employee_sessions
     SET revoked_at = now(), last_seen_at = now()
   WHERE token_hash = p_token_hash
     AND device_id = pos.current_device_id()
     AND revoked_at IS NULL;
  RETURN FOUND;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Replace the SALE-01 employee listing with display names and store-scoped filtering
-- for devices. Web sessions still see every active member in their tenant.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS auth.list_tenant_members();--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.list_tenant_members()
RETURNS TABLE (user_id uuid, email text, display_name text, role text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT m.user_id, u.email, u.display_name, m.role
    FROM auth.memberships m
    JOIN auth.users u ON u.id = m.user_id
   WHERE m.tenant_id = pos.current_tenant_id()
     AND m.revoked_at IS NULL
     AND u.deleted_at IS NULL
     AND (
       pos.current_device_id() IS NULL
       OR EXISTS (
         SELECT 1 FROM auth.employee_stores es
          WHERE es.tenant_id = m.tenant_id
            AND es.user_id = m.user_id
            AND es.store_id = pos.current_device_store_id()
       )
     )
   ORDER BY lower(COALESCE(u.display_name, u.email)), u.email
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.list_assignable_stores()
RETURNS TABLE (store_id uuid, name text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor record;
BEGIN
  SELECT * INTO v_actor FROM auth.actor_membership();
  IF v_actor.user_id IS NULL OR v_actor.role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;

  IF v_actor.role = 'owner' THEN
    RETURN QUERY
      SELECT s.id, s.name
        FROM public.stores s
       WHERE s.tenant_id = v_actor.tenant_id
         AND s.deleted_at IS NULL
       ORDER BY s.name, s.id;
  ELSE
    RETURN QUERY
      SELECT s.id, s.name
        FROM public.stores s
        JOIN auth.employee_stores es
          ON es.store_id = s.id
         AND es.tenant_id = s.tenant_id
       WHERE s.tenant_id = v_actor.tenant_id
         AND es.user_id = v_actor.user_id
         AND s.deleted_at IS NULL
       ORDER BY s.name, s.id;
  END IF;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Registration also assigns the first owner to the first store. Signature is kept
-- unchanged so auth-store.ts and existing callers are unaffected.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.register_merchant(
  p_email text,
  p_password_hash text,
  p_tenant_name text,
  p_store_name text,
  p_session_expires_at timestamptz,
  p_refresh_hash text,
  p_refresh_expires_at timestamptz
)
RETURNS TABLE (tenant_id uuid, store_id uuid, user_id uuid, membership_id uuid, session_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_tenant uuid;
  v_user uuid;
  v_membership uuid;
  v_session uuid;
  v_store uuid;
BEGIN
  INSERT INTO public.tenants (name) VALUES (p_tenant_name) RETURNING id INTO v_tenant;
  INSERT INTO auth.users (email, password_hash) VALUES (p_email, p_password_hash) RETURNING id INTO v_user;
  INSERT INTO auth.memberships (tenant_id, user_id, role)
    VALUES (v_tenant, v_user, 'owner') RETURNING id INTO v_membership;
  INSERT INTO auth.sessions (user_id, tenant_id, expires_at)
    VALUES (v_user, v_tenant, p_session_expires_at) RETURNING id INTO v_session;
  INSERT INTO auth.refresh_tokens (session_id, token_hash, expires_at)
    VALUES (v_session, p_refresh_hash, p_refresh_expires_at);

  PERFORM set_config('app.session_id', v_session::text, true);
  INSERT INTO public.stores (tenant_id, name) VALUES (v_tenant, p_store_name) RETURNING id INTO v_store;

  INSERT INTO auth.employee_stores (tenant_id, user_id, store_id, created_by_user_id)
  VALUES (v_tenant, v_user, v_store, v_user);

  RETURN QUERY SELECT v_tenant, v_store, v_user, v_membership, v_session;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Privilege boundary for every new function.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION auth.actor_membership() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.actor_can_use_store(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.list_employees() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.create_employee(text, text, text, text, text, uuid[]) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.update_employee(uuid, text, text, uuid[]) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.deactivate_employee(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.reset_employee_pin(uuid, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.claim_pin_attempt(uuid, integer, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.create_employee_session(uuid, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.resolve_employee_session(text, timestamptz) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.touch_employee_session(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.revoke_employee_session(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.list_tenant_members() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.list_assignable_stores() FROM PUBLIC;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.actor_can_use_store(uuid) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.list_assignable_stores() TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.list_employees() TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.create_employee(text, text, text, text, text, uuid[]) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.update_employee(uuid, text, text, uuid[]) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.deactivate_employee(uuid) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.reset_employee_pin(uuid, text) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.claim_pin_attempt(uuid, integer, integer) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.create_employee_session(uuid, text, timestamptz) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.resolve_employee_session(text, timestamptz) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.touch_employee_session(text) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.revoke_employee_session(text) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.list_tenant_members() TO pos_app;
