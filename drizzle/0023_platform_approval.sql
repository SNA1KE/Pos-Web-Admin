-- Platform (master) login and company approval.
--
-- New companies request an account and wait as 'pending' until a platform admin
-- approves them. A 'suspended' or 'rejected' company cannot sign in, and its web
-- sessions and tills stop resolving. Existing companies stay 'active'.
--
-- Platform admins live in the auth schema (no grants to pos_app). They are reachable
-- only through the SECURITY DEFINER functions below, each of which checks a live
-- platform session first. Every status change is written to auth.platform_events.

ALTER TABLE "tenants"
  ADD COLUMN "status" text NOT NULL DEFAULT 'active',
  ADD COLUMN "status_changed_at" timestamp with time zone,
  ADD COLUMN "contact_name" text,
  ADD COLUMN "contact_phone" text,
  ADD COLUMN "signup_note" text,
  ADD CONSTRAINT "tenants_status_check" CHECK ("status" in ('pending', 'active', 'suspended', 'rejected'));--> statement-breakpoint

CREATE TABLE auth.platform_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE TABLE auth.platform_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_user_id uuid NOT NULL REFERENCES auth.platform_users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CONSTRAINT platform_sessions_ttl_check CHECK (expires_at <= created_at + interval '12 hours')
);--> statement-breakpoint

-- Append-only: no function updates or deletes these rows.
CREATE TABLE auth.platform_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_user_id uuid NOT NULL REFERENCES auth.platform_users(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id),
  action text NOT NULL,
  from_status text NOT NULL,
  to_status text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

ALTER TABLE auth.platform_users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE auth.platform_sessions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE auth.platform_events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Company sign-up request: same rows as register_merchant, but 'pending' and no
-- usable session. A short-lived session supplies the RLS context for the store
-- insert and is revoked before returning.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.request_merchant(
  p_email text,
  p_password_hash text,
  p_tenant_name text,
  p_store_name text,
  p_contact_name text,
  p_contact_phone text,
  p_note text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_tenant uuid;
  v_user uuid;
  v_session uuid;
  v_store uuid;
BEGIN
  INSERT INTO public.tenants (name, status, contact_name, contact_phone, signup_note)
    VALUES (p_tenant_name, 'pending', p_contact_name, p_contact_phone, p_note)
    RETURNING id INTO v_tenant;
  INSERT INTO auth.users (email, password_hash) VALUES (p_email, p_password_hash) RETURNING id INTO v_user;
  INSERT INTO auth.memberships (tenant_id, user_id, role) VALUES (v_tenant, v_user, 'owner');
  INSERT INTO auth.sessions (user_id, tenant_id, expires_at)
    VALUES (v_user, v_tenant, now() + interval '1 minute') RETURNING id INTO v_session;

  PERFORM set_config('app.session_id', v_session::text, true);
  INSERT INTO public.stores (tenant_id, name) VALUES (v_tenant, p_store_name) RETURNING id INTO v_store;
  INSERT INTO auth.employee_stores (tenant_id, user_id, store_id, created_by_user_id)
    VALUES (v_tenant, v_user, v_store, v_user);
  PERFORM set_config('app.session_id', '', true);

  UPDATE auth.sessions SET revoked_at = now() WHERE id = v_session;
  RETURN v_tenant;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Only active companies can sign in or keep using a session or a till.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.create_session(
  p_user_id uuid,
  p_tenant_id uuid,
  p_session_expires_at timestamptz,
  p_refresh_hash text,
  p_refresh_expires_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_session uuid;
  v_status text;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.memberships m
     WHERE m.user_id = p_user_id AND m.tenant_id = p_tenant_id AND m.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'MEMBERSHIP_INACTIVE' USING ERRCODE = 'P0001';
  END IF;

  SELECT t.status INTO v_status FROM public.tenants t WHERE t.id = p_tenant_id;
  IF v_status = 'pending' THEN
    RAISE EXCEPTION 'TENANT_PENDING' USING ERRCODE = 'P0001';
  ELSIF v_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'TENANT_SUSPENDED' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO auth.sessions (user_id, tenant_id, expires_at)
    VALUES (p_user_id, p_tenant_id, p_session_expires_at) RETURNING id INTO v_session;
  INSERT INTO auth.refresh_tokens (session_id, token_hash, expires_at)
    VALUES (v_session, p_refresh_hash, p_refresh_expires_at);

  RETURN v_session;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.resolve_session(p_session_id uuid)
RETURNS TABLE (session_id uuid, user_id uuid, tenant_id uuid, role text, expires_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT s.id, s.user_id, s.tenant_id, m.role, s.expires_at
    FROM auth.sessions s
    JOIN auth.memberships m
      ON m.user_id = s.user_id
     AND m.tenant_id = s.tenant_id
    JOIN public.tenants t ON t.id = s.tenant_id
   WHERE s.id = p_session_id
     AND s.revoked_at IS NULL
     AND s.expires_at > now()
     AND m.revoked_at IS NULL
     AND t.status = 'active'
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.resolve_device(p_token_hash text)
RETURNS TABLE (device_id uuid, tenant_id uuid, store_id uuid, name text, expires_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT d.id, d.tenant_id, d.store_id, d.name, d.expires_at
    FROM auth.devices d
    JOIN public.tenants t ON t.id = d.tenant_id
   WHERE p_token_hash ~ '^[0-9a-f]{64}$'
     AND d.token_hash = p_token_hash
     AND d.revoked_at IS NULL
     AND d.expires_at > now()
     AND t.status = 'active'
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Platform admin functions.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION auth.platform_login_record(p_email text)
RETURNS TABLE (platform_user_id uuid, password_hash text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT u.id, u.password_hash FROM auth.platform_users u WHERE u.email = p_email AND u.active
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.platform_create_session(p_user_id uuid, p_expires_at timestamptz)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_session uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.platform_users u WHERE u.id = p_user_id AND u.active) THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO auth.platform_sessions (platform_user_id, expires_at)
    VALUES (p_user_id, p_expires_at) RETURNING id INTO v_session;
  RETURN v_session;
END;
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.platform_resolve_session(p_session_id uuid)
RETURNS TABLE (platform_user_id uuid, email text, expires_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT u.id, u.email, s.expires_at
    FROM auth.platform_sessions s
    JOIN auth.platform_users u ON u.id = s.platform_user_id
   WHERE s.id = p_session_id
     AND s.revoked_at IS NULL
     AND s.expires_at > now()
     AND u.active
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.platform_revoke_session(p_session_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  UPDATE auth.platform_sessions SET revoked_at = now() WHERE id = p_session_id AND revoked_at IS NULL
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION auth.platform_list_tenants(p_session_id uuid)
RETURNS TABLE (
  tenant_id uuid,
  name text,
  status text,
  created_at timestamptz,
  status_changed_at timestamptz,
  owner_email text,
  contact_name text,
  contact_phone text,
  signup_note text,
  device_count integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.platform_resolve_session(p_session_id)) THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  RETURN QUERY
  SELECT t.id, t.name, t.status, t.created_at, t.status_changed_at,
         (SELECT u.email FROM auth.memberships m JOIN auth.users u ON u.id = m.user_id
           WHERE m.tenant_id = t.id AND m.role = 'owner' AND m.revoked_at IS NULL
           ORDER BY m.created_at LIMIT 1),
         t.contact_name, t.contact_phone, t.signup_note,
         (SELECT count(*)::integer FROM auth.devices d WHERE d.tenant_id = t.id AND d.revoked_at IS NULL)
    FROM public.tenants t
   ORDER BY (t.status = 'pending') DESC, t.created_at DESC;
END;
$$;--> statement-breakpoint

-- Allowed moves: pending -> active | rejected, active -> suspended,
-- suspended -> active, rejected -> active.
CREATE OR REPLACE FUNCTION auth.platform_set_tenant_status(
  p_session_id uuid,
  p_tenant_id uuid,
  p_status text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_admin uuid;
  v_from text;
BEGIN
  SELECT r.platform_user_id INTO v_admin FROM auth.platform_resolve_session(p_session_id) r;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'AUTH_REQUIRED' USING ERRCODE = 'P0001';
  END IF;

  SELECT t.status INTO v_from FROM public.tenants t WHERE t.id = p_tenant_id FOR UPDATE;
  IF v_from IS NULL THEN
    RAISE EXCEPTION 'TENANT_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  IF NOT (
       (v_from = 'pending' AND p_status IN ('active', 'rejected'))
    OR (v_from = 'active' AND p_status = 'suspended')
    OR (v_from IN ('suspended', 'rejected') AND p_status = 'active')
  ) THEN
    RAISE EXCEPTION 'INVALID_STATUS_CHANGE' USING ERRCODE = 'P0001';
  END IF;

  UPDATE public.tenants SET status = p_status, status_changed_at = now(), updated_at = now()
   WHERE id = p_tenant_id;
  INSERT INTO auth.platform_events (platform_user_id, tenant_id, action, from_status, to_status)
    VALUES (v_admin, p_tenant_id, 'tenant.status_changed', v_from, p_status);
  RETURN p_status;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth.request_merchant(text, text, text, text, text, text, text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.platform_login_record(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.platform_create_session(uuid, timestamptz) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.platform_resolve_session(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.platform_revoke_session(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.platform_list_tenants(uuid) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth.platform_set_tenant_status(uuid, uuid, text) FROM PUBLIC;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.request_merchant(text, text, text, text, text, text, text) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.platform_login_record(text) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.platform_create_session(uuid, timestamptz) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.platform_resolve_session(uuid) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.platform_revoke_session(uuid) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.platform_list_tenants(uuid) TO pos_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.platform_set_tenant_status(uuid, uuid, text) TO pos_app;
