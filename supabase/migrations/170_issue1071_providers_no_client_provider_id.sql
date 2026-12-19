-- #1071: an owner could DELETE a provider and INSERT a new row with the same provider_id, resetting review state,
-- import keys and guarded columns. PO decision 2026-12-17: browsers (anon, authenticated) cannot choose
-- provider_id on insert; new rows get the column default. Owner delete is unchanged.
--
-- Mechanism: column privileges. A BEFORE INSERT trigger sees the default already filled in, so it cannot tell a
-- default id from a chosen one. Without INSERT on provider_id, Postgres rejects any statement that names the
-- column (plain insert or upsert) with 42501 before RLS or triggers run. This applies to browser-session admins
-- and moderators too (they are the authenticated role); admin routes, imports and scripts use service_role.
-- INSERT only: a browser-session admin/moderator can still UPDATE provider_id (166 exempts them); out of scope here.
-- A new providers column, or a later broad GRANT INSERT ON providers to anon/authenticated, interacts with these
-- column grants (the first is not insertable by browsers, the second reopens provider_id). CI's db:test
-- (ci.yml, scripts/db/test-providers-id-reuse-1071.sql) is the guard: run it after any providers column migration.
--
-- Also: upsert_joinhalal_providers(jsonb) is only called by scripts/import-joinhalal.ts as service_role;
-- revoke it from API roles per the migration 157 rule (abort if it exists under another signature).
--
-- Rollback:
--   REVOKE INSERT ON public.providers FROM anon, authenticated;
--   GRANT INSERT ON public.providers TO anon, authenticated;
--   GRANT EXECUTE ON FUNCTION public.upsert_joinhalal_providers(jsonb) TO anon, authenticated;  -- never PUBLIC (157)
--
-- Safe to re-run: revoking the table privilege also revokes the column privileges before they are re-granted.
BEGIN;
-- GRANT/REVOKE only update catalog rows (no lock on providers seen in pg_locks); the timeout is a cheap backstop.
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  v_cols text;
BEGIN
  SELECT string_agg(quote_ident(attname), ', ' ORDER BY attnum) INTO v_cols
    FROM pg_attribute
   WHERE attrelid = 'public.providers'::regclass AND attnum > 0 AND NOT attisdropped
     AND attname <> 'provider_id';
  IF v_cols IS NULL THEN
    RAISE EXCEPTION '170: no providers columns found';
  END IF;
  REVOKE INSERT ON public.providers FROM anon, authenticated;
  EXECUTE format('GRANT INSERT (%s) ON public.providers TO anon, authenticated', v_cols);
  RAISE NOTICE '170: anon/authenticated INSERT on providers (all but provider_id): %', v_cols;
END $$;

DO $$
BEGIN
  IF to_regprocedure('public.upsert_joinhalal_providers(jsonb)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.upsert_joinhalal_providers(jsonb) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.upsert_joinhalal_providers(jsonb) TO service_role;
  ELSIF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace = 'public'::regnamespace
                                        AND proname = 'upsert_joinhalal_providers') THEN
    RAISE EXCEPTION '170: upsert_joinhalal_providers(jsonb) not found, but a function with that name exists under another signature';
  ELSE
    RAISE NOTICE '170: upsert_joinhalal_providers(jsonb) does not exist, skipped';
  END IF;
END $$;

COMMIT;
