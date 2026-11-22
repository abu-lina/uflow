-- #1000: SECURITY DEFINER functions in public that anon or authenticated could call.
-- 001_baseline.sql grants EXECUTE on new functions to anon and authenticated, and
-- PUBLIC keeps the built-in EXECUTE, so REVOKE ... FROM PUBLIC alone never closed them.
--
-- 1. Restrict functions with no anon/authenticated caller. service_role keeps its grant.
--    The trigger functions need no EXECUTE grant to fire.
-- 2. Stop new functions from repeating this. Per-schema defaults only add to the
--    global ones, so PUBLIC is revoked globally and anon/authenticated per schema.
--    New RPCs meant for clients need an explicit GRANT in their migration.
--
-- Allowed exceptions and the guard: scripts/db/check-definer-grants.sql. Idempotent.

BEGIN;

REVOKE ALL ON FUNCTION public.admin_update_provider(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.can_delete_need(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.can_delete_offer(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_city_interest_counts() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_public_url(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_suggested_needs_for_category(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_suggested_offers_for_category(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_provider_outreach() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enqueue_enrichment_on_approval() FROM PUBLIC, anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;

COMMIT;
