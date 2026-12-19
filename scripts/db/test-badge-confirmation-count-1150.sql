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

-- u1 owner (provider_owner_id), u2 creator (user_created_id), u3..u8 endorsers. Ids end in 1150.
INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1150', 12, '0'))::uuid, format('u%s-1150@example.com', n), '{}'
  FROM generate_series(1, 8) n
ON CONFLICT (id) DO NOTHING;
-- #1152: endorsers must have a verified email and an account at least 7 days old.
UPDATE auth.users SET email_confirmed_at = now(), created_at = now() - interval '30 days' WHERE email LIKE 'u%-1150@example.com';
INSERT INTO public.users (user_id, email)
SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1150', 12, '0'))::uuid, format('u%s-1150@example.com', n)
  FROM generate_series(1, 8) n
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id, muslim_owned)
VALUES ('10000000-0000-0000-0000-000000001150', 'Owned 1150', 'food',
        '00000000-0000-0000-0000-000000021150', '00000000-0000-0000-0000-000000011150', false);
-- Second listing with no provider_owner_id (unclaimed), created by u2.
INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id, muslim_owned)
VALUES ('10000000-0000-0000-0000-000000002150', 'Unclaimed 1150', 'food',
        '00000000-0000-0000-0000-000000021150', NULL, false);
INSERT INTO public.provider_badges (id, provider_id, badge_type_id)
SELECT b.id, b.pid, t.id FROM public.badge_types t,
       (VALUES ('20000000-0000-0000-0000-000000001150'::uuid, '10000000-0000-0000-0000-000000001150'::uuid),
               ('20000000-0000-0000-0000-000000002150'::uuid, '10000000-0000-0000-0000-000000002150'::uuid)) b(id, pid)
 WHERE t.badge_key = 'HALAL';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.provider_badges WHERE provider_id IN
        ('10000000-0000-0000-0000-000000001150', '10000000-0000-0000-0000-000000002150')) <> 2 THEN
    RAISE EXCEPTION '#1150 test setup failed: no badge_types row with badge_key HALAL';
  END IF;
END $$;

-- #1152 is live wherever this runs after merge (eligibility guard, claim recount); apply it here so the checks
-- below describe the schema as it is, whatever migrations the local DB has.
\ir ../../supabase/migrations/171_issue1152_endorse_eligibility_and_claim_recount.sql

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
CREATE FUNCTION pg_temp.expect_badge(p_count int, p_trust text, p_what text,
  p_badge uuid DEFAULT '20000000-0000-0000-0000-000000001150') RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_count int; v_trust text;
BEGIN
  PERFORM set_config('role', 'postgres', true);
  SELECT confirmation_count, trust_level::text INTO v_count, v_trust FROM public.provider_badges WHERE id = p_badge;
  IF v_count IS DISTINCT FROM p_count OR v_trust IS DISTINCT FROM p_trust THEN
    RAISE EXCEPTION '#1150 check failed: %: expected count % / %, got % / %', p_what, p_count, p_trust, v_count, v_trust;
  END IF;
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid), pg_temp.as_anon(), pg_temp.u(int),
  pg_temp.expect_error(text, text, text), pg_temp.expect_rows(text, int), pg_temp.expect_badge(int, text, text, uuid)
  TO anon, authenticated, service_role;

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
    PERFORM pg_temp.expect_error(format(v_endorse, v_badge, pg_temp.u(n)), '42501', '%own listing%');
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
  -- provider_badges has no column-guard trigger: the 166/167 guards are on public.providers. Its only write guard is
  -- the 168 UPDATE policy, which the definer trigger bypasses by design (it writes only confirmation_count/updated_at).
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

  -- The definer must bypass the 168 admin-only UPDATE policy, or the count silently stops moving.
  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
                  WHERE p.oid = 'public.update_confirmation_count()'::regprocedure
                    AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] AND r.rolbypassrls) THEN
    RAISE EXCEPTION '#1150 check failed: update_confirmation_count is not a BYPASSRLS-owned definer with empty search_path';
  END IF;

  -- When anon or authenticated calls update_confirmation_count directly, they get permission denied.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_error('SELECT public.update_confirmation_count()', '42501');
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_error('SELECT public.update_confirmation_count()', '42501');

  RAISE NOTICE '#1150 endorsement checks: all passed';
END $$;

-- Unclaimed listing (provider_owner_id NULL), service role, and the known ownership-change limit (#1154).
DO $$
DECLARE
  v_badge constant uuid := '20000000-0000-0000-0000-000000002150';
  v_endorse constant text := 'INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (%L, %L)';
  v_withdraw constant text := 'DELETE FROM public.badge_confirmations WHERE provider_badge_id = %L AND user_id = %L';
BEGIN
  -- A NULL owner column does not block anyone else: a non-owner endorsement counts; the creator is still rejected.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_rows(format(v_endorse, v_badge, pg_temp.u(3)), 1);
  PERFORM pg_temp.as_user(pg_temp.u(2));
  PERFORM pg_temp.expect_error(format(v_endorse, v_badge, pg_temp.u(2)), '42501', '%own listing%');
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'unclaimed listing', v_badge);

  -- The service role inserting an owner endorsement is rejected too (the rule is in the trigger, not RLS).
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.expect_error(format(v_endorse, v_badge, pg_temp.u(2)), '42501', '%own listing%');
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'service-role owner endorsement', v_badge);

  -- Fixed by 171 (#1154): u3 endorses, then claims the listing. The claim recounts (the row stays, the count drops to
  -- 0), so withdrawing afterwards does not leave the count one too high.
  PERFORM set_config('role', 'postgres', true);
  UPDATE public.providers SET provider_owner_id = pg_temp.u(3) WHERE provider_id = '10000000-0000-0000-0000-000000002150';
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 'count after claiming', v_badge);
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_rows(format(v_withdraw, v_badge, pg_temp.u(3)), 1);
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 'withdraw after claiming', v_badge);

  -- Fixed by 171 (#1154): an old row of the former owner u3 counts again once the listing moves to u4, so deleting
  -- it lowers a count it did raise: 0 -> 1 on the transfer, back to 0 on the delete.
  PERFORM set_config('role', 'postgres', true);
  ALTER TABLE public.badge_confirmations DISABLE TRIGGER trigger_update_confirmation_count;
  INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (v_badge, pg_temp.u(3));
  ALTER TABLE public.badge_confirmations ENABLE TRIGGER trigger_update_confirmation_count;
  UPDATE public.providers SET provider_owner_id = pg_temp.u(4) WHERE provider_id = '10000000-0000-0000-0000-000000002150';
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'former owner row counts after the transfer', v_badge);
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_rows(format(v_withdraw, v_badge, pg_temp.u(3)), 1);
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 'former owner deletes old row', v_badge);

  RAISE NOTICE '#1150 unclaimed, service-role and ownership-change checks: all passed';
END $$;

-- After the recount, each badge's count equals its non-owner endorsement rows; owner rows stay in place.
-- Stored count 2 is wrong on purpose: 5 non-owner rows (u3..u7) and 2 owner rows (u1, u2) are written past the
-- trigger, so the recount crosses the threshold of 5. Running the migration twice gives the same result.
SET LOCAL role postgres;
ALTER TABLE public.badge_confirmations DISABLE TRIGGER trigger_update_confirmation_count;
INSERT INTO public.badge_confirmations (provider_badge_id, user_id)
SELECT '20000000-0000-0000-0000-000000001150', pg_temp.u(n) FROM generate_series(1, 7) n;
ALTER TABLE public.badge_confirmations ENABLE TRIGGER trigger_update_confirmation_count;
UPDATE public.provider_badges SET trust_level = 'SELF_DECLARED', confirmation_count = 2
 WHERE id = '20000000-0000-0000-0000-000000001150';

\ir ../../supabase/migrations/169_issue1150_badge_confirmation_count.sql
\ir ../../supabase/migrations/169_issue1150_badge_confirmation_count.sql

DO $$
BEGIN
  PERFORM pg_temp.expect_badge(5, 'COMMUNITY_CONFIRMED', 'recount across the threshold, run twice');
  IF (SELECT count(*) FROM public.badge_confirmations
       WHERE provider_badge_id = '20000000-0000-0000-0000-000000001150') <> 7 THEN
    RAISE EXCEPTION '#1150 check failed: the recount removed endorsement rows';
  END IF;
  RAISE NOTICE '#1150 recount checks: all passed';
END $$;

-- Deleting auth users does not error and leaves counts sane.
-- Creator u2 has an old row on badge 1: user_created_id is SET NULL and the row cascades. The SET NULL runs first and
-- recounts (u2's row now counts: 5 -> 6), then the cascade deletes it (6 -> 5). Since 171 (#1154) the count ends equal
-- to the non-owner rows (u3..u7); before it the count fell to 4.
-- Owner u1: provider_owner_id cascades, so the listing, its badges and their endorsements go with it.
DELETE FROM auth.users WHERE id = pg_temp.u(2);
DO $$
DECLARE v_count int;
BEGIN
  SELECT confirmation_count INTO v_count FROM public.provider_badges WHERE id = '20000000-0000-0000-0000-000000001150';
  IF v_count IS DISTINCT FROM 5 THEN
    RAISE EXCEPTION '#1150 check failed: deleting the creator left count %, expected 5', v_count;
  END IF;
END $$;
-- u1's old owner row is deleted first. Fixture artifact: the badge row was inserted in this same transaction, so when
-- the cascade removes u1's row after the listing but before the badge, the trigger's update makes Postgres re-check
-- provider_badges_provider_id_fkey and it fails. For a badge committed earlier the unchanged key is not re-checked:
-- with these fixtures committed first, then the delete in a new transaction, the delete succeeds (checked locally,
-- #1150). The INVOKER function before 169 decremented unconditionally and behaved the same.
DELETE FROM public.badge_confirmations
 WHERE provider_badge_id = '20000000-0000-0000-0000-000000001150' AND user_id = pg_temp.u(1);
DELETE FROM auth.users WHERE id = pg_temp.u(1);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.provider_badges WHERE id = '20000000-0000-0000-0000-000000001150')
     OR EXISTS (SELECT 1 FROM public.badge_confirmations
                 WHERE provider_badge_id = '20000000-0000-0000-0000-000000001150') THEN
    RAISE EXCEPTION '#1150 check failed: deleting the owner left the badge or its endorsements behind';
  END IF;
  RAISE NOTICE '#1150 auth user deletion checks: all passed';
END $$;

ROLLBACK;
