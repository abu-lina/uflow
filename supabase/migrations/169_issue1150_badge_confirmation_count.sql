-- #1150: badge endorsements move provider_badges.confirmation_count again. Owner decisions 2026-12-16.
-- update_confirmation_count was SECURITY INVOKER, so since 168 (admin-only UPDATE on provider_badges) a non-admin
--   endorsement was stored but the count never moved. It is now SECURITY DEFINER with an empty search_path.
-- The listing owner (providers.provider_owner_id or user_created_id, as in the old owner policy from 083) cannot
--   endorse their own badge: the insert is rejected here, not in RLS, so the check does not depend on what the
--   endorser may read. Deleting an old owner row is allowed and does not lower the count (it never raised it).
-- The function only changes confirmation_count and updated_at; update_badge_trust_level still derives trust_level
--   and leaves UMMAH_FLOW_VERIFIED alone.
-- Only the trigger calls it: EXECUTE revoked from PUBLIC, anon and authenticated (pattern of 157), so no entry in
--   scripts/db/check-definer-grants.sql.
-- Recount: each badge's count becomes its non-owner endorsement rows. Owner rows stay. Changed rows go through
--   update_badge_trust_level, so a badge can be promoted or demoted; run sql/queries/issue1150_preflight.sql first.
-- Safe to re-run. Run as one transaction (SET LOCAL needs one).
SET LOCAL lock_timeout = '5s';

-- Drift record: the definition before and after (also run sql/queries/issue1150_drift_check.sql after applying).
DO $$ BEGIN
  RAISE NOTICE '#1150 before: %', pg_get_functiondef('public.update_confirmation_count()'::regprocedure);
END $$;

CREATE OR REPLACE FUNCTION public.update_confirmation_count()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_row public.badge_confirmations := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  v_is_owner boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.provider_badges pb
      JOIN public.providers p ON p.provider_id = pb.provider_id
     WHERE pb.id = v_row.provider_badge_id
       AND v_row.user_id IN (p.provider_owner_id, p.user_created_id)
  ) INTO v_is_owner;

  IF TG_OP = 'INSERT' THEN
    IF v_is_owner THEN
      RAISE EXCEPTION 'Listing owners cannot endorse their own badge' USING ERRCODE = 'insufficient_privilege';
    END IF;
    UPDATE public.provider_badges
       SET confirmation_count = confirmation_count + 1, updated_at = pg_catalog.now()
     WHERE id = NEW.provider_badge_id;
    RETURN NEW;
  END IF;

  IF NOT v_is_owner THEN
    UPDATE public.provider_badges
       SET confirmation_count = GREATEST(0, confirmation_count - 1), updated_at = pg_catalog.now()
     WHERE id = OLD.provider_badge_id;
  END IF;
  RETURN OLD;
END;
$$;

ALTER FUNCTION public.update_confirmation_count() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_confirmation_count() FROM PUBLIC, anon, authenticated;
-- TRUNCATE skips RLS and row triggers, so counts would drift (as 168 did for provider_badges).
REVOKE TRUNCATE ON public.badge_confirmations FROM anon, authenticated;

WITH counted AS (
  SELECT pb.id, count(bc.id) FILTER (WHERE bc.user_id IS DISTINCT FROM p.provider_owner_id
                                       AND bc.user_id IS DISTINCT FROM p.user_created_id)::int AS n
    FROM public.provider_badges pb
    LEFT JOIN public.providers p ON p.provider_id = pb.provider_id
    LEFT JOIN public.badge_confirmations bc ON bc.provider_badge_id = pb.id
   GROUP BY pb.id
)
UPDATE public.provider_badges pb
   SET confirmation_count = c.n
  FROM counted c
 WHERE c.id = pb.id AND pb.confirmation_count IS DISTINCT FROM c.n;

-- Hand-applied on UAT and prod: stop if the function is still callable from the API or lost its definer settings.
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.update_confirmation_count()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.update_confirmation_count()', 'EXECUTE') THEN
    RAISE EXCEPTION '#1150: anon or authenticated can still execute update_confirmation_count';
  END IF;
  IF has_table_privilege('anon', 'public.badge_confirmations', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.badge_confirmations', 'TRUNCATE') THEN
    RAISE EXCEPTION '#1150: anon or authenticated can still TRUNCATE badge_confirmations';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = 'public.update_confirmation_count()'::regprocedure
                 AND prosecdef AND proconfig = ARRAY['search_path=""']) THEN
    RAISE EXCEPTION '#1150: update_confirmation_count is not SECURITY DEFINER with an empty search_path';
  END IF;
  RAISE NOTICE '#1150 after: %', pg_get_functiondef('public.update_confirmation_count()'::regprocedure);
END $$;
