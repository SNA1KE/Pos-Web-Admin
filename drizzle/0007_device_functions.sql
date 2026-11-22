-- SYNC-01: device authentication and the device branch of the tenant context.
--
-- Design (mirrors the approved Tier 2 session model in 0003):
--   * A device is a tenant+store-bound credential. Only the SHA-256 hash of its
--     opaque bearer token is stored.
--   * Enrollment and revocation are performed by an authenticated merchant session
--     whose role is re-checked in SQL. The store is validated against the caller's
--     tenant; the client-supplied store id is never trusted as authority.
--   * Tenant context for a sync transaction is proven from database state: the
--     transaction-local `app.device_token_hash` setting is resolved against an
--     active, non-revoked, non-expired `auth.devices` row joined to a live store.
--     A forged/stale token therefore resolves to NULL and RLS returns no rows.
--   * Catalog RLS policies are unchanged. They continue to call
--     pos.current_tenant_id(), which now recognizes either a session or a device.
--
-- `pos_app` still has zero table privileges on schema `auth`; every entry point is a
-- SECURITY DEFINER function with `search_path` pinned to pg_catalog and EXECUTE
-- revoked from PUBLIC.

-- ---------------------------------------------------------------------------
-- Tenant / device context
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION pos.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT resolved.tenant_id
    FROM (
      SELECT s.tenant_id, 0 AS source_rank
        FROM auth.sessions s
        JOIN auth.memberships m
          ON m.user_id = s.user_id
         AND m.tenant_id = s.tenant_id
       WHERE s.id = pos.try_uuid(current_setting('app.session_id', true))
         AND s.revoked_at IS NULL
         AND s.expires_at > now()
         AND m.revoked_at IS NULL
      UNION ALL
      SELECT d.tenant_id, 1 AS source_rank
        FROM auth.devices d
       WHERE d.token_hash = current_setting('app.device_token_hash', true)
         AND d.revoked_at IS NULL
         AND d.expires_at > now()
    ) resolved
   ORDER BY resolved.source_rank
   LIMIT 1
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION pos.current_device_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT d.id
    FROM auth.devices d
   WHERE d.token_hash = current_setting('app.device_token_hash', true)
     AND d.revoked_at IS NULL
     AND d.expires_at > now()
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION pos.current_device_store_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT d.store_id
    FROM auth.devices d
   WHERE d.token_hash = current_setting('app.device_token_hash', true)
     AND d.revoked_at IS NULL
     AND d.expires_at > now()
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Device resolution (used by withDevice())
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION auth.resolve_device(p_token_hash text)
RETURNS TABLE (device_id uuid, tenant_id uuid, store_id uuid, name text, expires_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT d.id, d.tenant_id, d.store_id, d.name, d.expires_at
    FROM auth.devices d
   WHERE p_token_hash ~ '^[0-9a-f]{64}$'
     AND d.token_hash = p_token_hash
     AND d.revoked_at IS NULL
     AND d.expires_at > now()
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Enrollment / listing / revocation (merchant session required)
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION auth.create_device(
  p_name text,
  p_store_id uuid,
  p_token_hash text,
  p_expires_at timestamptz
)
RETURNS TABLE (device_id uuid, tenant_id uuid, store_id uuid, expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_session uuid;
  v_tenant uuid;
  v_role text;
  v_device uuid;
BEGIN
  v_session := pos.current_session_id();
  v_tenant := pos.current_tenant_id();

  IF v_session IS NULL OR v_tenant IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  SELECT m.role INTO v_role
    FROM auth.memberships m
    JOIN auth.sessions s
      ON s.user_id = m.user_id
     AND s.tenant_id = m.tenant_id
   WHERE s.id = v_session
     AND m.tenant_id = v_tenant
     AND m.revoked_at IS NULL;

  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;

  IF p_expires_at <= now() THEN
    RAISE EXCEPTION 'INVALID_EXPIRY' USING ERRCODE = 'P0001';
  END IF;

  -- The store must belong to the caller's tenant. A store id from another tenant
  -- is indistinguishable from a nonexistent one.
  IF NOT EXISTS (
    SELECT 1 FROM public.stores st
     WHERE st.id = p_store_id
       AND st.tenant_id = v_tenant
       AND st.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'STORE_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO auth.devices (tenant_id, store_id, name, token_hash, expires_at)
  VALUES (v_tenant, p_store_id, p_name, p_token_hash, p_expires_at)
  RETURNING id INTO v_device;

  RETURN QUERY SELECT v_device, v_tenant, p_store_id, p_expires_at;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.list_devices()
RETURNS TABLE (
  device_id uuid,
  name text,
  store_id uuid,
  created_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_session uuid;
  v_tenant uuid;
  v_role text;
BEGIN
  v_session := pos.current_session_id();
  v_tenant := pos.current_tenant_id();

  IF v_session IS NULL OR v_tenant IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  SELECT m.role INTO v_role
    FROM auth.memberships m
    JOIN auth.sessions s
      ON s.user_id = m.user_id
     AND s.tenant_id = m.tenant_id
   WHERE s.id = v_session
     AND m.tenant_id = v_tenant
     AND m.revoked_at IS NULL;

  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
    SELECT d.id, d.name, d.store_id, d.created_at, d.expires_at, d.revoked_at, d.last_seen_at
      FROM auth.devices d
     WHERE d.tenant_id = v_tenant
     ORDER BY d.created_at DESC;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.revoke_device(p_device_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_session uuid;
  v_tenant uuid;
  v_role text;
  v_exists boolean;
BEGIN
  v_session := pos.current_session_id();
  v_tenant := pos.current_tenant_id();

  IF v_session IS NULL OR v_tenant IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  SELECT m.role INTO v_role
    FROM auth.memberships m
    JOIN auth.sessions s
      ON s.user_id = m.user_id
     AND s.tenant_id = m.tenant_id
   WHERE s.id = v_session
     AND m.tenant_id = v_tenant
     AND m.revoked_at IS NULL;

  IF v_role IS NULL OR v_role NOT IN ('owner', 'manager') THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = 'P0001';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM auth.devices d
     WHERE d.id = p_device_id AND d.tenant_id = v_tenant
  ) INTO v_exists;

  IF NOT v_exists THEN
    RETURN false;
  END IF;

  UPDATE auth.devices SET revoked_at = now()
   WHERE id = p_device_id AND tenant_id = v_tenant AND revoked_at IS NULL;

  RETURN true;
END;
$$;--> statement-breakpoint

-- Updates activity for the device that owns the current context. Deliberately has
-- no parameters: a caller cannot mark another device as seen.
CREATE OR REPLACE FUNCTION auth.touch_current_device()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  UPDATE auth.devices SET last_seen_at = now()
   WHERE token_hash = current_setting('app.device_token_hash', true)
     AND revoked_at IS NULL
     AND expires_at > now();

  RETURN FOUND;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Privilege boundary
-- ---------------------------------------------------------------------------

REVOKE ALL ON TABLE auth.devices FROM PUBLIC;--> statement-breakpoint

ALTER TABLE auth.devices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

REVOKE ALL ON FUNCTION pos.current_tenant_id() FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON FUNCTION pos.current_device_id() FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON FUNCTION pos.current_device_store_id() FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth.resolve_device(text) FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth.create_device(text, uuid, text, timestamptz) FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth.list_devices() FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth.revoke_device(uuid) FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth.touch_current_device() FROM PUBLIC;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION pos.current_tenant_id() TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION pos.current_device_id() TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION pos.current_device_store_id() TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.resolve_device(text) TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.create_device(text, uuid, text, timestamptz) TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.list_devices() TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.revoke_device(uuid) TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.touch_current_device() TO pos_app;
