-- #1071: an owner could DELETE a provider and INSERT a new row with the same provider_id, resetting review state,
-- import keys and guarded columns. PO decision 2026-12-17: browsers (anon, authenticated) cannot choose
-- provider_id on insert; new rows get the column default. Owner delete is unchanged.
--
-- Mechanism: column privileges. A BEFORE INSERT trigger sees the default already filled in, so it cannot tell a
-- default id from a chosen one. Without INSERT on provider_id, Postgres rejects any statement that names the
-- column (plain insert or upsert) with 42501 before RLS or triggers run. This applies to browser-session admins
-- and moderators too (they are the authenticated role); admin routes, imports and scripts use service_role.
-- A column added to providers later needs its own GRANT INSERT (col) TO anon, authenticated if browsers insert it.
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
-- REVOKE/GRANT on providers take a lock that queues behind open writes: fail fast, don't block clients.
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
