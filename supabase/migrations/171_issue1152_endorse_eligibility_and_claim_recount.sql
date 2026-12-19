-- RUN AS ONE TRANSACTION: paste `BEGIN;` + this file + `COMMIT;` (SET LOCAL needs it; the recount is atomic either
-- way). The file does not wrap itself: scripts/db/test-badge-endorse-eligibility-1152.sql includes it inside its own
-- rolled-back transaction.
-- Safe to re-run. Hand-applied on UAT and prod after merge; run sql/queries/issue1150_preflight.sql first (the repair
-- recount at the end can promote or demote a badge).
--
-- #1152: only an eligible account can endorse a badge. BEFORE INSERT trigger on badge_confirmations, decided on
--   NEW.user_id (auth.users: email_confirmed_at set, created_at at least 7 days ago, not banned or soft-deleted), never on auth.uid(), so
--   service_role and RPC inserts are checked as well. A NULL, absent or unknown user_id is ineligible (UF001), not a
--   NOT NULL or FK error, because BEFORE triggers run first. SQLSTATE UF001 is the code the confirm route maps to
--   INELIGIBLE_ACCOUNT; 42501 stays the owner case (raised by update_confirmation_count, 169). Withdrawing (DELETE) is
--   never blocked. Existing rows are not re-checked.
--   The function is SECURITY DEFINER with an empty search_path (it reads auth.users, which API roles cannot) and EXECUTE
--   is revoked from PUBLIC, anon and authenticated (pattern of 157), so no entry in scripts/db/check-definer-grants.sql.
-- #1154: a claim (or any change of providers.provider_owner_id / user_created_id) recounts that listing's badges so
--   the count equals the non-owner endorsement rows again. Endorsement rows are never deleted: a claimant keeps their
--   row, it just stops counting, and withdrawing it later changes nothing (update_confirmation_count already skips
--   owner rows). This closes the known limit written down in 169. The UPDATE names confirmation_count, so
--   update_badge_trust_level re-derives trust_level (UMMAH_FLOW_VERIFIED is never downgraded). Only badges whose count
--   changes are touched.
--   Lock order: the trigger runs with the providers row already locked by the UPDATE, then locks that listing's
--   provider_badges rows in id order (FOR UPDATE) and recounts in a later statement, so it sees every endorsement that
--   committed before the lock. Endorse and withdraw lock one provider_badges row and only read providers without
--   locking, so they never wait on a providers row: no cycle with a claim. Claims of one listing queue on its providers
--   row. Known limits: an admin delete of a badge_types row cascades through provider_badges rows in its own order and
--   can deadlock with a claim of a listing that has several such badges (Postgres aborts one transaction, nothing is
--   half-applied, re-run); the claimant's own endorsement in flight during their own claim can leave the count one
--   too high, and their own withdrawal in flight during the claim one too low (it blocks on the lock, then runs
--   count - 1 on the recounted value), until the next recount (the repair recount below fixes both).
--   Lazy create (the badge row appears on the first confirmation, inserted by the service role while the provider
--   boolean is already true) and admin untick (boolean false, then the row is deleted; confirmations cascade): the
--   create locks only its new row, then the providers row through the sync trigger; the untick locks the providers
--   row, then the badge row and its confirmations. Nobody holds a badge row while waiting for providers, and rows
--   another transaction has not committed are invisible to both, so there is no cycle. A confirmation racing an
--   untick fails its FK check once the delete commits (23503). Known limit: a first confirmation that passed its
--   boolean check just before an untick can re-insert the row, and the INSERT sync trigger then sets the boolean
--   true again; closing it needs a definer function that locks the providers row first.
--   Auth user delete: badge_confirmations rows cascade, providers.provider_owner_id cascades (the listing goes with the
--   user) and user_created_id is SET NULL. The SET NULL is an UPDATE of user_created_id, so the recount runs; whichever
--   of the SET NULL and the row cascade happens first, the count ends equal to the non-owner rows.
-- Bounds the function swap and REVOKEs on the one-transaction path; a no-op (warning) on the CLI path.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.guard_badge_confirmation_eligibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.users u
     WHERE u.id = NEW.user_id
       AND u.email_confirmed_at IS NOT NULL
       AND u.created_at <= pg_catalog.now() - interval '7 days'
       AND u.deleted_at IS NULL
       AND (u.banned_until IS NULL OR u.banned_until <= pg_catalog.now())
  ) THEN
    RAISE EXCEPTION 'Account not eligible to endorse badges: a verified email and an account at least 7 days old are required'
      USING ERRCODE = 'UF001',
            HINT = 'Verify your email address and try again once the account is 7 days old.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.recount_badges_on_owner_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- Lock first (fixed order), count in the next statement: in READ COMMITTED it then sees every endorsement
  -- that committed while this transaction waited for the lock.
  PERFORM 1 FROM public.provider_badges WHERE provider_id = NEW.provider_id ORDER BY id FOR UPDATE;

  UPDATE public.provider_badges pb
     SET confirmation_count = c.n, updated_at = pg_catalog.now()
    FROM (
      SELECT b.id,
             (SELECT count(*) FROM public.badge_confirmations bc
               WHERE bc.provider_badge_id = b.id
                 AND bc.user_id IS DISTINCT FROM NEW.provider_owner_id
                 AND bc.user_id IS DISTINCT FROM NEW.user_created_id)::int AS n
        FROM public.provider_badges b
       WHERE b.provider_id = NEW.provider_id
    ) c
   WHERE pb.id = c.id AND pb.confirmation_count IS DISTINCT FROM c.n;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_badge_confirmation_eligibility() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.recount_badges_on_owner_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_guard_badge_confirmation_eligibility ON public.badge_confirmations;
CREATE TRIGGER trigger_guard_badge_confirmation_eligibility
  BEFORE INSERT ON public.badge_confirmations
  FOR EACH ROW EXECUTE FUNCTION public.guard_badge_confirmation_eligibility();

DROP TRIGGER IF EXISTS trigger_recount_badges_on_owner_change ON public.providers;
CREATE TRIGGER trigger_recount_badges_on_owner_change
  AFTER UPDATE OF provider_owner_id, user_created_id ON public.providers
  FOR EACH ROW
  WHEN (OLD.provider_owner_id IS DISTINCT FROM NEW.provider_owner_id
        OR OLD.user_created_id IS DISTINCT FROM NEW.user_created_id)
  EXECUTE FUNCTION public.recount_badges_on_owner_change();

-- Repair recount for listings that already drifted (endorse, then claim, then withdraw under 169). Same recount as 169.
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

-- Stop if either function is open to the API, is not a definer with an empty search_path and a BYPASSRLS owner (the
-- guard reads auth.users, the recount writes past the 168 admin-only UPDATE policy: without BYPASSRLS they would stop
-- working with no error), or a trigger is missing or disabled.
DO $$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.guard_badge_confirmation_eligibility()', 'public.recount_badges_on_owner_change()'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
                    WHERE p.oid = v_fn::regprocedure
                      AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] AND r.rolbypassrls) THEN
      RAISE EXCEPTION '#1152: % must be SECURITY DEFINER, search_path empty, owner with BYPASSRLS', v_fn;
    END IF;
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE')
       OR has_function_privilege('public', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '#1152: % can still be executed by PUBLIC, anon or authenticated', v_fn;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O' AND tgname IN
        ('trigger_guard_badge_confirmation_eligibility', 'trigger_recount_badges_on_owner_change')) <> 2 THEN
    RAISE EXCEPTION '#1152: trigger_guard_badge_confirmation_eligibility or trigger_recount_badges_on_owner_change is missing or disabled';
  END IF;
END $$;
