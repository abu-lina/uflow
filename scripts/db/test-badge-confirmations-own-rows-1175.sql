-- #1175: badge_confirmations rows (who confirmed which badge) are readable only by their own user. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-badge-confirmations-own-rows-1175.sql
-- Anon reads no rows, a signed-in user reads only their own, counts stay public on provider_badges, endorse and withdraw
-- still work, service_role still reads every row. Fails if a later migration re-opens SELECT to anon or to other users.
\set ON_ERROR_STOP on

-- Refuse anything but the local stack before touching the DB (same check as test-provider-badges-write-policy-1116.sql).
SELECT (:'HOST' IN ('127.0.0.1', 'localhost', '::1') OR :'HOST' LIKE '/%')
       AND coalesce(inet_server_addr() <<= ANY (ARRAY['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12',
                                                     '192.168.0.0/16', '::1/128']::inet[]), true)
       AS is_local_db \gset
\if :is_local_db
\else
  DO $$ BEGIN RAISE EXCEPTION '#1175 test refused: not a local DB (loopback host required)'; END $$;
\endif

BEGIN;

-- #1152 eligibility guard and claim recount, so endorsements below behave as on UAT and prod.
\ir ../../supabase/migrations/171_issue1152_endorse_eligibility_and_claim_recount.sql
-- AC6: every policy that grants SELECT on badge_confirmations is for authenticated and limited to the caller's rows.
-- Catches a later policy the behaviour checks below do not model (another name, an ALL policy, a TO anon policy).
CREATE FUNCTION pg_temp.check_select_policies(p_label text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE bad text;
BEGIN
  SELECT string_agg(format('%s (%s, %s, %s)', policyname, cmd, roles, qual), '; ') INTO bad FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'badge_confirmations' AND cmd IN ('SELECT', 'ALL')
     AND (roles <> '{authenticated}' OR qual IS DISTINCT FROM '(user_id = ( SELECT auth.uid() AS uid))');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION '#1175 check failed (%): badge_confirmations SELECT open beyond own rows: %', p_label, bad;
  END IF;
END $f$;

-- On a DB migrated past 174 (CI), check before re-applying it: re-running 174 would hide a later migration that
-- rewrote its policy in place. The shared local DB may not have 174 yet; then only the post-apply check runs.
SELECT EXISTS (SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '174') AS has_174 \gset
\if :has_174
  SELECT pg_temp.check_select_policies('migrated DB');
\endif

-- Migration 174 under test; hand-applied on UAT and prod, so a re-run must not error. 169 is re-run by the 1150
-- test and stops on unknown badge_confirmations policies, so it must accept the one 174 creates.
\ir ../../supabase/migrations/174_issue1175_badge_confirmations_own_rows.sql
\ir ../../supabase/migrations/174_issue1175_badge_confirmations_own_rows.sql
\ir ../../supabase/migrations/169_issue1150_badge_confirmation_count.sql

-- u1 listing creator, u2 and u3 endorsers with stored confirmations, u4 endorses and withdraws. Ids end in 1175.
INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1175', 12, '0'))::uuid, format('u%s-1175@example.com', n), '{}'
  FROM generate_series(1, 4) n
ON CONFLICT (id) DO NOTHING;
-- #1152: endorsers must have a verified email and an account at least 7 days old.
UPDATE auth.users SET email_confirmed_at = now(), created_at = now() - interval '30 days' WHERE email LIKE 'u%-1175@example.com';
INSERT INTO public.users (user_id, email)
SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1175', 12, '0'))::uuid, format('u%s-1175@example.com', n)
  FROM generate_series(1, 4) n
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id, muslim_owned)
VALUES ('10000000-0000-0000-0000-000000001175', 'Listing 1175', 'food', '00000000-0000-0000-0000-000000011175', NULL, false);
INSERT INTO public.provider_badges (id, provider_id, badge_type_id)
SELECT '20000000-0000-0000-0000-000000001175', '10000000-0000-0000-0000-000000001175', id
  FROM public.badge_types WHERE badge_key = 'HALAL';
INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES
  ('20000000-0000-0000-0000-000000001175', '00000000-0000-0000-0000-000000021175'),
  ('20000000-0000-0000-0000-000000001175', '00000000-0000-0000-0000-000000031175');
DO $$ BEGIN
  IF (SELECT confirmation_count FROM public.provider_badges WHERE id = '20000000-0000-0000-0000-000000001175')
     IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION '#1175 test setup failed: no HALAL badge_types row, or the count trigger did not run';
  END IF;
END $$;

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

-- Row count of a query, as the current role.
CREATE FUNCTION pg_temp.row_count(p_sql text) RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE v bigint;
BEGIN
  EXECUTE format('SELECT count(*) FROM (%s) q', p_sql) INTO v;
  RETURN v;
END $f$;

CREATE FUNCTION pg_temp.expect(p_sql text, p_rows bigint, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v bigint := pg_temp.row_count(p_sql);
BEGIN
  IF v <> p_rows THEN
    RAISE EXCEPTION '#1175 check failed: % : expected % row(s), got % (as %): %', p_what, p_rows, v,
      current_setting('request.jwt.claims', true), p_sql;
  END IF;
END $f$;

-- Rows touched by a write (RLS hides rows from DELETE, so a rejected delete touches 0 rows).
CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int, p_what text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v = ROW_COUNT;
  IF v <> p_rows THEN
    RAISE EXCEPTION '#1175 check failed: % : expected % row(s), got % (as %): %', p_what, p_rows, v,
      current_setting('request.jwt.claims', true), p_sql;
  END IF;
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid), pg_temp.as_anon(), pg_temp.row_count(text), pg_temp.expect(text, bigint, text),
  pg_temp.expect_rows(text, int, text) TO anon, authenticated, service_role;

DO $$
DECLARE
  v_badge constant uuid := '20000000-0000-0000-0000-000000001175';
  v_u2 constant uuid := '00000000-0000-0000-0000-000000021175';
  v_u3 constant uuid := '00000000-0000-0000-0000-000000031175';
  v_u4 constant uuid := '00000000-0000-0000-0000-000000041175';
  v_count constant text := format(
    'SELECT 1 FROM public.provider_badges WHERE id = %L AND confirmation_count = %%s', v_badge);
BEGIN
  -- AC1: the public key with no session reads no confirmation rows at all.
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect('SELECT 1 FROM public.badge_confirmations', 0, 'anon reads no rows');

  -- AC2: a signed-in user reads only their own rows; asking for someone else's returns nothing.
  PERFORM pg_temp.as_user(v_u2);
  PERFORM pg_temp.expect(format('SELECT 1 FROM public.badge_confirmations WHERE user_id = %L', v_u2), 1,
    'u2 reads own row');
  PERFORM pg_temp.expect(format('SELECT 1 FROM public.badge_confirmations WHERE user_id = %L', v_u3), 0,
    'u2 reads u3 row');
  PERFORM pg_temp.expect(format('SELECT 1 FROM public.badge_confirmations WHERE provider_badge_id = %L', v_badge), 1,
    'u2 lists the badge confirmations');
  PERFORM pg_temp.as_user(v_u4);
  PERFORM pg_temp.expect('SELECT 1 FROM public.badge_confirmations', 0, 'u4 (no confirmations) reads no rows');

  -- AC3: counts stay public, and the useMyBadgeConfirmations query shape still returns the viewer's own badge.
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect(format(v_count, 2), 1, 'anon reads the count');
  PERFORM pg_temp.as_user(v_u4);
  PERFORM pg_temp.expect(format(v_count, 2), 1, 'signed-in reads the count');
  PERFORM pg_temp.as_user(v_u3);
  PERFORM pg_temp.expect(format(
    'SELECT provider_badge_id FROM public.badge_confirmations WHERE provider_badge_id IN (%L) AND user_id = %L',
    v_badge, v_u3), 1, 'own confirmed state');

  -- AC4: confirm and withdraw still work (withdraw uses DELETE ... RETURNING) and the count follows.
  PERFORM pg_temp.as_user(v_u4);
  EXECUTE format('INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (%L, %L)', v_badge, v_u4);
  PERFORM pg_temp.expect(format(v_count, 3), 1, 'count after confirm');
  PERFORM pg_temp.expect(format('SELECT 1 FROM public.badge_confirmations WHERE user_id = %L', v_u4), 1,
    'u4 sees own new row');
  -- Write paths unchanged: nobody withdraws another user's confirmation.
  PERFORM pg_temp.expect_rows(format(
    'DELETE FROM public.badge_confirmations WHERE provider_badge_id = %L AND user_id = %L RETURNING id',
    v_badge, v_u3), 0, 'u4 deletes u3 row');
  PERFORM pg_temp.expect_rows(format(
    'DELETE FROM public.badge_confirmations WHERE provider_badge_id = %L AND user_id = %L RETURNING id',
    v_badge, v_u4), 1, 'u4 withdraws own row');
  PERFORM pg_temp.expect(format(v_count, 2), 1, 'count after withdraw');

  -- AC5: no admin or moderator screen reads this table (see PR); server-side service_role still reads every row.
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.expect(format('SELECT 1 FROM public.badge_confirmations WHERE provider_badge_id = %L', v_badge), 2,
    'service_role reads all rows');
  PERFORM set_config('role', 'postgres', true);
  RAISE NOTICE '#1175 read checks: all passed';
END $$;

-- AC6, after re-applying 174.
SELECT pg_temp.check_select_policies('after 174');

-- 174's guards must raise, not just exist. The migration runs through EXECUTE so each error can be caught and matched;
-- the exception block rolls the broken setup back. Path from git so this works from the repo root and from scripts/db.
\set m174 `cat "$(git rev-parse --show-toplevel)/supabase/migrations/174_issue1175_badge_confirmations_own_rows.sql"`
SELECT set_config('uf1175.migration', :'m174', true) IS NOT NULL AS migration_loaded \gset

CREATE FUNCTION pg_temp.expect_guard(p_setup text, p_msg text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_setup;
    EXECUTE current_setting('uf1175.migration');
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE p_msg THEN
      RAISE EXCEPTION '#1175 check failed: guard raised the wrong error for %: %', p_setup, SQLERRM;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1175 check failed: 174 applied without raising after: %', p_setup;
END $f$;

DO $$
BEGIN
  PERFORM pg_temp.expect_guard(
    'CREATE POLICY "extra 1175" ON public.badge_confirmations FOR SELECT TO authenticated USING (false)',
    '#1175: unexpected badge_confirmations policies: extra 1175 (SELECT)%');
  PERFORM pg_temp.expect_guard('ALTER TABLE public.badge_confirmations DISABLE ROW LEVEL SECURITY',
    '#1175: row level security is off on public.badge_confirmations%');
  PERFORM pg_temp.expect_guard(
    'ALTER POLICY "Users can delete their own confirmations" ON public.badge_confirmations USING (true)',
    '#1175: policy "Users can delete their own confirmations" (DELETE)%');
  PERFORM pg_temp.expect_guard(
    'ALTER POLICY "Authenticated users can insert their own confirmations" ON public.badge_confirmations WITH CHECK (true)',
    '#1175: policy "Authenticated users can insert their own confirmations" (INSERT)%');
  PERFORM pg_temp.expect_guard('DROP POLICY "Users can delete their own confirmations" ON public.badge_confirmations',
    '#1175: expected exactly the INSERT, DELETE and own-row SELECT policies%');
  RAISE NOTICE '#1175 migration guard checks: all passed';
END $$;

ROLLBACK;
