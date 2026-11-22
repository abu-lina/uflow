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
-- Allowed exceptions and the guard: scripts/db/check-definer-grants.sql. Idempotent.

BEGIN;

-- Environments drift (#558, #1017): a listed function may not exist there. Each
-- statement runs only when to_regprocedure finds the exact signature, so a missing
-- function is skipped with a NOTICE and any other error still aborts the migration.
DO $$
DECLARE
  sig text;
BEGIN
  FOREACH sig IN ARRAY ARRAY[
    'public.admin_update_provider(uuid, jsonb)',
    'public.can_delete_need(uuid, uuid)',
    'public.can_delete_offer(uuid, uuid)',
    'public.get_city_interest_counts()',
    'public.get_public_url(text, text)',
    'public.get_suggested_needs_for_category(uuid)',
    'public.get_suggested_offers_for_category(uuid)',
    'public.handle_new_user()',
    'public.enqueue_provider_outreach()',
    'public.enqueue_enrichment_on_approval()'
  ] LOOP
    IF to_regprocedure(sig) IS NULL THEN
      RAISE NOTICE '157: % does not exist, skipped', sig;
    ELSE
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', sig);
    END IF;
  END LOOP;

  -- Intentionally public: explicit grants so they never depend on PUBLIC. Reasons per
  -- function are in the guard's allow-list.
  FOREACH sig IN ARRAY ARRAY[
    'public.get_cities_with_counts()',
    'public.get_provider_count_by_city(text)',
    'public.provider_route_visibility(uuid)',
    'public.update_waitlist_entry_with_token(text, text, text, boolean, boolean)',
    'public.validate_outreach_token(text)'
  ] LOOP
    IF to_regprocedure(sig) IS NULL THEN
      RAISE NOTICE '157: % does not exist, skipped', sig;
    ELSE
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', sig);
    END IF;
  END LOOP;
END
$$;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
-- Extension functions keep the built-in PUBLIC default (pg_trgm and the like are used by search).
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA extensions GRANT EXECUTE ON FUNCTIONS TO PUBLIC;

COMMIT;
