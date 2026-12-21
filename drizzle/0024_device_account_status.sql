-- Lets a till that is refused tell a paused company apart from a revoked till (0023).
-- Only a holder of a live device token learns its own company's status.
CREATE OR REPLACE FUNCTION auth.device_account_status(p_token_hash text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN t.status = 'active' THEN 'active' ELSE 'paused' END
    FROM auth.devices d
    JOIN public.tenants t ON t.id = d.tenant_id
   WHERE p_token_hash ~ '^[0-9a-f]{64}$'
     AND d.token_hash = p_token_hash
     AND d.revoked_at IS NULL
     AND d.expires_at > now()
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth.device_account_status(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.device_account_status(text) TO pos_app;
