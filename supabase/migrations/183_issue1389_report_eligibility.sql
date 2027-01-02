-- RUN AS ONE TRANSACTION: paste `BEGIN;` + this file + `COMMIT;`. The file does not wrap itself:
-- scripts/db/test-listing-report-eligibility-1389.sql includes it inside its own rolled-back transaction.
-- Needs 182 (listing_reports, report_listing). Safe to re-run. Hand-applied on UAT, then prod, before #1313 ships.
--
-- #1389: only an eligible account can report a listing (PO decision 2027-01-02). Same rule as badge endorsements
--   (171): auth.users email_confirmed_at set, created_at at least 7 days ago, not banned, not soft-deleted.
--   A NULL or unknown reporter is ineligible. Refusal is SQLSTATE UF001 (#1313 maps it to a message).
--
-- Where the check runs, and why in two places that share one rule (listing_report_reporter_check):
--   1. BEFORE INSERT trigger listing_reports_guard_reporter, decided on NEW.reporter_user_id, never auth.uid():
--      every writer is checked, service_role and the SQL editor included, and no row is created.
--   2. report_listing calls the check right after the sign-in check. Its duplicate and daily-limit branches
--      return 'ok' / 'limit' before any INSERT, so the trigger alone would tell an ineligible account 'ok'.
--   Existing rows are not re-checked. Like every ENABLE (origin) trigger, the guard does not fire under
--   session_replication_role = replica (data-only restores); the table owner could disable it anyway. Both functions are SECURITY DEFINER (they read auth.users) with an empty
--   search_path and no EXECUTE for PUBLIC, anon or authenticated (pattern of 157/171), so no entry in
--   scripts/db/check-definer-grants.sql.
--
-- Re-running 182 after this file puts back report_listing without the check (the trigger stays, so no ineligible
-- row can be stored, but a duplicate would answer 'ok' again): re-run this file after 182.
-- Rollback: scripts/db/rollback-1389-report-eligibility.sql (182's report_listing back, trigger and functions dropped).
-- Verification: scripts/db/verify-1312-listing-reports.sql (rows marked #1389).
SET LOCAL lock_timeout = '5s';

-- Change both: 171 guard_badge_confirmation_eligibility and 183 listing_report_reporter_check (the #1389 test fails
-- if their conditions differ).
CREATE OR REPLACE FUNCTION public.listing_report_reporter_check(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM auth.users u
     WHERE u.id = p_user_id
       AND u.email_confirmed_at IS NOT NULL
       AND u.created_at <= pg_catalog.now() - interval '7 days'
       AND u.deleted_at IS NULL
       AND (u.banned_until IS NULL OR u.banned_until <= pg_catalog.now())
  ) THEN
    RAISE EXCEPTION 'Account not eligible to report listings: a verified email and an account at least 7 days old are required'
      USING ERRCODE = 'UF001',
            HINT = 'Your account can''t report listings yet.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.listing_reports_guard_reporter()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.listing_report_reporter_check(NEW.reporter_user_id);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.listing_report_reporter_check(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.listing_reports_guard_reporter() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS listing_reports_guard_reporter ON public.listing_reports;
CREATE TRIGGER listing_reports_guard_reporter BEFORE INSERT ON public.listing_reports
  FOR EACH ROW EXECUTE FUNCTION public.listing_reports_guard_reporter();

-- 182's report_listing with one added step (marked #1389). Signature, grants and every other line unchanged.
CREATE OR REPLACE FUNCTION public.report_listing(
  p_listing_type text,
  p_listing_id uuid,
  p_reason text,
  p_note text
) RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid constant uuid := (SELECT auth.uid());
  -- A note with no visible character (spaces, tabs, newlines) counts as no note.
  v_note constant text := CASE WHEN p_note ~ '\S' THEN p_note END;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'report_listing: sign in to report a listing' USING ERRCODE = '42501';
  END IF;
  -- #1389: before the duplicate / limit branches, which return without inserting.
  PERFORM public.listing_report_reporter_check(v_uid);
  IF p_listing_type IS NULL OR p_listing_type NOT IN ('provider', 'community_service') THEN
    RAISE EXCEPTION 'report_listing: unknown listing type' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('halal_alcohol', 'halal_pork', 'halal_gambling', 'fake_or_scam',
                                          'haram_or_offensive', 'wrong_info', 'other') THEN
    RAISE EXCEPTION 'report_listing: unknown reason' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_note) > 500 THEN
    RAISE EXCEPTION 'report_listing: note is longer than 500 characters' USING ERRCODE = '22023';
  END IF;
  IF p_reason = 'other' AND v_note IS NULL THEN
    RAISE EXCEPTION 'report_listing: a note is required for reason other' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.providers p
     WHERE p.provider_id = p_listing_id
       AND p.review_status = 'approved'
       AND (p.listing_type = 'ummah') = (p_listing_type = 'community_service')
  ) THEN
    RAISE EXCEPTION 'report_listing: listing not found' USING ERRCODE = 'P0002';
  END IF;

  -- One reporter at a time: parallel submits queue here, then each sees the rows committed before it.
  PERFORM pg_advisory_xact_lock(hashtextextended('listing_reports:' || v_uid::text, 0));

  IF EXISTS (SELECT 1 FROM public.listing_reports r
              WHERE r.reporter_user_id = v_uid AND r.provider_id = p_listing_id AND r.reason = p_reason
                AND r.created_at > now() - interval '24 hours') THEN
    RETURN 'ok';
  END IF;
  IF (SELECT count(*) FROM public.listing_reports r
       WHERE r.reporter_user_id = v_uid AND r.created_at > now() - interval '24 hours') >= 5 THEN
    RETURN 'limit';
  END IF;

  INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason, note)
  VALUES (p_listing_id, v_uid, p_reason, v_note);
  RETURN 'ok';
END;
$$;
REVOKE ALL ON FUNCTION public.report_listing(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_listing(text, uuid, text, text) TO authenticated;

-- Self-check: the final state, whatever ran before this file. Must stay last: the #1389 test runs it alone from
-- this marker line.
DO $$
DECLARE
  v_fn text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.listing_report_reporter_check(uuid)', 'public.listing_reports_guard_reporter()'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid = v_fn::regprocedure
                      AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""']) THEN
      RAISE EXCEPTION '#1389: % must be SECURITY DEFINER with an empty search_path', v_fn;
    END IF;
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE')
       OR has_function_privilege('public', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '#1389: % can be executed by PUBLIC, anon or authenticated', v_fn;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.listing_reports'::regclass
                  AND tgname = 'listing_reports_guard_reporter' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '#1389: trigger listing_reports_guard_reporter missing or disabled';
  END IF;
  -- A real statement (own line, not commented out) before the first 'ok' answer, not just the text somewhere.
  IF NOT (SELECT strpos(prosrc, E'\n  PERFORM public.listing_report_reporter_check(v_uid);')
                 BETWEEN 1 AND strpos(prosrc, 'RETURN ''ok''')
            FROM pg_proc WHERE oid = 'public.report_listing(text,uuid,text,text)'::regprocedure) THEN
    RAISE EXCEPTION '#1389: report_listing does not check the reporter (re-run 183 after 182)';
  END IF;
END $$;
