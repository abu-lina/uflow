-- #1000: SECURITY DEFINER functions in public that anon or authenticated could call.
-- 001_baseline.sql grants EXECUTE on new functions to anon and authenticated, and
-- PUBLIC keeps the built-in EXECUTE, so REVOKE ... FROM PUBLIC alone never closed them.
--
-- 1. Restrict functions with no anon/authenticated caller. service_role keeps its grant.
--    The trigger functions need no EXECUTE grant to fire.
-- 2. Stop new functions from repeating this. Per-schema defaults only add to the
--    global ones, so PUBLIC is revoked globally and anon/authenticated per schema.
--    New client RPCs and RLS helper functions (invoker or definer) need an explicit
--    GRANT EXECUTE ... TO anon, authenticated in their migration, also after DROP + CREATE.
--
-- 3. Drift-safe (#1017): a listed function missing by name is skipped with a NOTICE;
--    one present under a different signature aborts the whole migration.
--
-- Allowed exceptions and the guard: scripts/db/check-definer-grants.sql. Idempotent.

BEGIN;

-- Environments drift (#558, #1017). Per listed function:
--   exact signature found -> the statement runs;
--   no function with that name in public -> skipped with a NOTICE;
--   the name exists under another signature -> RAISE EXCEPTION, the whole migration aborts.
-- No exception handler, so any other error aborts too.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('public.admin_update_provider(uuid, jsonb)', 'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated'),
      ('public.can_delete_need(uuid, uuid)', 'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated'),
      ('public.can_delete_offer(uuid, uuid)', 'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated'),
      ('public.get_city_interest_counts()', 'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated'),
      ('public.get_public_url(text, text)', 'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated'),
      ('public.get_suggested_needs_for_category(uuid)', 'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated'),
      ('public.get_suggested_offers_for_category(uuid)', 'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated'),
      ('public.handle_new_user()', 'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated'),
      ('public.enqueue_provider_outreach()', 'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated'),
      ('public.enqueue_enrichment_on_approval()', 'REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated'),
      -- Intentionally public: explicit grants so they never depend on PUBLIC. Reasons per
      -- function are in the guard's allow-list.
      ('public.get_cities_with_counts()', 'GRANT EXECUTE ON FUNCTION %s TO anon, authenticated'),
      ('public.get_provider_count_by_city(text)', 'GRANT EXECUTE ON FUNCTION %s TO anon, authenticated'),
      ('public.provider_route_visibility(uuid)', 'GRANT EXECUTE ON FUNCTION %s TO anon, authenticated'),
      ('public.update_waitlist_entry_with_token(text, text, text, boolean, boolean)', 'GRANT EXECUTE ON FUNCTION %s TO anon, authenticated'),
      ('public.validate_outreach_token(text)', 'GRANT EXECUTE ON FUNCTION %s TO anon, authenticated')
    ) AS v(sig, stmt)
  LOOP
    IF to_regprocedure(r.sig) IS NOT NULL THEN
      EXECUTE format(r.stmt, r.sig);
    ELSIF EXISTS (
      SELECT 1 FROM pg_proc
       WHERE pronamespace = 'public'::regnamespace
         AND proname = split_part(split_part(r.sig, '(', 1), '.', 2)
    ) THEN
      RAISE EXCEPTION '157: % not found, but a function with that name exists under another signature', r.sig;
    ELSE
      RAISE NOTICE '157: % does not exist, skipped', r.sig;
    END IF;
  END LOOP;
END
$$;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
-- Extension functions keep the built-in PUBLIC default (pg_trgm and the like are used by search).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA extensions GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

COMMIT;
