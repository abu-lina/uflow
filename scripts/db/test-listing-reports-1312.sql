-- #1312: listing_reports (user reports on providers and community services). LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-listing-reports-1312.sql
-- Real roles: anon, user A, user B, moderator, admin (public.users.role), plus a user whose JWT metadata claims admin.
-- Covers: table shape and CHECKs, cascade and SET NULL, report_listing refusals, no write path for status / closer /
-- reporter, 24 h duplicate and 5-per-24 h limit (single session; the parallel cases are race-listing-reports-1312.sh),
-- own-row reads, moderator/admin close, immutable columns, no deletes, grants, function settings, the retention job,
-- and the migration's own self-check. Migration 182 is applied twice inside this transaction (hand-applied on UAT and
-- prod, so a re-run must not error).
\set ON_ERROR_STOP on

SELECT (:'HOST' IN ('127.0.0.1', 'localhost', '::1') OR :'HOST' LIKE '/%')
       AND coalesce(inet_server_addr() <<= ANY (ARRAY['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12',
                                                     '192.168.0.0/16', '::1/128']::inet[]), true)
       AS is_local_db \gset
\if :is_local_db
\else
  DO $$ BEGIN RAISE EXCEPTION '#1312 test refused: not a local DB (loopback host required)'; END $$;
\endif

BEGIN;

\ir ../../supabase/migrations/182_issue1312_listing_reports.sql
\ir ../../supabase/migrations/182_issue1312_listing_reports.sql
-- #1389: re-running 182 drops report_listing's eligibility step; 183 puts it back (the final state).
\ir ../../supabase/migrations/183_issue1389_report_eligibility.sql

-- Users: A, B, moderator, admin, and M (role 'user' in public.users, 'admin' only in JWT metadata). Ids end in 1312.
-- All eligible to report (#1389: confirmed email, 7+ days old); ineligible reporters are covered by the #1389 test.
INSERT INTO auth.users (id, email, raw_user_meta_data, raw_app_meta_data, email_confirmed_at, created_at)
SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1312', 12, '0'))::uuid, format('u%s-1312@example.com', n),
       '{"role": "admin"}', '{"role": "admin"}', now() - interval '30 days', now() - interval '30 days'
  FROM generate_series(1, 5) n
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email, role)
SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1312', 12, '0'))::uuid, format('u%s-1312@example.com', n),
       (ARRAY['user', 'user', 'moderator', 'admin', 'user'])[n]::public.user_role
  FROM generate_series(1, 5) n
ON CONFLICT (user_id) DO UPDATE SET role = excluded.role;

-- Listings: approved food, approved community service (ummah), pending food, approved store.
-- Commit-time approval gates are deferred and this file rolls back, so approved fixtures need no halal answers.
INSERT INTO public.providers (provider_id, provider_name, listing_type, review_status, address_city) VALUES
  ('10000000-0000-0000-0000-000000001312', 'Food 1312', 'food', 'approved', 'Berlin'),
  ('10000000-0000-0000-0000-000000002312', 'Community 1312', 'ummah', 'approved', 'Berlin'),
  ('10000000-0000-0000-0000-000000003312', 'Pending 1312', 'food', 'pending', 'Berlin'),
  ('10000000-0000-0000-0000-000000004312', 'Store 1312', 'store', 'approved', 'Berlin');

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated',
    'app_metadata', json_build_object('role', 'admin'), 'user_metadata', json_build_object('role', 'admin'))::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $f$;
CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  PERFORM set_config('role', 'anon', true);
END $f$;
CREATE FUNCTION pg_temp.as_postgres() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('role', 'postgres', true);
END $f$;
-- Rows a query returns, as the current role.
CREATE FUNCTION pg_temp.expect(p_sql text, p_rows bigint, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v bigint;
BEGIN
  EXECUTE format('SELECT count(*) FROM (%s) q', p_sql) INTO v;
  IF v <> p_rows THEN
    RAISE EXCEPTION '#1312 check failed: % : expected % row(s), got % (as %)', p_what, p_rows, v, current_user;
  END IF;
END $f$;
-- Rows a write touches (RLS hides rows from UPDATE, so a refused update touches 0 rows).
CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v = ROW_COUNT;
  IF v <> p_rows THEN
    RAISE EXCEPTION '#1312 check failed: % : expected % row(s), got % (as %)', p_what, p_rows, v, current_user;
  END IF;
END $f$;
-- The statement must fail with this SQLSTATE and a message LIKE p_msg. Anything else fails the test.
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_state text, p_msg text, p_what text) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state OR SQLERRM NOT LIKE p_msg THEN
      RAISE EXCEPTION '#1312 check failed: % : expected % "%", got % "%"', p_what, p_state, p_msg, SQLSTATE, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1312 check failed: % : statement succeeded (as %): %', p_what, current_user, p_sql;
END $f$;
-- report_listing result, as the current role.
CREATE FUNCTION pg_temp.report(p_type text, p_id uuid, p_reason text, p_note text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  EXECUTE 'SELECT public.report_listing($1, $2, $3, $4)' INTO v USING p_type, p_id, p_reason, p_note;
  RETURN v;
END $f$;
CREATE FUNCTION pg_temp.expect_report(p_type text, p_id uuid, p_reason text, p_note text, p_result text, p_what text)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text := pg_temp.report(p_type, p_id, p_reason, p_note);
BEGIN
  IF v IS DISTINCT FROM p_result THEN
    RAISE EXCEPTION '#1312 check failed: % : expected %, got %', p_what, p_result, coalesce(v, 'NULL');
  END IF;
END $f$;
GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid), pg_temp.as_anon(), pg_temp.as_postgres(),
  pg_temp.expect(text, bigint, text), pg_temp.expect_rows(text, int, text), pg_temp.expect_error(text, text, text, text),
  pg_temp.report(text, uuid, text, text), pg_temp.expect_report(text, uuid, text, text, text, text)
  TO anon, authenticated, service_role;

-- AC1: table shape, CHECKs, defaults, cascade and SET NULL (as postgres, the table owner).
DO $$
DECLARE
  v_food constant uuid := '10000000-0000-0000-0000-000000001312';
  v_a constant uuid := '00000000-0000-0000-0000-000000011312';
  v_shape text;
  v_row public.listing_reports;
BEGIN
  SELECT string_agg(format('%s:%s:%s', column_name, data_type, is_nullable), ',' ORDER BY column_name) INTO v_shape
    FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'listing_reports';
  IF v_shape IS DISTINCT FROM 'closed_at:timestamp with time zone:YES,closed_by:uuid:YES,'
       || 'created_at:timestamp with time zone:NO,id:uuid:NO,note:text:YES,provider_id:uuid:NO,reason:text:NO,'
       || 'reporter_user_id:uuid:YES,status:text:NO' THEN
    RAISE EXCEPTION '#1312 check failed: listing_reports columns are %', v_shape;
  END IF;

  INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason) VALUES (v_food, v_a, 'wrong_info')
  RETURNING * INTO v_row;
  IF v_row.status <> 'open' OR v_row.closed_at IS NOT NULL OR v_row.closed_by IS NOT NULL OR v_row.id IS NULL
     OR v_row.created_at IS NULL THEN
    RAISE EXCEPTION '#1312 check failed: defaults wrong: %', v_row;
  END IF;

  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason) VALUES (%L, %L, %L)', v_food, v_a, 'spam'),
    '23514', '%', 'CHECK refuses an unknown reason');
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason, note) VALUES (%L, %L, %L, %L)', v_food,
    v_a, 'wrong_info', repeat('x', 501)), '23514', '%', 'CHECK refuses a 501-char note');
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason) VALUES (%L, %L, %L)', v_food, v_a, 'other'),
    '23514', '%', 'CHECK refuses other without a note');
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason, note) VALUES (%L, %L, %L, %L)', v_food, v_a,
    'other', '   '),
    '23514', '%', 'CHECK refuses other with a blank note');
  -- The INSERT guard trigger refuses this first; switch it off to prove the CHECK holds on its own.
  ALTER TABLE public.listing_reports DISABLE TRIGGER USER;
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reason, status) VALUES (%L, %L, %L)', v_food, 'wrong_info',
    'handled'), '23514', '%', 'CHECK refuses a closed status without closed_at');
  ALTER TABLE public.listing_reports ENABLE TRIGGER USER;
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason) VALUES (%L, %L, %L)', gen_random_uuid(), v_a,
    'wrong_info'),
    '23503', '%', 'FK refuses an unknown provider');
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (reporter_user_id, reason) VALUES (%L, %L)', v_a, 'wrong_info'),
    '23502', '%', 'provider_id is required');
  INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason, note) VALUES (v_food, v_a, 'other', repeat('x', 500));

  -- Reporter account deleted: report stays, reporter becomes NULL.
  INSERT INTO auth.users (id, email, email_confirmed_at, created_at)
  VALUES ('00000000-0000-0000-0000-000000091312', 'gone-1312@example.com', now() - interval '30 days', now() - interval '30 days');
  INSERT INTO public.listing_reports (id, provider_id, reporter_user_id, reason)
  VALUES ('30000000-0000-0000-0000-000000001312', v_food, '00000000-0000-0000-0000-000000091312', 'fake_or_scam');
  DELETE FROM auth.users WHERE id = '00000000-0000-0000-0000-000000091312';
  PERFORM pg_temp.expect(
    'SELECT 1 FROM public.listing_reports WHERE id = ''30000000-0000-0000-0000-000000001312'' AND reporter_user_id IS NULL',
    1, 'reporter delete sets reporter_user_id NULL');

  -- Listing deleted: its reports go too.
  INSERT INTO public.providers (provider_id, provider_name, listing_type, address_city)
  VALUES ('10000000-0000-0000-0000-000000009312', 'Doomed 1312', 'food', 'Berlin');
  INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason)
  VALUES ('10000000-0000-0000-0000-000000009312', v_a, 'wrong_info');
  DELETE FROM public.providers WHERE provider_id = '10000000-0000-0000-0000-000000009312';
  PERFORM pg_temp.expect(
    'SELECT 1 FROM public.listing_reports WHERE provider_id = ''10000000-0000-0000-0000-000000009312''', 0,
    'listing delete cascades');

  DELETE FROM public.listing_reports;
  RAISE NOTICE '#1312 AC1 table checks: all passed';
END $$;

-- AC2 + AC3: report_listing is the only create path; it refuses bad input and cannot set status, closer or reporter.
DO $$
DECLARE
  v_food constant uuid := '10000000-0000-0000-0000-000000001312';
  v_cs constant uuid := '10000000-0000-0000-0000-000000002312';
  v_pending constant uuid := '10000000-0000-0000-0000-000000003312';
  v_store constant uuid := '10000000-0000-0000-0000-000000004312';
  v_a constant uuid := '00000000-0000-0000-0000-000000011312';
  v_b constant uuid := '00000000-0000-0000-0000-000000021312';
  v_row public.listing_reports;
BEGIN
  -- Exactly one report_listing, with exactly these inputs: nothing to pass a status, closer or reporter through.
  IF (SELECT array_agg(oid::regprocedure::text) FROM pg_proc
       WHERE proname = 'report_listing' AND pronamespace = 'public'::regnamespace)
     IS DISTINCT FROM ARRAY['report_listing(text,uuid,text,text)'] THEN
    RAISE EXCEPTION '#1312 check failed: expected exactly public.report_listing(text,uuid,text,text)';
  END IF;

  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, NULL)', 'provider', v_food, 'wrong_info'),
    '42501', '%', 'anon cannot call report_listing');
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reason) VALUES (%L, %L)', v_food, 'wrong_info'),
    '42501', '%', 'anon direct INSERT refused');

  PERFORM pg_temp.as_user(v_a);
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason) VALUES (%L, %L, %L)',
    v_food, v_a, 'wrong_info'), '42501', '%', 'user direct INSERT refused');
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reason, status, closed_at, closed_by) VALUES (%L, %L, %L, now(), %L)',
    v_food, 'wrong_info', 'handled', v_a), '42501', '%', 'user direct INSERT with status refused');
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, NULL)', 'provider', gen_random_uuid(),
    'wrong_info'), 'P0002', '%listing not found%', 'unknown listing refused');
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, NULL)', 'provider', v_pending,
    'wrong_info'), 'P0002', '%listing not found%', 'unpublished listing refused');
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, NULL)', 'community_service', v_food,
    'wrong_info'), 'P0002', '%listing not found%', 'food listing reported as community service refused');
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, NULL)', 'provider', v_cs,
    'wrong_info'), 'P0002', '%listing not found%', 'community service reported as provider refused');
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, NULL)', 'bakery', v_food,
    'wrong_info'), '22023', '%listing type%', 'unknown listing type refused');
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, NULL)', 'provider', v_food, 'spam'),
    '22023', '%reason%', 'bad reason refused');
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, NULL)', 'provider', v_food, NULL),
    '22023', '%reason%', 'null reason refused');
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, %L)', 'provider', v_food,
    'wrong_info', repeat('x', 501)), '22023', '%note%500%', 'too-long note refused');
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, NULL)', 'provider', v_food, 'other'),
    '22023', '%note%required%', 'other without note refused');
  PERFORM pg_temp.expect_error(format('SELECT public.report_listing(%L, %L, %L, %L)', 'provider', v_food, 'other',
    E' \n '), '22023', '%note%required%', 'other with blank note refused');
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect('SELECT 1 FROM public.listing_reports', 0, 'refused calls stored nothing');

  -- Accepted: every reason, both listing types, food and store count as provider.
  PERFORM pg_temp.as_user(v_a);
  PERFORM pg_temp.expect_report('provider', v_food, 'halal_alcohol', NULL, 'ok', 'food report accepted');
  PERFORM pg_temp.expect_report('provider', v_store, 'halal_pork', '  ', 'ok', 'store report accepted');
  PERFORM pg_temp.expect_report('community_service', v_cs, 'other', repeat('y', 500), 'ok',
    'community service report with 500-char note accepted');
  PERFORM pg_temp.as_postgres();
  SELECT * INTO v_row FROM public.listing_reports WHERE provider_id = v_store;
  IF v_row.reporter_user_id IS DISTINCT FROM v_a OR v_row.status <> 'open' OR v_row.closed_at IS NOT NULL
     OR v_row.closed_by IS NOT NULL OR v_row.note IS NOT NULL OR v_row.reason <> 'halal_pork' THEN
    RAISE EXCEPTION '#1312 check failed: stored report wrong (blank note should be NULL): %', v_row;
  END IF;

  -- AC3 UPDATE path: the reporter cannot close, re-own or rewrite their report.
  PERFORM pg_temp.as_user(v_a);
  PERFORM pg_temp.expect_rows(format('UPDATE public.listing_reports SET status = %L WHERE provider_id = %L',
    'handled', v_food), 0, 'reporter cannot set status');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET closed_by = %L WHERE provider_id = %L',
    v_a, v_food), '42501', '%', 'reporter cannot set closed_by');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET closed_at = now() WHERE provider_id = %L',
    v_food), '42501', '%', 'reporter cannot set closed_at');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET reporter_user_id = %L WHERE provider_id = %L',
    v_b, v_food), '42501', '%', 'reporter cannot hand the report to another user');
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect(format('SELECT 1 FROM public.listing_reports WHERE provider_id = %L AND status = %L
    AND reporter_user_id = %L AND closed_at IS NULL AND closed_by IS NULL', v_food, 'open', v_a), 1,
    'report unchanged after refused updates');
  RAISE NOTICE '#1312 AC2/AC3 create-path checks: all passed';
END $$;

-- AC4 (single session): 24 h duplicate gives the same result and no row; the 6th report in 24 h gives 'limit'.
DO $$
DECLARE
  v_food constant uuid := '10000000-0000-0000-0000-000000001312';
  v_cs constant uuid := '10000000-0000-0000-0000-000000002312';
  v_b constant uuid := '00000000-0000-0000-0000-000000021312';
  v_count text := format('SELECT 1 FROM public.listing_reports WHERE reporter_user_id = %L', v_b);
BEGIN
  PERFORM pg_temp.as_user(v_b);
  PERFORM pg_temp.expect_report('provider', v_food, 'wrong_info', NULL, 'ok', 'first report');
  PERFORM pg_temp.expect_report('provider', v_food, 'wrong_info', 'now with a note', 'ok', 'duplicate within 24 h');
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect(v_count, 1, 'duplicate stored no row');

  -- Same listing, other reason, and same reason on another listing are not duplicates.
  PERFORM pg_temp.as_user(v_b);
  PERFORM pg_temp.expect_report('provider', v_food, 'fake_or_scam', NULL, 'ok', 'second report');
  PERFORM pg_temp.expect_report('community_service', v_cs, 'wrong_info', NULL, 'ok', 'third report');
  PERFORM pg_temp.expect_report('provider', v_food, 'halal_gambling', NULL, 'ok', 'fourth report');
  PERFORM pg_temp.expect_report('provider', v_food, 'haram_or_offensive', NULL, 'ok', 'fifth report');
  PERFORM pg_temp.expect_report('provider', v_food, 'halal_pork', NULL, 'limit', 'sixth report in 24 h');
  PERFORM pg_temp.expect_report('provider', v_food, 'wrong_info', NULL, 'ok', 'duplicate at the limit is still ok');
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect(v_count, 5, 'limit stored no sixth row');

  -- Rolling window: the first report ages past 24 h. Then its duplicate is a new report and a slot opens.
  ALTER TABLE public.listing_reports DISABLE TRIGGER listing_reports_guard_update;
  UPDATE public.listing_reports SET created_at = now() - interval '24 hours 1 minute'
   WHERE reporter_user_id = v_b AND reason = 'wrong_info' AND provider_id = v_food;
  ALTER TABLE public.listing_reports ENABLE TRIGGER listing_reports_guard_update;
  PERFORM pg_temp.as_user(v_b);
  PERFORM pg_temp.expect_report('provider', v_food, 'wrong_info', NULL, 'ok', 'same report after 24 h');
  PERFORM pg_temp.expect_report('provider', v_food, 'halal_pork', NULL, 'limit', 'window full again');
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect(v_count, 6, 'one new row after the window moved');
  RAISE NOTICE '#1312 AC4 limit checks (single session): all passed';
END $$;

-- AC5: reads and closing. Seed one open report each for A and B.
DELETE FROM public.listing_reports;
INSERT INTO public.listing_reports (id, provider_id, reporter_user_id, reason) VALUES
  ('20000000-0000-0000-0000-000000001312', '10000000-0000-0000-0000-000000001312',
   '00000000-0000-0000-0000-000000011312', 'wrong_info'),
  ('20000000-0000-0000-0000-000000002312', '10000000-0000-0000-0000-000000001312',
   '00000000-0000-0000-0000-000000021312', 'fake_or_scam'),
  ('20000000-0000-0000-0000-000000003312', '10000000-0000-0000-0000-000000002312',
   '00000000-0000-0000-0000-000000021312', 'halal_alcohol');

DO $$
DECLARE
  v_ra constant uuid := '20000000-0000-0000-0000-000000001312';
  v_rb constant uuid := '20000000-0000-0000-0000-000000002312';
  v_rb2 constant uuid := '20000000-0000-0000-0000-000000003312';
  v_a constant uuid := '00000000-0000-0000-0000-000000011312';
  v_b constant uuid := '00000000-0000-0000-0000-000000021312';
  v_mod constant uuid := '00000000-0000-0000-0000-000000031312';
  v_admin constant uuid := '00000000-0000-0000-0000-000000041312';
  v_meta constant uuid := '00000000-0000-0000-0000-000000051312';
  v_all constant text := 'SELECT 1 FROM public.listing_reports';
  v_row public.listing_reports;
BEGIN
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_error(v_all, '42501', '%', 'anon cannot read reports');

  PERFORM pg_temp.as_user(v_a);
  PERFORM pg_temp.expect(v_all, 1, 'user A reads only own report');
  PERFORM pg_temp.expect(format('SELECT 1 FROM public.listing_reports WHERE id = %L', v_rb), 0, 'A cannot read B''s');
  PERFORM pg_temp.as_user(v_b);
  PERFORM pg_temp.expect(v_all, 2, 'user B reads only own reports');
  PERFORM pg_temp.as_user(v_meta);
  PERFORM pg_temp.expect(v_all, 0, 'admin in JWT metadata only reads nothing');
  PERFORM pg_temp.expect_rows(format('UPDATE public.listing_reports SET status = %L WHERE id = %L', 'handled', v_ra),
    0, 'admin in JWT metadata only cannot close');
  PERFORM pg_temp.as_user(v_mod);
  PERFORM pg_temp.expect(v_all, 3, 'moderator reads all');
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect(v_all, 3, 'admin reads all');

  -- Moderator handles A's report; closer and time are the server's, not the caller's.
  PERFORM pg_temp.as_user(v_mod);
  PERFORM pg_temp.expect_rows(format('UPDATE public.listing_reports SET status = %L WHERE id = %L', 'handled', v_ra),
    1, 'moderator handles a report');
  -- Admin dismisses one of B's.
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_rows(format('UPDATE public.listing_reports SET status = %L WHERE id = %L', 'dismissed', v_rb),
    1, 'admin dismisses a report');
  PERFORM pg_temp.as_postgres();
  SELECT * INTO v_row FROM public.listing_reports WHERE id = v_ra;
  IF v_row.status <> 'handled' OR v_row.closed_by IS DISTINCT FROM v_mod OR v_row.closed_at IS DISTINCT FROM now() THEN
    RAISE EXCEPTION '#1312 check failed: handled report not stamped with moderator and now(): %', v_row;
  END IF;
  SELECT * INTO v_row FROM public.listing_reports WHERE id = v_rb;
  IF v_row.status <> 'dismissed' OR v_row.closed_by IS DISTINCT FROM v_admin THEN
    RAISE EXCEPTION '#1312 check failed: dismissed report not stamped with admin: %', v_row;
  END IF;

  -- closed_by (who closed it) is for staff only (foreman decision on PR #1386). Reporters read the rest of their row.
  PERFORM pg_temp.as_user(v_a);
  PERFORM pg_temp.expect_error('SELECT closed_by FROM public.listing_reports', '42501', '%',
    'reporter cannot read closed_by on own report');
  PERFORM pg_temp.expect_error('SELECT * FROM public.listing_reports', '42501', '%',
    'reporter SELECT * includes closed_by, so it is refused');
  PERFORM pg_temp.expect(format('SELECT id, provider_id, reporter_user_id, reason, note, status, closed_at, created_at
    FROM public.listing_reports WHERE id = %L AND status = %L', v_ra, 'handled'), 1,
    'reporter reads every other column of own report');
  PERFORM pg_temp.expect('SELECT 1 FROM public.staff_listing_reports()', 0, 'reporter gets nothing from the staff read');
  PERFORM pg_temp.as_user(v_meta);
  PERFORM pg_temp.expect('SELECT 1 FROM public.staff_listing_reports()', 0,
    'admin in JWT metadata only gets nothing from the staff read');
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_error('SELECT 1 FROM public.staff_listing_reports()', '42501', '%',
    'anon cannot call the staff read');
  PERFORM pg_temp.as_user(v_mod);
  PERFORM pg_temp.expect(format('SELECT 1 FROM public.staff_listing_reports() WHERE id = %L AND closed_by = %L',
    v_ra, v_mod), 1, 'moderator reads closed_by');
  PERFORM pg_temp.expect('SELECT 1 FROM public.staff_listing_reports()', 3, 'moderator staff read returns all');
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect(format('SELECT 1 FROM public.staff_listing_reports() WHERE id = %L AND closed_by = %L',
    v_rb, v_admin), 1, 'admin reads closed_by');
  PERFORM pg_temp.expect('SELECT 1 FROM public.staff_listing_reports()', 3, 'admin staff read returns all');

  -- Status moves only open -> dismissed | handled, once.
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET status = %L WHERE id = %L', 'open', v_ra),
    '22023', '%status%', 'closed report cannot reopen');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET status = %L WHERE id = %L', 'dismissed', v_ra),
    '22023', '%status%', 'closed report cannot change outcome');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET status = %L WHERE id = %L', 'bogus', v_rb2),
    '22023', '%status%', 'unknown status refused');
  -- Immutable for every API role, moderators and admins included.
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET reason = %L WHERE id = %L', 'other', v_rb2),
    '42501', '%', 'admin cannot change reason');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET note = %L WHERE id = %L', 'x', v_rb2),
    '42501', '%', 'admin cannot change note');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET reporter_user_id = %L WHERE id = %L',
    v_a, v_rb2), '42501', '%', 'admin cannot change reporter');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET provider_id = %L WHERE id = %L',
    '10000000-0000-0000-0000-000000001312', v_rb2), '42501', '%', 'admin cannot change listing');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET closed_by = %L WHERE id = %L',
    v_mod, v_ra), '42501', '%', 'admin cannot set closed_by');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET closed_at = now() WHERE id = %L', v_ra),
    '42501', '%', 'admin cannot set closed_at');
  -- Nobody but the retention job deletes.
  PERFORM pg_temp.expect_error(format('DELETE FROM public.listing_reports WHERE id = %L', v_rb2), '42501', '%',
    'admin cannot delete');
  PERFORM pg_temp.as_user(v_b);
  PERFORM pg_temp.expect_error(format('DELETE FROM public.listing_reports WHERE id = %L', v_rb2), '42501', '%',
    'reporter cannot delete');
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_error(format('DELETE FROM public.listing_reports WHERE id = %L', v_rb2), '42501', '%',
    'anon cannot delete');

  -- The same rules hold for writers that bypass grants (service_role, postgres): the trigger guards every UPDATE.
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET reason = %L WHERE id = %L', 'other', v_rb2),
    '42501', '%cannot change%', 'service_role cannot change reason');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET closed_at = now() - interval ''1 year''
    WHERE id = %L', v_ra), '42501', '%cannot change%', 'service_role cannot backdate closed_at');
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET reporter_user_id = %L WHERE id = %L',
    v_a, v_rb2), '42501', '%cannot change%', 'service_role cannot change reporter');
  -- Who closed it is always recorded: a close with no signed-in admin/moderator behind it is refused.
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET status = %L WHERE id = %L', 'handled', v_rb2),
    '42501', '%admin or moderator%', 'service_role without a user cannot close');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_b, 'role', 'authenticated')::text, true);
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET status = %L WHERE id = %L', 'handled', v_rb2),
    '42501', '%admin or moderator%', 'service_role acting for a non-staff user cannot close');
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect_error(format('UPDATE public.listing_reports SET status = %L WHERE id = %L', 'handled', v_rb2),
    '42501', '%admin or moderator%', 'SQL editor (postgres, no user) cannot close');

  -- INSERT path, every writer: a new report starts open with no closer, so a closed row cannot be planted.
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason, status, closed_at, closed_by)
     VALUES (%L, %L, %L, %L, now(), %L)',
    '10000000-0000-0000-0000-000000001312', v_a, 'wrong_info', 'dismissed', v_admin), '42501', '%must start open%',
    'service_role cannot insert a closed report');
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason, closed_by) VALUES (%L, %L, %L, %L)',
    '10000000-0000-0000-0000-000000001312', v_a, 'wrong_info', v_admin), '42501', '%must start open%',
    'service_role cannot insert an open report with a closer');
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason, status, closed_at) VALUES (%L, %L, %L, %L, now())',
    '10000000-0000-0000-0000-000000001312', v_a, 'wrong_info', 'handled'), '42501', '%must start open%',
    'SQL editor cannot insert a closed report');
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.listing_reports (id, provider_id, reporter_user_id, reason) VALUES (%L, %L, %L, %L)',
    '20000000-0000-0000-0000-000000009312', '10000000-0000-0000-0000-000000001312', v_a, 'wrong_info'), 1,
    'an open report with no closer still inserts');
  DELETE FROM public.listing_reports WHERE id = '20000000-0000-0000-0000-000000009312';
  RAISE NOTICE '#1312 AC5 read and close checks: all passed';
END $$;

-- AC6: grants and function settings.
DO $$
DECLARE
  v_bad text;
  v_fn regprocedure;
BEGIN
  -- No table-level privilege at all: reads are column grants, so closed_by can stay staff-only.
  SELECT string_agg(format('%s %s', r, p), ', ') INTO v_bad
    FROM unnest(ARRAY['anon', 'authenticated']) r
   CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
   WHERE has_table_privilege(r, 'public.listing_reports', p);
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '#1312 check failed: table-level privileges for API roles: %', v_bad;
  END IF;
  -- Column privileges: authenticated SELECT on every column but closed_by, UPDATE on status; nothing else.
  SELECT string_agg(format('%s %s.%s', r, c.column_name, p), ', ') INTO v_bad
    FROM unnest(ARRAY['anon', 'authenticated']) r
   CROSS JOIN unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p
   CROSS JOIN information_schema.columns c
   WHERE c.table_schema = 'public' AND c.table_name = 'listing_reports'
     AND has_column_privilege(r, 'public.listing_reports', c.column_name, p)
        <> (r = 'authenticated' AND ((p = 'SELECT' AND c.column_name <> 'closed_by')
                                     OR (p = 'UPDATE' AND c.column_name = 'status')));
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '#1312 check failed: column privileges differ from SELECT(all but closed_by) + UPDATE(status): %',
      v_bad;
  END IF;

  FOREACH v_fn IN ARRAY ARRAY['public.report_listing(text,uuid,text,text)'::regprocedure,
                              'public.staff_listing_reports()'::regprocedure] LOOP
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_fn)
       OR NOT EXISTS (SELECT 1 FROM pg_proc, unnest(proconfig) c WHERE oid = v_fn AND c LIKE 'search_path=%') THEN
      RAISE EXCEPTION '#1312 check failed: % must be SECURITY DEFINER with a pinned search_path', v_fn;
    END IF;
    IF has_function_privilege('anon', v_fn, 'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_proc, aclexplode(coalesce(proacl, acldefault('f', proowner))) a
                   WHERE oid = v_fn AND a.grantee = 0 AND a.privilege_type = 'EXECUTE')
       OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '#1312 check failed: % EXECUTE must be authenticated only (not PUBLIC, not anon)', v_fn;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_proc, unnest(proconfig) c
                  WHERE oid = 'public.listing_reports_guard_update()'::regprocedure AND c LIKE 'search_path=%') THEN
    RAISE EXCEPTION '#1312 check failed: listing_reports_guard_update must pin search_path';
  END IF;
  RAISE NOTICE '#1312 AC6 grant checks: all passed';
END $$;

-- AC7: the scheduled retention job deletes reports closed more than 6 months ago, nothing else. Runs the job's own
-- stored command, so the test covers exactly what pg_cron will run.
DO $$
DECLARE
  v_cmd text;
  v_schedule text;
BEGIN
  SELECT command, schedule INTO v_cmd, v_schedule FROM cron.job WHERE jobname = 'listing-reports-retention';
  IF v_cmd IS NULL OR (SELECT count(*) FROM cron.job WHERE jobname = 'listing-reports-retention') <> 1 THEN
    RAISE EXCEPTION '#1312 check failed: exactly one cron job listing-reports-retention expected';
  END IF;
  IF v_schedule !~ '^\d+ \d+ \* \* \*$' THEN
    RAISE EXCEPTION '#1312 check failed: retention job must run daily, schedule is %', v_schedule;
  END IF;

  DELETE FROM public.listing_reports;
  ALTER TABLE public.listing_reports DISABLE TRIGGER USER;
  INSERT INTO public.listing_reports (id, provider_id, reason, status, closed_at, created_at) VALUES
    ('40000000-0000-0000-0000-000000001312', '10000000-0000-0000-0000-000000001312', 'wrong_info', 'handled',
     now() - interval '6 months 1 day', now() - interval '7 months'),
    ('40000000-0000-0000-0000-000000002312', '10000000-0000-0000-0000-000000001312', 'wrong_info', 'dismissed',
     now() - interval '6 months' + interval '1 day', now() - interval '7 months'),
    ('40000000-0000-0000-0000-000000003312', '10000000-0000-0000-0000-000000001312', 'wrong_info', 'open',
     NULL, now() - interval '1 year'),
    ('40000000-0000-0000-0000-000000004312', '10000000-0000-0000-0000-000000001312', 'fake_or_scam', 'dismissed',
     now() - interval '6 months 1 day', now() - interval '1 year');
  ALTER TABLE public.listing_reports ENABLE TRIGGER USER;

  EXECUTE v_cmd;
  IF (SELECT string_agg(id::text, ',' ORDER BY id) FROM public.listing_reports)
     IS DISTINCT FROM '40000000-0000-0000-0000-000000002312,40000000-0000-0000-0000-000000003312' THEN
    RAISE EXCEPTION '#1312 check failed: retention kept %',
      (SELECT string_agg(id::text, ',' ORDER BY id) FROM public.listing_reports);
  END IF;
  RAISE NOTICE '#1312 AC7 retention checks: all passed';
END $$;

-- AC8: the migration's self-check must raise, not just exist. Each broken setup is rolled back by the
-- exception block. Path from git so this works from the repo root and from scripts/db.
\set m182 `cat "$(git rev-parse --show-toplevel)/supabase/migrations/182_issue1312_listing_reports.sql"`
SELECT set_config('uf1312.migration', :'m182', true) IS NOT NULL AS migration_loaded \gset

CREATE FUNCTION pg_temp.expect_guard(p_setup text, p_msg text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_setup;
    EXECUTE current_setting('uf1312.migration');
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE p_msg THEN
      RAISE EXCEPTION '#1312 check failed: guard raised the wrong error for %: %', p_setup, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1312 check failed: 182 applied without raising after: %', p_setup;
END $f$;

-- The self-check on its own (the migration repairs grants, functions and triggers before it, so a broken setup
-- only reaches the self-check branches when the self-check runs alone). Text from the marker to the end of the file.
SELECT set_config('uf1312.selfcheck',
  substr(:'m182', nullif(strpos(:'m182', '-- Self-check: the final state'), 0)), true) IS NOT NULL AS selfcheck_found \gset
\if :selfcheck_found
\else
  DO $$ BEGIN RAISE EXCEPTION '#1312 check failed: self-check marker not found in 182'; END $$;
\endif

CREATE FUNCTION pg_temp.expect_selfcheck(p_setup text, p_msg text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_setup;
    EXECUTE current_setting('uf1312.selfcheck');
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE p_msg THEN
      RAISE EXCEPTION '#1312 check failed: self-check raised the wrong error for %: %', p_setup, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1312 check failed: self-check passed after: %', p_setup;
END $f$;

DO $$
DECLARE
  v_job bigint := (SELECT jobid FROM cron.job WHERE jobname = 'listing-reports-retention');
BEGIN
  -- Whole migration: an unknown policy survives the re-run and stops it.
  PERFORM pg_temp.expect_guard(
    'CREATE POLICY "extra 1312" ON public.listing_reports FOR SELECT TO anon USING (true)',
    '#1312: unexpected listing_reports policies: extra 1312 (SELECT)%');
  PERFORM pg_temp.expect_guard(
    'CREATE POLICY "extra 1312 insert" ON public.listing_reports FOR INSERT TO authenticated WITH CHECK (true)',
    '#1312: unexpected listing_reports policies: extra 1312 insert (INSERT)%');

  -- The untouched final state passes the self-check.
  EXECUTE current_setting('uf1312.selfcheck');

  -- Each self-check branch, one broken thing at a time.
  PERFORM pg_temp.expect_selfcheck('ALTER TABLE public.listing_reports DISABLE ROW LEVEL SECURITY',
    '#1312: row level security is off%');
  PERFORM pg_temp.expect_selfcheck(
    'CREATE POLICY "extra 1312" ON public.listing_reports FOR SELECT TO anon USING (true)',
    '#1312: unexpected listing_reports policies: extra 1312 (SELECT)%');
  PERFORM pg_temp.expect_selfcheck('ALTER POLICY listing_reports_select_own_or_staff ON public.listing_reports TO anon, authenticated',
    '#1312: unexpected listing_reports policies: listing_reports_select_own_or_staff (SELECT)%');
  PERFORM pg_temp.expect_selfcheck('DROP POLICY listing_reports_staff_close ON public.listing_reports',
    '#1312: unexpected listing_reports policies: policy missing%');
  PERFORM pg_temp.expect_selfcheck('GRANT INSERT ON public.listing_reports TO authenticated',
    '#1312: listing_reports table-level privileges for API roles: authenticated INSERT%');
  PERFORM pg_temp.expect_selfcheck('GRANT SELECT ON public.listing_reports TO anon',
    '#1312: listing_reports table-level privileges for API roles: anon SELECT%');
  PERFORM pg_temp.expect_selfcheck('GRANT SELECT (closed_by) ON public.listing_reports TO authenticated',
    '#1312: listing_reports column privileges differ%authenticated closed_by.SELECT%');
  PERFORM pg_temp.expect_selfcheck('REVOKE UPDATE (status) ON public.listing_reports FROM authenticated',
    '#1312: listing_reports column privileges differ%authenticated status.UPDATE%');
  PERFORM pg_temp.expect_selfcheck('ALTER FUNCTION public.report_listing(text, uuid, text, text) RESET search_path',
    '#1312: report_listing(text,uuid,text,text) must be SECURITY DEFINER with a pinned search_path%');
  PERFORM pg_temp.expect_selfcheck('ALTER FUNCTION public.staff_listing_reports() SECURITY INVOKER',
    '#1312: staff_listing_reports() must be SECURITY DEFINER with a pinned search_path%');
  PERFORM pg_temp.expect_selfcheck('GRANT EXECUTE ON FUNCTION public.report_listing(text, uuid, text, text) TO anon',
    '#1312: report_listing(text,uuid,text,text) EXECUTE must be granted to authenticated only%');
  PERFORM pg_temp.expect_selfcheck('GRANT EXECUTE ON FUNCTION public.staff_listing_reports() TO PUBLIC',
    '#1312: staff_listing_reports() EXECUTE must be granted to authenticated only%');
  PERFORM pg_temp.expect_selfcheck('REVOKE EXECUTE ON FUNCTION public.staff_listing_reports() FROM authenticated',
    '#1312: staff_listing_reports() EXECUTE must be granted to authenticated only%');
  PERFORM pg_temp.expect_selfcheck('ALTER FUNCTION public.listing_reports_guard_update() RESET search_path',
    '#1312: listing_reports_guard_update() must pin search_path%');
  PERFORM pg_temp.expect_selfcheck('ALTER FUNCTION public.listing_reports_guard_insert() RESET search_path',
    '#1312: listing_reports_guard_insert() must pin search_path%');
  PERFORM pg_temp.expect_selfcheck('DROP TRIGGER listing_reports_guard_update ON public.listing_reports',
    '#1312: trigger listing_reports_guard_update missing or disabled%');
  PERFORM pg_temp.expect_selfcheck('DROP TRIGGER listing_reports_guard_insert ON public.listing_reports',
    '#1312: trigger listing_reports_guard_insert missing or disabled%');
  PERFORM pg_temp.expect_selfcheck('ALTER TABLE public.listing_reports DISABLE TRIGGER listing_reports_guard_insert',
    '#1312: trigger listing_reports_guard_insert missing or disabled%');
  PERFORM pg_temp.expect_selfcheck(format('SELECT cron.unschedule(%s)', v_job),
    '#1312: pg_cron or the listing-reports-retention job is missing%');
  PERFORM pg_temp.expect_selfcheck(format('SELECT cron.alter_job(%s, command := %L)', v_job,
    'DELETE FROM public.listing_reports'), '#1312: pg_cron or the listing-reports-retention job is missing%');
  PERFORM pg_temp.expect_selfcheck(format('SELECT cron.alter_job(%s, schedule := %L)', v_job, '17 3 * * 1'),
    '#1312: pg_cron or the listing-reports-retention job is missing%');
  PERFORM pg_temp.expect_selfcheck(format('SELECT cron.alter_job(%s, active := false)', v_job),
    '#1312: pg_cron or the listing-reports-retention job is missing%');
  RAISE NOTICE '#1312 AC8 migration self-check guards: all passed';
END $$;

ROLLBACK;
