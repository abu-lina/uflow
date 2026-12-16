-- #1150: badge endorsements move provider_badges.confirmation_count. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-badge-confirmation-count-1150.sql
-- Signed-in non-owners endorse and withdraw; the listing owner (provider_owner_id or user_created_id) cannot endorse.
-- The count drives trust_level (threshold 5) and nobody but the trigger can call update_confirmation_count.
\set ON_ERROR_STOP on

-- Refuse anything but the local stack before touching the DB (same check as test-provider-badges-write-policy-1116.sql).
SELECT (:'HOST' IN ('127.0.0.1', 'localhost', '::1') OR :'HOST' LIKE '/%')
       AND coalesce(inet_server_addr() <<= ANY (ARRAY['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12',
                                                     '192.168.0.0/16', '::1/128']::inet[]), true)
       AS is_local_db \gset
\if :is_local_db
\else
  DO $$ BEGIN RAISE EXCEPTION '#1150 test refused: not a local DB (loopback host required)'; END $$;
\endif

BEGIN;

-- owner (provider_owner_id), creator (user_created_id), endorsers e1..e6. Ids end in 1150.
INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1150', 12, '0'))::uuid, format('u%s-1150@example.com', n), '{}'
  FROM generate_series(1, 8) n
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email)
SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1150', 12, '0'))::uuid, format('u%s-1150@example.com', n)
  FROM generate_series(1, 8) n
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id, muslim_owned)
VALUES ('10000000-0000-0000-0000-000000001150', 'Owned 1150', 'food',
        '00000000-0000-0000-0000-000000021150', '00000000-0000-0000-0000-000000011150', false);
INSERT INTO public.provider_badges (id, provider_id, badge_type_id)
SELECT '20000000-0000-0000-0000-000000001150', '10000000-0000-0000-0000-000000001150', id
  FROM public.badge_types WHERE badge_key = 'HALAL';

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $f$;

CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  PERFORM set_config('role', 'anon', true);
END $f$;

CREATE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$
  SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1150', 12, '0'))::uuid
$f$;

-- Runs p_sql and expects it to fail with p_state (a SQLSTATE); p_msg narrows it when given.
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_state text, p_msg text DEFAULT '%') RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state OR SQLERRM NOT LIKE p_msg THEN
      RAISE EXCEPTION '#1150 check failed: expected % (%), got % %: %', p_state, p_msg, SQLSTATE, SQLERRM, p_sql;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1150 check failed: not rejected: % (as %)', p_sql, current_setting('request.jwt.claims', true);
END $f$;

CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_rows int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> p_rows THEN
    RAISE EXCEPTION '#1150 check failed: expected % row(s), got %: % (as %)', p_rows, v_rows, p_sql,
      current_setting('request.jwt.claims', true);
  END IF;
END $f$;

-- Reads the badge as postgres, then hands the role back to nobody (callers set it again).
CREATE FUNCTION pg_temp.expect_badge(p_count int, p_trust text, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_count int; v_trust text;
BEGIN
  PERFORM set_config('role', 'postgres', true);
  SELECT confirmation_count, trust_level::text INTO v_count, v_trust
    FROM public.provider_badges WHERE id = '20000000-0000-0000-0000-000000001150';
  IF v_count IS DISTINCT FROM p_count OR v_trust IS DISTINCT FROM p_trust THEN
    RAISE EXCEPTION '#1150 check failed: %: expected count % / %, got % / %', p_what, p_count, p_trust, v_count, v_trust;
  END IF;
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid), pg_temp.as_anon(), pg_temp.u(int),
  pg_temp.expect_error(text, text, text), pg_temp.expect_rows(text, int), pg_temp.expect_badge(int, text, text)
  TO anon, authenticated;

DO $$
DECLARE
  v_badge constant uuid := '20000000-0000-0000-0000-000000001150';
  v_endorse constant text := 'INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (%L, %L)';
  v_withdraw constant text := 'DELETE FROM public.badge_confirmations WHERE provider_badge_id = %L AND user_id = %L';
  n int;
BEGIN
  -- When a signed-in non-owner endorses a badge, its confirmation_count goes up by one.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_rows(format(v_endorse, v_badge, pg_temp.u(3)), 1);
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'non-owner endorsement');

  -- When the same user endorses twice, the unique constraint rejects it and the count is unchanged.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_error(format(v_endorse, v_badge, pg_temp.u(3)), '23505');
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'duplicate endorsement');

  -- When that user withdraws the endorsement, the count goes down by one.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_rows(format(v_withdraw, v_badge, pg_temp.u(3)), 1);
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 'withdrawal');

  -- ... never below 0: a withdrawal on a count already at 0 stays at 0.
  PERFORM set_config('role', 'postgres', true);
  ALTER TABLE public.badge_confirmations DISABLE TRIGGER trigger_update_confirmation_count;
  INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (v_badge, pg_temp.u(3));
  ALTER TABLE public.badge_confirmations ENABLE TRIGGER trigger_update_confirmation_count;
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_rows(format(v_withdraw, v_badge, pg_temp.u(3)), 1);
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 'withdrawal at 0');

  -- When the owner endorses their own badge, the insert is rejected and the count is unchanged.
  -- Both owner columns count: provider_owner_id (u1) and user_created_id (u2).
  FOREACH n IN ARRAY ARRAY[1, 2] LOOP
    PERFORM pg_temp.as_user(pg_temp.u(n));
    PERFORM pg_temp.expect_error(format(v_endorse, v_badge, pg_temp.u(n)), '42501', '%own badge%');
  END LOOP;
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 'owner endorsement');

  -- The owner can still delete an old endorsement row, and it does not lower a count it never raised.
  PERFORM set_config('role', 'postgres', true);
  ALTER TABLE public.badge_confirmations DISABLE TRIGGER trigger_update_confirmation_count;
  INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (v_badge, pg_temp.u(1)), (v_badge, pg_temp.u(2));
  ALTER TABLE public.badge_confirmations ENABLE TRIGGER trigger_update_confirmation_count;
  PERFORM pg_temp.as_user(pg_temp.u(4));
  PERFORM pg_temp.expect_rows(format(v_endorse, v_badge, pg_temp.u(4)), 1);
  FOREACH n IN ARRAY ARRAY[1, 2] LOOP
    PERFORM pg_temp.as_user(pg_temp.u(n));
    PERFORM pg_temp.expect_rows(format(v_withdraw, v_badge, pg_temp.u(n)), 1);
  END LOOP;
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'owner deletes old row');
  PERFORM pg_temp.as_user(pg_temp.u(4));
  PERFORM pg_temp.expect_rows(format(v_withdraw, v_badge, pg_temp.u(4)), 1);

  -- A signed-out user still cannot insert an endorsement.
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_error(format(v_endorse, v_badge, pg_temp.u(3)), '42501', 'new row violates row-level security policy%');
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 'anon endorsement');

  -- When 5 non-owners have endorsed a self-declared badge, it becomes COMMUNITY_CONFIRMED;
  -- when one withdraws, it returns to SELF_DECLARED.
  FOR n IN 3..7 LOOP
    PERFORM pg_temp.as_user(pg_temp.u(n));
    PERFORM pg_temp.expect_rows(format(v_endorse, v_badge, pg_temp.u(n)), 1);
  END LOOP;
  PERFORM pg_temp.expect_badge(5, 'COMMUNITY_CONFIRMED', 'fifth endorsement');
  PERFORM pg_temp.as_user(pg_temp.u(7));
  PERFORM pg_temp.expect_rows(format(v_withdraw, v_badge, pg_temp.u(7)), 1);
  PERFORM pg_temp.expect_badge(4, 'SELF_DECLARED', 'withdrawal below threshold');

  -- When a non-admin tries to change trust_level or confirmation_count directly, it is still rejected (168 policy).
  FOREACH n IN ARRAY ARRAY[1, 3] LOOP
    PERFORM pg_temp.as_user(pg_temp.u(n));
    PERFORM pg_temp.expect_rows(format(
      'UPDATE public.provider_badges SET trust_level = ''UMMAH_FLOW_VERIFIED'' WHERE id = %L', v_badge), 0);
    PERFORM pg_temp.expect_rows(format(
      'UPDATE public.provider_badges SET confirmation_count = 99 WHERE id = %L', v_badge), 0);
  END LOOP;
  PERFORM pg_temp.expect_badge(4, 'SELF_DECLARED', 'direct writes');

  -- UMMAH_FLOW_VERIFIED is never touched by endorsements or withdrawals.
  PERFORM set_config('role', 'postgres', true);
  UPDATE public.provider_badges SET trust_level = 'UMMAH_FLOW_VERIFIED' WHERE id = v_badge;
  PERFORM pg_temp.as_user(pg_temp.u(7));
  PERFORM pg_temp.expect_rows(format(v_endorse, v_badge, pg_temp.u(7)), 1);
  PERFORM pg_temp.expect_badge(5, 'UMMAH_FLOW_VERIFIED', 'endorsement on a verified badge');
  FOR n IN 3..7 LOOP
    PERFORM pg_temp.as_user(pg_temp.u(n));
    PERFORM pg_temp.expect_rows(format(v_withdraw, v_badge, pg_temp.u(n)), 1);
  END LOOP;
  PERFORM pg_temp.expect_badge(0, 'UMMAH_FLOW_VERIFIED', 'withdrawals on a verified badge');

  -- When anon or authenticated calls update_confirmation_count directly, they get permission denied.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_error('SELECT public.update_confirmation_count()', '42501');
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_error('SELECT public.update_confirmation_count()', '42501');
  PERFORM set_config('role', 'postgres', true);
  IF has_function_privilege('anon', 'public.update_confirmation_count()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.update_confirmation_count()', 'EXECUTE') THEN
    RAISE EXCEPTION '#1150 check failed: anon or authenticated can execute update_confirmation_count';
  END IF;
  -- TRUNCATE skips RLS and the count trigger.
  IF has_table_privilege('anon', 'public.badge_confirmations', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.badge_confirmations', 'TRUNCATE') THEN
    RAISE EXCEPTION '#1150 check failed: anon or authenticated can TRUNCATE badge_confirmations';
  END IF;

  RAISE NOTICE '#1150 endorsement checks: all passed';
END $$;

-- After the recount, each badge's count equals its non-owner endorsement rows; owner rows stay in place.
-- Stored count 9 is wrong on purpose: 2 non-owner rows (u3, u4) and 2 owner rows (u1, u2) are written past the trigger.
SET LOCAL role postgres;
ALTER TABLE public.badge_confirmations DISABLE TRIGGER trigger_update_confirmation_count;
INSERT INTO public.badge_confirmations (provider_badge_id, user_id)
SELECT '20000000-0000-0000-0000-000000001150', pg_temp.u(n) FROM unnest(ARRAY[1, 2, 3, 4]) n;
ALTER TABLE public.badge_confirmations ENABLE TRIGGER trigger_update_confirmation_count;
UPDATE public.provider_badges SET trust_level = 'SELF_DECLARED', confirmation_count = 9
 WHERE id = '20000000-0000-0000-0000-000000001150';

\ir ../../supabase/migrations/169_issue1150_badge_confirmation_count.sql

DO $$
BEGIN
  PERFORM pg_temp.expect_badge(2, 'SELF_DECLARED', 'recount');
  IF (SELECT count(*) FROM public.badge_confirmations
       WHERE provider_badge_id = '20000000-0000-0000-0000-000000001150') <> 4 THEN
    RAISE EXCEPTION '#1150 check failed: the recount removed endorsement rows';
  END IF;
  RAISE NOTICE '#1150 recount checks: all passed';
END $$;

ROLLBACK;
