-- #1389: only eligible accounts can report a listing. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-listing-report-eligibility-1389.sql
-- Eligible = the badge endorsement rule of 171: auth.users email_confirmed_at set, created_at at least 7 days ago,
-- not banned, not soft-deleted. Real auth.users rows, real roles (authenticated through report_listing, service_role
-- and postgres directly). Migrations 182 and 183 are applied inside this transaction (183 twice: hand-applied, so a
-- re-run must not error).
\set ON_ERROR_STOP on

SELECT (:'HOST' IN ('127.0.0.1', 'localhost', '::1') OR :'HOST' LIKE '/%')
       AND coalesce(inet_server_addr() <<= ANY (ARRAY['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12',
                                                     '192.168.0.0/16', '::1/128']::inet[]), true)
       AS is_local_db \gset
\if :is_local_db
\else
  DO $$ BEGIN RAISE EXCEPTION '#1389 test refused: not a local DB (loopback host required)'; END $$;
\endif

BEGIN;

\ir ../../supabase/migrations/182_issue1312_listing_reports.sql
\ir ../../supabase/migrations/183_issue1389_report_eligibility.sql
\ir ../../supabase/migrations/183_issue1389_report_eligibility.sql

-- Accounts (ids end in 1389): 1 eligible (exactly 7 days, confirmed), 2 unconfirmed email (old), 3 confirmed but
-- 6 days old, 4 banned until tomorrow, 5 soft-deleted, 6 ban expired yesterday (eligible), 7 eligible (limit checks).
INSERT INTO auth.users (id, email, email_confirmed_at, created_at, banned_until, deleted_at)
SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1389', 12, '0'))::uuid, format('u%s-1389@example.com', n),
       CASE WHEN n = 2 THEN NULL ELSE now() - interval '30 days' END,
       CASE WHEN n = 3 THEN now() - interval '6 days' WHEN n IN (1, 7) THEN now() - interval '7 days'
            ELSE now() - interval '30 days' END,
       CASE WHEN n = 4 THEN now() + interval '1 day' WHEN n = 6 THEN now() - interval '1 day' END,
       CASE WHEN n = 5 THEN now() - interval '1 day' END
  FROM generate_series(1, 7) n;

INSERT INTO public.providers (provider_id, provider_name, listing_type, review_status, address_city) VALUES
  ('10000000-0000-0000-0000-000000001389', 'Food 1389', 'food', 'approved', 'Berlin');

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $f$;
CREATE FUNCTION pg_temp.as_service() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  PERFORM set_config('role', 'service_role', true);
END $f$;
CREATE FUNCTION pg_temp.as_postgres() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('role', 'postgres', true);
END $f$;
-- The statement must fail with this SQLSTATE and a message LIKE p_msg. Anything else, success included, fails.
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_state text, p_msg text, p_what text) RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state OR SQLERRM NOT LIKE p_msg THEN
      RAISE EXCEPTION '#1389 check failed: % : expected % "%", got % "%"', p_what, p_state, p_msg, SQLSTATE, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1389 check failed: % : statement succeeded (as %)', p_what, current_user;
END $f$;
CREATE FUNCTION pg_temp.expect_report(p_reason text, p_result text, p_what text) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
  SELECT public.report_listing('provider', '10000000-0000-0000-0000-000000001389', p_reason, NULL) INTO v;
  IF v IS DISTINCT FROM p_result THEN
    RAISE EXCEPTION '#1389 check failed: % : expected %, got %', p_what, p_result, coalesce(v, 'NULL');
  END IF;
END $f$;
-- Rows for one reporter (as postgres, so RLS does not hide any).
CREATE FUNCTION pg_temp.rows_of(p_uid uuid) RETURNS bigint LANGUAGE sql AS $f$
  SELECT count(*) FROM public.listing_reports WHERE reporter_user_id = p_uid;
$f$;
GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid), pg_temp.as_service(), pg_temp.as_postgres(),
  pg_temp.expect_error(text, text, text, text), pg_temp.expect_report(text, text, text)
  TO authenticated, service_role;

-- AC1 + AC3: report_listing, as each account.
DO $$
DECLARE
  v_uid uuid;
  v_n int;
  v_what text;
  v_call constant text := $q$SELECT public.report_listing('provider', '10000000-0000-0000-0000-000000001389',
                                                         'wrong_info', NULL)$q$;
BEGIN
  FOR v_n, v_what IN VALUES (2, 'unconfirmed email'), (3, 'confirmed but 6 days old'), (4, 'banned'),
                            (5, 'soft-deleted') LOOP
    v_uid := format('00000000-0000-0000-0000-%s', lpad(v_n || '1389', 12, '0'))::uuid;
    PERFORM pg_temp.as_user(v_uid);
    PERFORM pg_temp.expect_error(v_call, 'UF001', '%not eligible to report%', v_what || ' refused by report_listing');
    PERFORM pg_temp.as_postgres();
    IF pg_temp.rows_of(v_uid) <> 0 THEN
      RAISE EXCEPTION '#1389 check failed: % : a report row was created', v_what;
    END IF;
  END LOOP;

  FOR v_n, v_what IN VALUES (1, '7 days old and confirmed'), (6, 'ban expired') LOOP
    v_uid := format('00000000-0000-0000-0000-%s', lpad(v_n || '1389', 12, '0'))::uuid;
    PERFORM pg_temp.as_user(v_uid);
    PERFORM pg_temp.expect_report('wrong_info', 'ok', v_what || ' allowed');
    PERFORM pg_temp.as_postgres();
    IF pg_temp.rows_of(v_uid) <> 1 THEN
      RAISE EXCEPTION '#1389 check failed: % : expected 1 report row', v_what;
    END IF;
  END LOOP;
  RAISE NOTICE '#1389 report_listing eligibility checks: all passed';
END $$;

-- The hint is neutral: a banned account is not told to verify its email. SQLSTATE stays UF001.
DO $$
DECLARE
  v_state text;
  v_hint text;
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-000000041389');
  BEGIN
    PERFORM public.report_listing('provider', '10000000-0000-0000-0000-000000001389', 'wrong_info', NULL);
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
  END;
  PERFORM pg_temp.as_postgres();
  IF v_state IS DISTINCT FROM 'UF001' OR v_hint IS DISTINCT FROM 'Your account can''t report listings yet.' THEN
    RAISE EXCEPTION '#1389 check failed: banned refusal is % with hint "%"', v_state, v_hint;
  END IF;
  RAISE NOTICE '#1389 neutral hint: passed';
END $$;

-- AC1 + AC3: direct inserts by writers that bypass grants (service_role, the SQL editor as postgres).
DO $$
DECLARE
  v_ins constant text := $q$INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason)
                            VALUES ('10000000-0000-0000-0000-000000001389', %s, 'fake_or_scam')$q$;
  v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['service_role', 'postgres'] LOOP
    IF v_role = 'service_role' THEN PERFORM pg_temp.as_service(); ELSE PERFORM pg_temp.as_postgres(); END IF;
    PERFORM pg_temp.expect_error(format(v_ins, quote_literal('00000000-0000-0000-0000-000000021389')), 'UF001',
      '%not eligible to report%', v_role || ' insert for an unconfirmed reporter refused');
    PERFORM pg_temp.expect_error(format(v_ins, quote_literal('00000000-0000-0000-0000-000000031389')), 'UF001',
      '%not eligible to report%', v_role || ' insert for a 6-day-old reporter refused');
    PERFORM pg_temp.expect_error(format(v_ins, quote_literal('00000000-0000-0000-0000-000000041389')), 'UF001',
      '%not eligible to report%', v_role || ' insert for a banned reporter refused');
    PERFORM pg_temp.expect_error(format(v_ins, quote_literal('00000000-0000-0000-0000-000000051389')), 'UF001',
      '%not eligible to report%', v_role || ' insert for a soft-deleted reporter refused');
    PERFORM pg_temp.expect_error(format(v_ins, 'NULL'), 'UF001', '%not eligible to report%',
      v_role || ' insert with a NULL reporter refused');
    PERFORM pg_temp.expect_error(format(v_ins, quote_literal(gen_random_uuid())), 'UF001', '%not eligible to report%',
      v_role || ' insert for an unknown reporter refused (UF001, not an FK error)');
  END LOOP;
  PERFORM pg_temp.as_service();
  EXECUTE format(v_ins, quote_literal('00000000-0000-0000-0000-000000011389'));
  PERFORM pg_temp.as_postgres();
  IF (SELECT count(*) FROM public.listing_reports) <> 3 THEN
    RAISE EXCEPTION '#1389 check failed: expected 3 rows (2 from report_listing, 1 eligible service_role insert), got %',
      (SELECT count(*) FROM public.listing_reports);
  END IF;
  RAISE NOTICE '#1389 direct insert eligibility checks: all passed';
END $$;

-- AC2: duplicate and daily limit still work for eligible accounts; an ineligible account never gets 'ok' or 'limit'.
DO $$
DECLARE
  v_ok constant uuid := '00000000-0000-0000-0000-000000071389';
  v_banned constant uuid := '00000000-0000-0000-0000-000000041389';
  v_call constant text := $q$SELECT public.report_listing('provider', '10000000-0000-0000-0000-000000001389', %L, NULL)$q$;
BEGIN
  PERFORM pg_temp.as_user(v_ok);
  PERFORM pg_temp.expect_report('wrong_info', 'ok', 'eligible first report');
  PERFORM pg_temp.expect_report('wrong_info', 'ok', 'eligible duplicate within 24 h');
  PERFORM pg_temp.expect_report('fake_or_scam', 'ok', 'eligible second report');
  PERFORM pg_temp.expect_report('halal_alcohol', 'ok', 'eligible third report');
  PERFORM pg_temp.expect_report('halal_pork', 'ok', 'eligible fourth report');
  PERFORM pg_temp.expect_report('halal_gambling', 'ok', 'eligible fifth report');
  PERFORM pg_temp.expect_report('haram_or_offensive', 'limit', 'eligible sixth report in 24 h');
  PERFORM pg_temp.as_postgres();
  IF pg_temp.rows_of(v_ok) <> 5 THEN
    RAISE EXCEPTION '#1389 check failed: eligible reporter should have 5 rows, has %', pg_temp.rows_of(v_ok);
  END IF;

  -- Banned after reporting: five reports from before the ban are in the window (planted with triggers off).
  ALTER TABLE public.listing_reports DISABLE TRIGGER USER;
  INSERT INTO public.listing_reports (provider_id, reporter_user_id, reason)
  SELECT '10000000-0000-0000-0000-000000001389', v_banned, r
    FROM unnest(ARRAY['wrong_info', 'fake_or_scam', 'halal_alcohol', 'halal_pork', 'halal_gambling']) r;
  ALTER TABLE public.listing_reports ENABLE TRIGGER USER;
  PERFORM pg_temp.as_user(v_banned);
  PERFORM pg_temp.expect_error(format(v_call, 'wrong_info'), 'UF001', '%not eligible to report%',
    'ineligible duplicate gets UF001, not ok');
  PERFORM pg_temp.expect_error(format(v_call, 'haram_or_offensive'), 'UF001', '%not eligible to report%',
    'ineligible at the limit gets UF001, not limit');
  PERFORM pg_temp.as_postgres();
  RAISE NOTICE '#1389 duplicate and limit checks: all passed';
END $$;

-- AC4: function settings, grants, trigger.
DO $$
DECLARE
  v_fn regprocedure;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY['public.listing_report_reporter_check(uuid)'::regprocedure,
                              'public.listing_reports_guard_reporter()'::regprocedure] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = v_fn AND prosecdef AND proconfig @> ARRAY['search_path=""']) THEN
      RAISE EXCEPTION '#1389 check failed: % must be SECURITY DEFINER with an empty search_path', v_fn;
    END IF;
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE')
       OR EXISTS (SELECT 1 FROM pg_proc, aclexplode(coalesce(proacl, acldefault('f', proowner))) a
                   WHERE oid = v_fn AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') THEN
      RAISE EXCEPTION '#1389 check failed: % is executable by PUBLIC, anon or authenticated', v_fn;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.listing_reports'::regclass
                  AND tgname = 'listing_reports_guard_reporter' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '#1389 check failed: trigger listing_reports_guard_reporter missing or disabled';
  END IF;
  RAISE NOTICE '#1389 function and trigger settings: all passed';
END $$;

-- Same rule as badge endorsements: 183's condition must equal 171's guard_badge_confirmation_eligibility, with the
-- user id normalised. A change to one copy only fails here.
CREATE FUNCTION pg_temp.rule_of(p_fn regprocedure, p_id text) RETURNS text LANGUAGE sql AS $f$
  SELECT replace(regexp_replace(substring(pg_get_functiondef(p_fn) FROM 'FROM auth\.users u(.*?)\) THEN'),
                                '\s+', ' ', 'g'), p_id, '<uid>');
$f$;
CREATE FUNCTION pg_temp.assert_same_rule() RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  v_171 text := pg_temp.rule_of('public.guard_badge_confirmation_eligibility()', 'NEW.user_id');
  v_183 text := pg_temp.rule_of('public.listing_report_reporter_check(uuid)', 'p_user_id');
BEGIN
  IF v_171 IS NULL OR v_183 IS NULL OR v_171 NOT LIKE '%<uid>%' OR v_171 <> v_183 THEN
    RAISE EXCEPTION '#1389 check failed: eligibility rule differs between 171 and 183: 171 [%] 183 [%]', v_171, v_183;
  END IF;
END $f$;
DO $$
DECLARE
  v_fn text;
BEGIN
  PERFORM pg_temp.assert_same_rule();
  -- Red proof, each copy changed alone (rolled back by the exception block).
  FOREACH v_fn IN ARRAY ARRAY['public.guard_badge_confirmation_eligibility()',
                              'public.listing_report_reporter_check(uuid)'] LOOP
    BEGIN
      EXECUTE replace(pg_get_functiondef(v_fn::regprocedure), '''7 days''', '''8 days''');
      PERFORM pg_temp.assert_same_rule();
      RAISE EXCEPTION 'drift not caught';
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE '#1389 check failed: eligibility rule differs%' THEN
        RAISE EXCEPTION '#1389 check failed: changing only % was not caught (%)', v_fn, SQLERRM;
      END IF;
    END;
  END LOOP;
  RAISE NOTICE '#1389 same rule as 171: all passed';
END $$;

-- AC4: the 1312 verification file (with its new #1389 rows) shows ok = t on every row.
CREATE TEMP TABLE verify_1312 (check_name text, ok boolean);
\set verify_sql `cat "$(git rev-parse --show-toplevel)/scripts/db/verify-1312-listing-reports.sql"`
SELECT set_config('uf1389.verify', :'verify_sql', true) IS NOT NULL AS verify_loaded \gset
DO $$
DECLARE
  v_bad text;
BEGIN
  EXECUTE 'INSERT INTO verify_1312 ' || rtrim(btrim(current_setting('uf1389.verify')), ';');
  IF NOT EXISTS (SELECT 1 FROM verify_1312 WHERE check_name LIKE '%#1389%') THEN
    RAISE EXCEPTION '#1389 check failed: verify-1312-listing-reports.sql has no #1389 row';
  END IF;
  SELECT string_agg(check_name, '; ') INTO v_bad FROM verify_1312 WHERE ok IS NOT TRUE;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '#1389 check failed: verify rows not ok: %', v_bad;
  END IF;
  RAISE NOTICE '#1389 verify file: all rows ok';
END $$;

-- AC4: 183's self-check raises when its guard is broken. Text from the marker to the end of the file.
\set m183 `cat "$(git rev-parse --show-toplevel)/supabase/migrations/183_issue1389_report_eligibility.sql"`
SELECT set_config('uf1389.selfcheck',
  substr(:'m183', nullif(strpos(:'m183', '-- Self-check: the final state'), 0)), true) IS NOT NULL AS selfcheck_found \gset
\if :selfcheck_found
\else
  DO $$ BEGIN RAISE EXCEPTION '#1389 check failed: self-check marker not found in 183'; END $$;
\endif
CREATE FUNCTION pg_temp.expect_selfcheck(p_setup text, p_msg text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_setup;
    EXECUTE current_setting('uf1389.selfcheck');
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE p_msg THEN
      RAISE EXCEPTION '#1389 check failed: self-check raised the wrong error for %: %', p_setup, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1389 check failed: self-check passed after: %', p_setup;
END $f$;
SELECT set_config('uf1389.report_listing_def',
  pg_get_functiondef('public.report_listing(text,uuid,text,text)'::regprocedure), true) IS NOT NULL AS def_loaded \gset
DO $$
BEGIN
  EXECUTE current_setting('uf1389.selfcheck');
  PERFORM pg_temp.expect_selfcheck('ALTER TABLE public.listing_reports DISABLE TRIGGER listing_reports_guard_reporter',
    '#1389: trigger listing_reports_guard_reporter missing or disabled%');
  PERFORM pg_temp.expect_selfcheck('GRANT EXECUTE ON FUNCTION public.listing_report_reporter_check(uuid) TO authenticated',
    '#1389: public.listing_report_reporter_check(uuid) can be executed by PUBLIC, anon or authenticated%');
  PERFORM pg_temp.expect_selfcheck('ALTER FUNCTION public.listing_reports_guard_reporter() RESET search_path',
    '#1389: public.listing_reports_guard_reporter() must be SECURITY DEFINER%');
  PERFORM pg_temp.expect_selfcheck(
    $s$CREATE OR REPLACE FUNCTION public.report_listing(p_listing_type text, p_listing_id uuid, p_reason text, p_note text)
       RETURNS text LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS 'SELECT ''ok''::text'$s$,
    '#1389: report_listing does not check the reporter%');
  -- Text present but not a live statement before 'ok': commented out, or moved below the duplicate / limit answers.
  PERFORM pg_temp.expect_selfcheck(replace(current_setting('uf1389.report_listing_def'),
    E'\n  PERFORM public.listing_report_reporter_check(v_uid);',
    E'\n  -- PERFORM public.listing_report_reporter_check(v_uid);'), '#1389: report_listing does not check the reporter%');
  PERFORM pg_temp.expect_selfcheck(replace(replace(current_setting('uf1389.report_listing_def'),
    E'\n  PERFORM public.listing_report_reporter_check(v_uid);', ''),
    E'\n  INSERT INTO public.listing_reports', E'\n  PERFORM public.listing_report_reporter_check(v_uid);\n  INSERT INTO public.listing_reports'),
    '#1389: report_listing does not check the reporter%');
  RAISE NOTICE '#1389 migration self-check guards: all passed';
END $$;

-- AC5: the rollback file restores 182's behaviour (last: it removes what the checks above need).
\ir rollback-1389-report-eligibility.sql
\ir rollback-1389-report-eligibility.sql
DO $$
BEGIN
  IF to_regprocedure('public.listing_report_reporter_check(uuid)') IS NOT NULL
     OR to_regprocedure('public.listing_reports_guard_reporter()') IS NOT NULL
     OR EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'listing_reports_guard_reporter') THEN
    RAISE EXCEPTION '#1389 check failed: rollback left a #1389 function or trigger';
  END IF;
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-000000021389');
  PERFORM pg_temp.expect_report('wrong_info', 'ok', 'after rollback an unconfirmed account can report again (182)');
  PERFORM pg_temp.as_postgres();
  IF NOT has_function_privilege('authenticated', 'public.report_listing(text,uuid,text,text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.report_listing(text,uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION '#1389 check failed: rollback changed report_listing grants';
  END IF;
  RAISE NOTICE '#1389 rollback checks: all passed';
END $$;

ROLLBACK;
