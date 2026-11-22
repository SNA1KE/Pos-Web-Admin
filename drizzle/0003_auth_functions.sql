-- Tier 2 tenant context + authentication functions.
--
-- Replaces the Tier 1 body of pos.current_tenant_id() (which trusted a client-
-- settable `app.tenant_id`) with one that resolves the tenant from database state:
-- an active session joined to an active membership. Policies and grants in
-- drizzle/0001_rls.sql are UNCHANGED - only the indirection body changes.
--
-- Access model:
--   * `auth` schema is unreadable/unwritable by pos_app (USAGE only, so functions
--     can be called; zero table privileges).
--   * every entry point is SECURITY DEFINER owned by the migration role, with
--     search_path pinned to pg_catalog and EXECUTE revoked from PUBLIC.
--   * auth tables additionally have RLS enabled with NO policies, so even an
--     accidental future table grant yields zero rows for a non-owner.
--
-- All objects are schema-qualified; the pinned search_path cannot be hijacked.

-- ---------------------------------------------------------------------------
-- Tenant context: session-resolved
-- ---------------------------------------------------------------------------

-- Safe text->uuid conversion. A malformed or empty setting must resolve to "no
-- context", never raise 22P02: an invalid cast inside a policy would turn a data
-- query into a server error instead of a fail-closed empty result.
CREATE OR REPLACE FUNCTION pos.try_uuid(p_value text)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_value ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    THEN p_value::uuid
    ELSE NULL
  END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION pos.current_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT s.tenant_id
    FROM auth.sessions s
    JOIN auth.memberships m
      ON m.user_id = s.user_id
     AND m.tenant_id = s.tenant_id
   WHERE s.id = pos.try_uuid(current_setting('app.session_id', true))
     AND s.revoked_at IS NULL
     AND s.expires_at > now()
     AND m.revoked_at IS NULL
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION pos.current_session_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT s.id
    FROM auth.sessions s
    JOIN auth.memberships m
      ON m.user_id = s.user_id
     AND m.tenant_id = s.tenant_id
   WHERE s.id = pos.try_uuid(current_setting('app.session_id', true))
     AND s.revoked_at IS NULL
     AND s.expires_at > now()
     AND m.revoked_at IS NULL
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Registration (atomic tenant + store + user + owner membership + session)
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

  -- `stores` is FORCE RLS, so the newly created store needs a resolvable session.
  -- The session row was inserted above in this same transaction, therefore the
  -- definer's own SELECT sees it. Granting no context here would make registration
  -- require a bypass, which is exactly what Tier 2 exists to avoid.
  PERFORM set_config('app.session_id', v_session::text, true);
  INSERT INTO public.stores (tenant_id, name) VALUES (v_tenant, p_store_name) RETURNING id INTO v_store;

  RETURN QUERY SELECT v_tenant, v_store, v_user, v_membership, v_session;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Login support
-- ---------------------------------------------------------------------------

-- Returns the credential record for an email. The application verifies the hash in
-- Node (Argon2id); the database never sees a plaintext password.
CREATE OR REPLACE FUNCTION auth.get_login_record(p_email text)
RETURNS TABLE (user_id uuid, membership_id uuid, tenant_id uuid, role text, password_hash text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT u.id, m.id, m.tenant_id, m.role, u.password_hash
    FROM auth.users u
    JOIN auth.memberships m ON m.user_id = u.id
   WHERE u.email = p_email
     AND u.deleted_at IS NULL
     AND m.revoked_at IS NULL
   LIMIT 1
$$;--> statement-breakpoint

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
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.memberships m
     WHERE m.user_id = p_user_id AND m.tenant_id = p_tenant_id AND m.revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'MEMBERSHIP_INACTIVE' USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO auth.sessions (user_id, tenant_id, expires_at)
    VALUES (p_user_id, p_tenant_id, p_session_expires_at) RETURNING id INTO v_session;
  INSERT INTO auth.refresh_tokens (session_id, token_hash, expires_at)
    VALUES (v_session, p_refresh_hash, p_refresh_expires_at);

  RETURN v_session;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Principal resolution (used by GET /api/auth/me and by the context helper)
-- ---------------------------------------------------------------------------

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
   WHERE s.id = p_session_id
     AND s.revoked_at IS NULL
     AND s.expires_at > now()
     AND m.revoked_at IS NULL
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Refresh rotation with a bounded lost-response grace window
-- ---------------------------------------------------------------------------
-- status values:
--   ROTATED  first use of a current token
--   GRACE    one bounded re-issue of an already-rotated token (lost response)
--   REUSE    replay outside policy -> the whole session is revoked
--   INVALID  unknown token, revoked session, inactive membership, expired token
CREATE OR REPLACE FUNCTION auth.rotate_refresh(
  p_old_hash text,
  p_new_hash text,
  p_new_refresh_expires_at timestamptz,
  p_grace_seconds integer
)
RETURNS TABLE (status text, session_id uuid, user_id uuid, tenant_id uuid, role text, session_expires_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
#variable_conflict use_column
DECLARE
  v_token auth.refresh_tokens%ROWTYPE;
  v_session auth.sessions%ROWTYPE;
  v_role text;
BEGIN
  SELECT * INTO v_token FROM auth.refresh_tokens t WHERE t.token_hash = p_old_hash FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT * INTO v_session FROM auth.sessions s WHERE s.id = v_token.session_id FOR UPDATE;

  SELECT m.role INTO v_role
    FROM auth.memberships m
   WHERE m.user_id = v_session.user_id
     AND m.tenant_id = v_session.tenant_id
     AND m.revoked_at IS NULL;

  IF v_session.revoked_at IS NOT NULL
     OR v_session.expires_at <= now()
     OR v_token.revoked_at IS NOT NULL
     OR v_token.expires_at <= now()
     OR v_role IS NULL THEN
    RETURN QUERY SELECT 'INVALID'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;

  IF v_token.rotated_at IS NULL THEN
    UPDATE auth.refresh_tokens SET rotated_at = now() WHERE id = v_token.id;
    INSERT INTO auth.refresh_tokens (session_id, token_hash, expires_at)
      VALUES (v_session.id, p_new_hash, p_new_refresh_expires_at);
    RETURN QUERY SELECT 'ROTATED'::text, v_session.id, v_session.user_id, v_session.tenant_id, v_role, v_session.expires_at;
    RETURN;
  END IF;

  -- Already rotated. One bounded re-issue is allowed inside the grace window, which
  -- covers a client that never received the rotated response.
  IF v_token.grace_used_at IS NULL
     AND now() - v_token.rotated_at <= make_interval(secs => p_grace_seconds) THEN
    UPDATE auth.refresh_tokens SET grace_used_at = now() WHERE id = v_token.id;
    INSERT INTO auth.refresh_tokens (session_id, token_hash, expires_at)
      VALUES (v_session.id, p_new_hash, p_new_refresh_expires_at);
    RETURN QUERY SELECT 'GRACE'::text, v_session.id, v_session.user_id, v_session.tenant_id, v_role, v_session.expires_at;
    RETURN;
  END IF;

  -- Reuse outside policy: assume theft and revoke the session and all its tokens.
  UPDATE auth.sessions SET revoked_at = now() WHERE id = v_session.id AND revoked_at IS NULL;
  UPDATE auth.refresh_tokens SET revoked_at = now() WHERE session_id = v_session.id AND revoked_at IS NULL;

  RETURN QUERY SELECT 'REUSE'::text, NULL::uuid, NULL::uuid, NULL::uuid, NULL::text, NULL::timestamptz;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Logout / revocation
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION auth.revoke_session(p_session_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_found boolean;
BEGIN
  UPDATE auth.sessions SET revoked_at = now()
   WHERE id = p_session_id AND revoked_at IS NULL;
  v_found := FOUND;

  UPDATE auth.refresh_tokens SET revoked_at = now()
   WHERE session_id = p_session_id AND revoked_at IS NULL;

  RETURN v_found OR EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = p_session_id);
END;
$$;--> statement-breakpoint

-- Revokes the session that owns a refresh token. Used by logout when the short-lived
-- access token has already expired: without this, signing out would appear to succeed
-- while the 30-day session stayed usable.
CREATE OR REPLACE FUNCTION auth.revoke_refresh(p_token_hash text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_session uuid;
BEGIN
  SELECT t.session_id INTO v_session
    FROM auth.refresh_tokens t
   WHERE t.token_hash = p_token_hash;

  IF v_session IS NULL THEN
    RETURN false;
  END IF;

  UPDATE auth.sessions SET revoked_at = now()
   WHERE id = v_session AND revoked_at IS NULL;

  UPDATE auth.refresh_tokens SET revoked_at = now()
   WHERE session_id = v_session AND revoked_at IS NULL;

  RETURN true;
END;
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Privilege boundary
-- ---------------------------------------------------------------------------

REVOKE ALL ON SCHEMA auth FROM PUBLIC;--> statement-breakpoint

-- USAGE is required to call the schema-qualified functions; it does NOT permit
-- reading tables, because no table privilege is ever granted to pos_app.
GRANT USAGE ON SCHEMA auth TO pos_app;--> statement-breakpoint

-- Defence in depth: RLS on with no policies means a future accidental table grant
-- still yields zero rows for a non-owner. The definer (owner) bypasses, which is
-- how the functions work.
ALTER TABLE auth.users ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE auth.memberships ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE auth.sessions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

ALTER TABLE auth.refresh_tokens ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

REVOKE ALL ON ALL TABLES IN SCHEMA auth FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON ALL SEQUENCES IN SCHEMA auth FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA auth FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON FUNCTION pos.current_tenant_id() FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON FUNCTION pos.current_session_id() FROM PUBLIC;--> statement-breakpoint

REVOKE ALL ON FUNCTION pos.try_uuid(text) FROM PUBLIC;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION pos.current_tenant_id() TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION pos.current_session_id() TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.register_merchant(text, text, text, text, timestamptz, text, timestamptz) TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.get_login_record(text) TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.create_session(uuid, uuid, timestamptz, text, timestamptz) TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.resolve_session(uuid) TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.rotate_refresh(text, text, timestamptz, integer) TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.revoke_session(uuid) TO pos_app;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION auth.revoke_refresh(text) TO pos_app;
