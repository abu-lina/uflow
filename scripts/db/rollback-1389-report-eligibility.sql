-- #1389 rollback for migration 183. Run as one transaction: paste `BEGIN;` + this file + `COMMIT;`.
-- Puts back 182's report_listing (no eligibility step), then drops the #1389 trigger and both functions.
-- Stored reports are untouched. Safe to re-run.
SET LOCAL lock_timeout = '5s';

-- 182's report_listing, verbatim.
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

DROP TRIGGER IF EXISTS listing_reports_guard_reporter ON public.listing_reports;
DROP FUNCTION IF EXISTS public.listing_reports_guard_reporter();
DROP FUNCTION IF EXISTS public.listing_report_reporter_check(uuid);
