-- 0022: offline PIN sign-in (OPEN-DECISIONS #11, approved by the owner 2026-12-21).
-- An online PIN sign-in also issues an "offline pass": a second employee session that lives
-- up to 8 days and is used only when the till has no internet. It is not cancelled when
-- another employee signs in on the same till; a newer pass for the same employee and till,
-- a PIN reset or removing the employee cancels it. Drawers opened without internet are
-- uploaded later and may overlap another open drawer, so they are excluded from the
-- one-open-drawer rules (a lost sale is worse than a flagged overlap).
ALTER TABLE auth.employee_sessions ADD COLUMN offline_pass boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE auth.employee_sessions ADD CONSTRAINT employee_sessions_offline_pass_max_check
  CHECK (NOT offline_pass OR expires_at <= created_at + interval '8 days');--> statement-breakpoint
ALTER TABLE shifts ADD COLUMN opened_offline boolean NOT NULL DEFAULT false;--> statement-breakpoint
DROP INDEX shifts_one_open_per_employee_store;--> statement-breakpoint
DROP INDEX shifts_one_open_per_device;--> statement-breakpoint
CREATE UNIQUE INDEX shifts_one_open_per_employee_store ON shifts USING btree (tenant_id, store_id, employee_user_id)
  WHERE status = 'open' AND NOT opened_offline;--> statement-breakpoint
CREATE UNIQUE INDEX shifts_one_open_per_device ON shifts USING btree (tenant_id, device_id)
  WHERE status = 'open' AND NOT opened_offline;--> statement-breakpoint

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

  -- A device has one active employee session (offline passes excepted, 0022). The previous token remains usable only
  -- for sales whose client timestamp is before this revocation (historical uploads).
  UPDATE auth.employee_sessions
     SET revoked_at = now(), last_seen_at = now()
   WHERE device_id = v_device.id
     AND revoked_at IS NULL
     AND NOT offline_pass;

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

DROP FUNCTION auth.resolve_employee_session(text, timestamptz);--> statement-breakpoint
CREATE FUNCTION auth.resolve_employee_session(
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
  revoked_at timestamptz,
  offline_pass boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT es.id, es.membership_id, es.user_id, es.tenant_id, es.store_id,
         es.device_id, m.role, u.email, u.display_name, es.expires_at, es.revoked_at,
         es.offline_pass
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

CREATE OR REPLACE FUNCTION auth.create_offline_pass(
  p_user_id uuid,
  p_token_hash text,
  p_expires_at timestamptz
)
RETURNS uuid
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
  IF p_expires_at <= now() OR p_expires_at > now() + interval '8 days' THEN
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


  UPDATE auth.employee_sessions
     SET revoked_at = now()
   WHERE device_id = v_device.id
     AND user_id = v_membership.user_id
     AND offline_pass
     AND revoked_at IS NULL;

  INSERT INTO auth.employee_sessions
    (tenant_id, store_id, device_id, membership_id, user_id, token_hash, expires_at, offline_pass)
  VALUES
    (v_device.tenant_id, v_device.store_id, v_device.id, v_membership.id,
     v_membership.user_id, p_token_hash, p_expires_at, true)
  RETURNING id INTO v_session;
  RETURN v_session;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth.resolve_employee_session(text, timestamptz) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.create_offline_pass(uuid, text, timestamptz) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.resolve_employee_session(text, timestamptz) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.create_offline_pass(uuid, text, timestamptz) TO pos_app;
