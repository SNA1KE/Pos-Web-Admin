-- Lets each company choose its dashboard colours. NULL means the default (green, black, white).
ALTER TABLE "tenants"
  ADD COLUMN "color_main" text,
  ADD COLUMN "color_background" text,
  ADD COLUMN "color_text" text,
  ADD CONSTRAINT "tenants_colors_check" CHECK (
    ("color_main" IS NULL AND "color_background" IS NULL AND "color_text" IS NULL)
    OR ("color_main" ~ '^#[0-9a-f]{6}$' AND "color_background" ~ '^#[0-9a-f]{6}$'
        AND "color_text" ~ '^#[0-9a-f]{6}$'
        AND "color_main" IS NOT NULL AND "color_background" IS NOT NULL AND "color_text" IS NOT NULL)
  );--> statement-breakpoint

-- pos_app cannot write tenants; this changes only the caller's own company, and only for its owner.
CREATE OR REPLACE FUNCTION auth.set_company_colors(p_main text, p_background text, p_text text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_actor record;
BEGIN
  SELECT * INTO v_actor FROM auth.actor_membership();
  IF v_actor.user_id IS NULL OR v_actor.role <> 'owner' THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  UPDATE public.tenants
     SET color_main = p_main, color_background = p_background, color_text = p_text,
         updated_at = now()
   WHERE id = v_actor.tenant_id;
END;
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION auth.set_company_colors(text, text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.set_company_colors(text, text, text) TO pos_app;
