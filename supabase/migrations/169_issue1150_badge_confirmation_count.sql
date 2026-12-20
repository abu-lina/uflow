-- RUN AS ONE TRANSACTION: paste `BEGIN;` + this file + `COMMIT;` (SET LOCAL needs it; the recount is atomic either
-- way). The file does not wrap itself: scripts/db/test-badge-confirmation-count-1150.sql includes it inside its own
-- rolled-back transaction.
-- Safe to re-run.
--
-- #1150: badge endorsements move provider_badges.confirmation_count again. Owner decisions 2026-12-16.
-- update_confirmation_count was SECURITY INVOKER, so since 168 (admin-only UPDATE on provider_badges) a non-admin
--   endorsement was stored but the count never moved. It is now SECURITY DEFINER with an empty search_path and only
--   changes confirmation_count and updated_at; update_badge_trust_level still derives trust_level and leaves
--   UMMAH_FLOW_VERIFIED alone.
-- The listing owner (providers.provider_owner_id or user_created_id, as in the old owner policy from 083) cannot
--   endorse their own badge, whatever the role (service_role included): the insert is rejected here, not in RLS, so
--   the check does not depend on what the endorser may read. Deleting an old owner row is allowed and does not lower
--   the count (it never raised it).
-- Known limit (#1154): ownership is read when the row is deleted, not when it was inserted. Endorse, then claim the
--   listing, then withdraw: the count stays one too high. A former owner's old row deleted after a transfer lowers a
--   count it never raised (floored at 0). Re-running the recount below repairs both.
-- Only the trigger calls the function: EXECUTE revoked from PUBLIC, anon and authenticated (pattern of 157), so no
--   entry in scripts/db/check-definer-grants.sql.
-- Beyond the issue: TRUNCATE on badge_confirmations revoked from anon and authenticated (Supabase default grant).
--   TRUNCATE skips RLS and the row trigger, so the counts would drift. Same as 168 did for provider_badges.
-- Recount: each badge's count becomes its non-owner endorsement rows. Owner rows stay. Changed rows go through
--   update_badge_trust_level, so a badge can be promoted or demoted; run sql/queries/issue1150_preflight.sql first.
--   Lock order: badge_confirmations (SHARE ROW EXCLUSIVE, waits for in-flight endorsements) then provider_badges rows,
--   the same order as the endorse/withdraw trigger path. A concurrent cascade delete of a badge or listing takes the
--   opposite order and can deadlock with it; Postgres then aborts one transaction, nothing is half-applied, re-run.
-- Bounds the function swap and REVOKEs on the one-transaction path; a no-op (warning) on the CLI path.
SET LOCAL lock_timeout = '5s';

-- Stop before changing anything on an unexpected badge_confirmations policy (permissive policies are OR'd).
DO $$
DECLARE
  extra text;
BEGIN
  SELECT string_agg(format('%s (%s)', policyname, cmd), ', ') INTO extra FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'badge_confirmations'
     AND policyname NOT IN ('Authenticated users can insert their own confirmations',
                            'Badge confirmations are viewable by everyone', 'Users can delete their own confirmations',
                            -- #1175 (174) replaces the public SELECT policy with this one.
                            'Users can view their own confirmations');
  IF extra IS NOT NULL THEN
    RAISE EXCEPTION '#1150: unexpected badge_confirmations policies: %; review and drop them first', extra;
  END IF;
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
      RAISE EXCEPTION 'You cannot endorse a badge on your own listing'
        USING ERRCODE = 'insufficient_privilege',
              HINT = 'Endorsements must come from other signed-in users, not the listing owner or creator.';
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

REVOKE ALL ON FUNCTION public.update_confirmation_count() FROM PUBLIC, anon, authenticated;
REVOKE TRUNCATE ON public.badge_confirmations FROM anon, authenticated;

-- Lock and recount in one DO block: the Supabase CLI runs migration statements outside a transaction block, where a
-- bare LOCK TABLE is rejected (25P01). The DO block is atomic and holds the lock until the transaction ends.
DO $$
BEGIN
  SET LOCAL lock_timeout = '5s';  -- here too: on the CLI path this DO block is its own transaction
  LOCK TABLE public.badge_confirmations IN SHARE ROW EXCLUSIVE MODE;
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
END $$;

-- Stop if the function or TRUNCATE is still open to the API, or the definer cannot write past the 168 admin-only
-- UPDATE policy (an owner without BYPASSRLS would make the count stop moving with no error).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
                  WHERE p.oid = 'public.update_confirmation_count()'::regprocedure
                    AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] AND r.rolbypassrls) THEN
    RAISE EXCEPTION '#1150: update_confirmation_count must be SECURITY DEFINER, search_path empty, owner with BYPASSRLS';
  END IF;
  IF has_function_privilege('anon', 'public.update_confirmation_count()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.update_confirmation_count()', 'EXECUTE')
     OR has_table_privilege('anon', 'public.badge_confirmations', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.badge_confirmations', 'TRUNCATE') THEN
    RAISE EXCEPTION '#1150: anon or authenticated can still execute update_confirmation_count or TRUNCATE badge_confirmations';
  END IF;
END $$;
