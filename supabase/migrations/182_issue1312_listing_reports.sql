-- RUN AS ONE TRANSACTION: paste `BEGIN;` + this file + `COMMIT;`. The file does not wrap itself:
-- scripts/db/test-listing-reports-1312.sql includes it inside its own rolled-back transaction.
-- #1312: listing_reports, one store for user reports on providers and community services (PO decisions 2027-01-01).
--
-- What it does
--   1. pg_cron (PO approved 2027-01-01; available, not installed on UAT and prod). If the SQL editor refuses
--      CREATE EXTENSION, enable pg_cron under Database > Extensions first, then run this file.
--   2. listing_reports. Community services are providers rows with listing_type 'ummah' since 083, so one
--      provider_id FK covers both. Listing delete cascades; reporter account delete keeps the report (SET NULL).
--      Reasons are a fixed CHECK list, not a table. Note <= 500 chars, required (non-blank) for 'other'.
--      status open -> dismissed | handled; closed_at is set exactly when status is not open.
--   3. report_listing(listing type, listing id, reason, note) -> 'ok' | 'limit': the only create path for API roles.
--      Reporter is auth.uid(). Refuses anon, unknown / unpublished / wrong-type listings, bad reason, long or
--      missing note. Same user + listing + reason within 24 h: no row, 'ok'. 6th report in a rolling 24 h: 'limit'.
--      A per-reporter advisory lock makes parallel submits queue, so both limits hold under concurrency.
--   4. Reads: a signed-in user reads their own reports, without closed_by (column grants; select=* is refused);
--      admin and moderator (public.users.role) read all rows, and closed_by through staff_listing_reports().
--      Writes: authenticated may UPDATE only the status column, and RLS lets only admin/moderator do it.
--      A BEFORE UPDATE trigger (every writer, service_role included) allows only open -> dismissed | handled, only
--      when auth.uid() is an admin or moderator (so closed_by is never empty: #869 must close with the staff
--      user's session, not a bare service_role call), stamps
--      closed_by = auth.uid() and closed_at = now(), and refuses any change to the other columns. Setting
--      reporter_user_id / closed_by to NULL stays possible for postgres and service_role (the FK's ON DELETE SET NULL
--      needs it); API roles have no UPDATE on those columns. A BEFORE INSERT trigger (every writer) makes a new row
--      start open with no closed_by / closed_at. No INSERT / DELETE grants for API roles.
--   5. Daily pg_cron job listing-reports-retention (03:17 UTC) deletes reports closed more than 6 months ago.
--   6. Self-check of RLS, policies, grants, function settings, both guard triggers, extension and job. It is the
--      last block and must stay last: scripts/db/test-listing-reports-1312.sql runs it alone from its marker line.
--
-- Lock order: report_listing takes the reporter's advisory lock, then inserts (FOR KEY SHARE on the providers row
-- through the FK). Closing takes one report row. A listing delete locks the providers row, then its reports; the
-- retention job locks old closed reports in its own order. Those two can rarely deadlock (40P01): Postgres aborts
-- one, nothing half-done commits, the job runs again the next day and the owner's delete can be retried.
--
-- Rollback: scripts/db/rollback-1312-listing-reports.sql (unschedules the job, drops the table and functions,
-- keeps pg_cron). Verification: scripts/db/verify-1312-listing-reports.sql.
-- Safe to re-run.
SET LOCAL lock_timeout = '5s';

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

CREATE TABLE IF NOT EXISTS public.listing_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL REFERENCES public.providers (provider_id) ON DELETE CASCADE,
  reporter_user_id uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  -- Same list as report_listing's reason check below; change both together.
  reason text NOT NULL CONSTRAINT listing_reports_reason_check CHECK (reason IN (
    'halal_alcohol', 'halal_pork', 'halal_gambling', 'fake_or_scam', 'haram_or_offensive', 'wrong_info', 'other')),
  note text CONSTRAINT listing_reports_note_length_check CHECK (char_length(note) <= 500),
  status text NOT NULL DEFAULT 'open'
    CONSTRAINT listing_reports_status_check CHECK (status IN ('open', 'dismissed', 'handled')),
  closed_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT listing_reports_other_needs_note_check CHECK (reason <> 'other' OR coalesce(note ~ '\S', false)),
  CONSTRAINT listing_reports_closed_at_check CHECK ((status = 'open') = (closed_at IS NULL))
);
COMMENT ON TABLE public.listing_reports IS
  '#1312: user reports on listings (providers, incl. community services). Create via report_listing only.';

-- Limit and duplicate lookups; FK cascade from providers; the retention delete.
CREATE INDEX IF NOT EXISTS listing_reports_reporter_created_idx
  ON public.listing_reports (reporter_user_id, created_at);
CREATE INDEX IF NOT EXISTS listing_reports_provider_idx ON public.listing_reports (provider_id);
CREATE INDEX IF NOT EXISTS listing_reports_closed_at_idx
  ON public.listing_reports (closed_at) WHERE status <> 'open';

ALTER TABLE public.listing_reports ENABLE ROW LEVEL SECURITY;

-- Only our two policies are replaced here. Any other policy (permissive ones are OR'd) survives and makes the
-- self-check at the end raise, so the whole file rolls back.
DROP POLICY IF EXISTS listing_reports_select_own_or_staff ON public.listing_reports;
CREATE POLICY listing_reports_select_own_or_staff ON public.listing_reports FOR SELECT TO authenticated
  USING (
    reporter_user_id = (SELECT auth.uid())
    OR EXISTS (SELECT 1 FROM public.users u
                WHERE u.user_id = (SELECT auth.uid()) AND u.role IN ('admin', 'moderator'))
  );
DROP POLICY IF EXISTS listing_reports_staff_close ON public.listing_reports;
CREATE POLICY listing_reports_staff_close ON public.listing_reports FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u
                  WHERE u.user_id = (SELECT auth.uid()) AND u.role IN ('admin', 'moderator')))
  WITH CHECK (EXISTS (SELECT 1 FROM public.users u
                       WHERE u.user_id = (SELECT auth.uid()) AND u.role IN ('admin', 'moderator')));

-- Supabase default privileges give anon and authenticated ALL on new tables; take everything back, then grant the
-- two things the app needs. Column privileges are revoked explicitly: a table-level REVOKE leaves them.
REVOKE ALL ON public.listing_reports FROM PUBLIC, anon, authenticated;
REVOKE ALL (id, provider_id, reporter_user_id, reason, note, status, closed_by, closed_at, created_at)
  ON public.listing_reports FROM PUBLIC, anon, authenticated;
-- Column grants, no closed_by: who closed a report is for staff only (PR #1386); staff read it via
-- staff_listing_reports(). Clients must name columns: select=* would include closed_by and is refused.
GRANT SELECT (id, provider_id, reporter_user_id, reason, note, status, closed_at, created_at)
  ON public.listing_reports TO authenticated;
GRANT UPDATE (status) ON public.listing_reports TO authenticated;

-- Every UPDATE, any role: status only open -> dismissed | handled, stamped by the server; nothing else changes.
CREATE OR REPLACE FUNCTION public.listing_reports_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.reason IS DISTINCT FROM OLD.reason OR NEW.note IS DISTINCT FROM OLD.note
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     -- Clearing the reporter stays possible for writers with UPDATE on the column (postgres, service_role): the FK's
     -- ON DELETE SET NULL needs it. API roles have no UPDATE on reporter_user_id, so they cannot.
     OR (NEW.reporter_user_id IS DISTINCT FROM OLD.reporter_user_id AND NEW.reporter_user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'listing report: cannot change reporter, listing, reason, note or created_at'
      USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status <> 'open' OR NEW.status NOT IN ('dismissed', 'handled') THEN
      RAISE EXCEPTION 'listing report: status can only change from open to dismissed or handled (% -> %)',
        OLD.status, NEW.status USING ERRCODE = '22023';
    END IF;
    -- Also for service_role and the SQL editor: a close must name its closer, so close with the staff user's session.
    IF NOT EXISTS (SELECT 1 FROM public.users u
                    WHERE u.user_id = (SELECT auth.uid()) AND u.role IN ('admin', 'moderator')) THEN
      RAISE EXCEPTION 'listing report: only a signed-in admin or moderator can close a report' USING ERRCODE = '42501';
    END IF;
    NEW.closed_by := (SELECT auth.uid());
    NEW.closed_at := now();
  -- Same for the closer: clearing closed_by (FK SET NULL) stays possible for postgres / service_role, not API roles.
  ELSIF NEW.closed_at IS DISTINCT FROM OLD.closed_at
        OR (NEW.closed_by IS DISTINCT FROM OLD.closed_by AND NEW.closed_by IS NOT NULL) THEN
    RAISE EXCEPTION 'listing report: cannot change closed_by or closed_at' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.listing_reports_guard_update() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS listing_reports_guard_update ON public.listing_reports;
CREATE TRIGGER listing_reports_guard_update BEFORE UPDATE ON public.listing_reports
  FOR EACH ROW EXECUTE FUNCTION public.listing_reports_guard_update();

-- Every INSERT, any role (service_role and the SQL editor too): a report starts open with no closer, so a closed
-- report can only come from the UPDATE path above.
CREATE OR REPLACE FUNCTION public.listing_reports_guard_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM 'open' OR NEW.closed_by IS NOT NULL OR NEW.closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'listing report: a new report must start open, with no closed_by or closed_at'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.listing_reports_guard_insert() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS listing_reports_guard_insert ON public.listing_reports;
CREATE TRIGGER listing_reports_guard_insert BEFORE INSERT ON public.listing_reports
  FOR EACH ROW EXECUTE FUNCTION public.listing_reports_guard_insert();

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

-- Staff read with closed_by (#869). Every row for admin / moderator (public.users.role), no rows for anyone else.
CREATE OR REPLACE FUNCTION public.staff_listing_reports()
RETURNS SETOF public.listing_reports
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.* FROM public.listing_reports r
   WHERE EXISTS (SELECT 1 FROM public.users u
                  WHERE u.user_id = (SELECT auth.uid()) AND u.role IN ('admin', 'moderator'));
$$;
REVOKE ALL ON FUNCTION public.staff_listing_reports() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.staff_listing_reports() TO authenticated;

-- Daily retention. cron.schedule with an existing job name replaces that job, so a re-run keeps one job.
DO $$
BEGIN
  PERFORM cron.schedule('listing-reports-retention', '17 3 * * *',
    $job$DELETE FROM public.listing_reports WHERE status <> 'open' AND closed_at < now() - interval '6 months'$job$);
END $$;

-- Self-check: the final state, whatever ran before this file.
DO $$
DECLARE
  v_bad text;
  v_fn regprocedure;
  v_name text;
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.listing_reports'::regclass) THEN
    RAISE EXCEPTION '#1312: row level security is off on public.listing_reports';
  END IF;
  SELECT string_agg(format('%s (%s)', policyname, cmd), ', ') INTO v_bad FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'listing_reports'
     AND (policyname, cmd, roles) NOT IN (('listing_reports_select_own_or_staff', 'SELECT', '{authenticated}'::name[]),
                                          ('listing_reports_staff_close', 'UPDATE', '{authenticated}'::name[]));
  IF v_bad IS NOT NULL OR (SELECT count(*) FROM pg_policies
                            WHERE schemaname = 'public' AND tablename = 'listing_reports') <> 2 THEN
    RAISE EXCEPTION '#1312: unexpected listing_reports policies: %', coalesce(v_bad, 'policy missing');
  END IF;

  SELECT string_agg(format('%s %s', r, p), ', ') INTO v_bad
    FROM unnest(ARRAY['anon', 'authenticated']) r
   CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
   WHERE has_table_privilege(r, 'public.listing_reports', p);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '#1312: listing_reports table-level privileges for API roles: %', v_bad;
  END IF;
  -- Exactly: authenticated SELECT on every column but closed_by, UPDATE on status. Missing or extra both fail.
  SELECT string_agg(format('%s %s.%s', r, a.attname, p), ', ') INTO v_bad
    FROM unnest(ARRAY['anon', 'authenticated']) r
   CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p
   CROSS JOIN pg_attribute a
   WHERE a.attrelid = 'public.listing_reports'::regclass AND a.attnum > 0 AND NOT a.attisdropped
     AND has_column_privilege(r, 'public.listing_reports', a.attname, p)
        <> (r = 'authenticated' AND ((p = 'SELECT' AND a.attname <> 'closed_by')
                                     OR (p = 'UPDATE' AND a.attname = 'status')));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '#1312: listing_reports column privileges differ from SELECT(all but closed_by) + UPDATE(status): %',
      v_bad;
  END IF;

  FOREACH v_fn IN ARRAY ARRAY['public.report_listing(text,uuid,text,text)'::regprocedure,
                              'public.staff_listing_reports()'::regprocedure] LOOP
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_fn)
       OR NOT EXISTS (SELECT 1 FROM pg_proc, unnest(proconfig) c WHERE oid = v_fn AND c LIKE 'search_path=%') THEN
      RAISE EXCEPTION '#1312: % must be SECURITY DEFINER with a pinned search_path', v_fn;
    END IF;
    IF has_function_privilege('anon', v_fn, 'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_proc, aclexplode(coalesce(proacl, acldefault('f', proowner))) a
                   WHERE oid = v_fn AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '#1312: % EXECUTE must be granted to authenticated only', v_fn;
    END IF;
  END LOOP;
  FOREACH v_fn IN ARRAY ARRAY['public.listing_reports_guard_update()'::regprocedure,
                              'public.listing_reports_guard_insert()'::regprocedure] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc, unnest(proconfig) c WHERE oid = v_fn AND c LIKE 'search_path=%') THEN
      RAISE EXCEPTION '#1312: % must pin search_path', v_fn;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['listing_reports_guard_update', 'listing_reports_guard_insert'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.listing_reports'::regclass
                    AND tgname = v_name AND tgenabled = 'O') THEN
      RAISE EXCEPTION '#1312: trigger % missing or disabled', v_name;
    END IF;
  END LOOP;

  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     OR (SELECT count(*) FROM cron.job WHERE jobname = 'listing-reports-retention' AND active
           AND schedule = '17 3 * * *'
           AND command = $job$DELETE FROM public.listing_reports WHERE status <> 'open' AND closed_at < now() - interval '6 months'$job$)
        <> 1 THEN
    RAISE EXCEPTION '#1312: pg_cron or the listing-reports-retention job is missing';
  END IF;
END $$;
