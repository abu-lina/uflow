-- #1152 (+#1154): endorsement eligibility guard and claim recount. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-badge-endorse-eligibility-1152.sql
-- The insert trigger checks NEW.user_id (verified email, account >= 7 days) whatever role inserts; ownership changes
-- recount the listing's badges and keep every endorsement row.
\set ON_ERROR_STOP on

SELECT (:'HOST' IN ('127.0.0.1', 'localhost', '::1') OR :'HOST' LIKE '/%')
       AND coalesce(inet_server_addr() <<= ANY (ARRAY['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12',
                                                     '192.168.0.0/16', '::1/128']::inet[]), true)
       AS is_local_db \gset
\if :is_local_db
\else
  DO $$ BEGIN RAISE EXCEPTION '#1152 test refused: not a local DB (loopback host required)'; END $$;
\endif

BEGIN;

CREATE FUNCTION pg_temp.u(n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $f$
  SELECT format('00000000-0000-0000-0000-%s', lpad(n || '1152', 12, '0'))::uuid
$f$;

-- u1 owner of A, u2 creator of A and B, u3..u9 eligible (verified, 30 days), u10 unverified (old),
-- u11 verified but 6 days 23 hours old, u12 verified and exactly 7 days old.
INSERT INTO auth.users (id, email, raw_user_meta_data, email_confirmed_at, created_at)
SELECT pg_temp.u(n), format('u%s-1152@example.com', n), '{}',
       CASE WHEN n = 10 THEN NULL ELSE now() END,
       CASE n WHEN 11 THEN now() - interval '6 days 23 hours' WHEN 12 THEN now() - interval '7 days'
              ELSE now() - interval '30 days' END
  FROM generate_series(1, 12) n;
INSERT INTO public.users (user_id, email)
SELECT pg_temp.u(n), format('u%s-1152@example.com', n) FROM generate_series(1, 12) n
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id, muslim_owned)
VALUES ('10000000-0000-0000-0000-00000000a152', 'Owned A 1152', 'food', pg_temp.u(2), pg_temp.u(1), false),
       ('10000000-0000-0000-0000-00000000b152', 'Unclaimed B 1152', 'food', pg_temp.u(2), NULL, false),
       ('10000000-0000-0000-0000-00000000c152', 'No badges C 1152', 'food', pg_temp.u(2), NULL, false);
INSERT INTO public.provider_badges (id, provider_id, badge_type_id)
SELECT b.id, b.pid, t.id
  FROM (VALUES ('20000000-0000-0000-0000-00000000a152'::uuid, '10000000-0000-0000-0000-00000000a152'::uuid, 'HALAL'),
               ('20000000-0000-0000-0000-00000000b152'::uuid, '10000000-0000-0000-0000-00000000b152'::uuid, 'HALAL'),
               ('20000000-0000-0000-0000-0000000b2152'::uuid, '10000000-0000-0000-0000-00000000b152'::uuid, 'FAMILY_FRIENDLY'))
       b(id, pid, k)
  JOIN public.badge_types t ON t.badge_key = b.k;
DO $$ BEGIN
  IF (SELECT count(*) FROM public.provider_badges WHERE id IN
        ('20000000-0000-0000-0000-00000000a152', '20000000-0000-0000-0000-00000000b152',
         '20000000-0000-0000-0000-0000000b2152')) <> 3 THEN
    RAISE EXCEPTION '#1152 test setup failed: badge_types HALAL and FAMILY_FRIENDLY must exist';
  END IF;
END $$;

\ir ../../supabase/migrations/171_issue1152_endorse_eligibility_and_claim_recount.sql
\ir ../../supabase/migrations/172_issue1152_untick_removes_badge.sql

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $f$;

CREATE FUNCTION pg_temp.as_postgres() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('role', 'postgres', true);
END $f$;

CREATE FUNCTION pg_temp.as_service() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('role', 'service_role', true);
END $f$;

CREATE FUNCTION pg_temp.expect_error(p_sql text, p_state text, p_msg text DEFAULT '%') RETURNS void
LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state OR SQLERRM NOT LIKE p_msg THEN
      RAISE EXCEPTION '#1152 check failed: expected % (%), got % %: %', p_state, p_msg, SQLSTATE, SQLERRM, p_sql;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1152 check failed: not rejected: % (as %)', p_sql, current_setting('request.jwt.claims', true);
END $f$;

CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_rows int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> p_rows THEN
    RAISE EXCEPTION '#1152 check failed: expected % row(s), got %: % (as %)', p_rows, v_rows, p_sql,
      current_setting('request.jwt.claims', true);
  END IF;
END $f$;

-- Reads the badge and its endorsement rows as postgres (callers set their role again afterwards).
CREATE FUNCTION pg_temp.expect_badge(p_count int, p_trust text, p_what text,
  p_badge uuid DEFAULT '20000000-0000-0000-0000-00000000b152', p_rows int DEFAULT NULL) RETURNS void
LANGUAGE plpgsql AS $f$
DECLARE v_count int; v_trust text; v_rows int;
BEGIN
  PERFORM set_config('role', 'postgres', true);
  SELECT confirmation_count, trust_level::text INTO v_count, v_trust FROM public.provider_badges WHERE id = p_badge;
  SELECT count(*) INTO v_rows FROM public.badge_confirmations WHERE provider_badge_id = p_badge;
  IF v_count IS DISTINCT FROM p_count OR v_trust IS DISTINCT FROM p_trust OR (p_rows IS NOT NULL AND v_rows <> p_rows) THEN
    RAISE EXCEPTION '#1152 check failed: %: expected count % / % / rows %, got % / % / rows %', p_what, p_count, p_trust,
      p_rows, v_count, v_trust, v_rows;
  END IF;
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.u(int), pg_temp.as_user(uuid), pg_temp.as_postgres(), pg_temp.as_service(),
  pg_temp.expect_error(text, text, text), pg_temp.expect_rows(text, int), pg_temp.expect_badge(int, text, text, uuid, int)
  TO anon, authenticated, service_role;

-- Eligibility: decided on NEW.user_id for every role, never on auth.uid().
DO $$
DECLARE
  v_b constant uuid := '20000000-0000-0000-0000-00000000b152';
  v_endorse constant text := 'INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (%L, %L)';
  v_withdraw constant text := 'DELETE FROM public.badge_confirmations WHERE provider_badge_id = %L AND user_id = %L';
BEGIN
  -- When a verified account older than 7 days endorses, the count goes up.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_rows(format(v_endorse, v_b, pg_temp.u(3)), 1);
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'eligible endorsement');

  -- When the email is unverified (even on an old account), the insert is rejected with UF001.
  PERFORM pg_temp.as_user(pg_temp.u(10));
  PERFORM pg_temp.expect_error(format(v_endorse, v_b, pg_temp.u(10)), 'UF001');
  -- When the account is a minute short of 7 days, the insert is rejected with UF001.
  PERFORM pg_temp.as_user(pg_temp.u(11));
  PERFORM pg_temp.expect_error(format(v_endorse, v_b, pg_temp.u(11)), 'UF001');
  -- When the account is exactly 7 days old, the insert is allowed.
  PERFORM pg_temp.as_user(pg_temp.u(12));
  PERFORM pg_temp.expect_rows(format(v_endorse, v_b, pg_temp.u(12)), 1);
  PERFORM pg_temp.expect_badge(2, 'SELF_DECLARED', 'boundary 7 days');

  -- A banned or soft-deleted account is ineligible even with a still-valid session.
  PERFORM pg_temp.as_postgres();
  UPDATE auth.users SET banned_until = now() + interval '1 day' WHERE id = pg_temp.u(5);
  UPDATE auth.users SET deleted_at = now() WHERE id = pg_temp.u(6);
  PERFORM pg_temp.as_user(pg_temp.u(5));
  PERFORM pg_temp.expect_error(format(v_endorse, v_b, pg_temp.u(5)), 'UF001');
  PERFORM pg_temp.as_user(pg_temp.u(6));
  PERFORM pg_temp.expect_error(format(v_endorse, v_b, pg_temp.u(6)), 'UF001');
  PERFORM pg_temp.as_postgres();
  UPDATE auth.users SET banned_until = NULL, deleted_at = NULL WHERE id IN (pg_temp.u(5), pg_temp.u(6));

  -- The service role is checked too: it names user_id itself and has no auth.uid().
  PERFORM pg_temp.as_service();
  PERFORM pg_temp.expect_error(format(v_endorse, v_b, pg_temp.u(10)), 'UF001');
  PERFORM pg_temp.expect_rows(format(v_endorse, v_b, pg_temp.u(4)), 1);
  PERFORM pg_temp.expect_badge(3, 'SELF_DECLARED', 'service-role eligible endorsement');

  -- Spoofing another user_id: for an ineligible one the guard answers first (BEFORE triggers run before the RLS
  -- WITH CHECK), for an eligible one RLS rejects it. Either way nothing is inserted.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_error(format(v_endorse, v_b, pg_temp.u(10)), 'UF001');
  PERFORM pg_temp.expect_error(format(v_endorse, v_b, pg_temp.u(5)), '42501');

  -- Absent, null and unknown user_id are all ineligible, not a NOT NULL or FK error.
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect_error(format('INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (%L, NULL)', v_b), 'UF001');
  PERFORM pg_temp.expect_error(format('INSERT INTO public.badge_confirmations (provider_badge_id) VALUES (%L)', v_b), 'UF001');
  PERFORM pg_temp.expect_error(format(v_endorse, v_b, '99999999-9999-9999-9999-999999991152'), 'UF001');

  -- The owner rule is unchanged: an eligible creator still gets 42501.
  PERFORM pg_temp.as_user(pg_temp.u(2));
  PERFORM pg_temp.expect_error(format(v_endorse, v_b, pg_temp.u(2)), '42501', '%own listing%');

  -- A hostile second endorsement hits the unique constraint and changes nothing.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_error(format(v_endorse, v_b, pg_temp.u(3)), '23505');
  PERFORM pg_temp.expect_badge(3, 'SELF_DECLARED', 'rejected inserts leave the count', v_b, 3);

  -- Withdrawing is never blocked by eligibility.
  PERFORM pg_temp.as_user(pg_temp.u(12));
  PERFORM pg_temp.expect_rows(format(v_withdraw, v_b, pg_temp.u(12)), 1);
  PERFORM pg_temp.as_service();
  PERFORM pg_temp.expect_rows(format(v_withdraw, v_b, pg_temp.u(4)), 1);
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'withdrawals');

  -- API roles can neither switch the guard off nor call the function.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_error('ALTER TABLE public.badge_confirmations DISABLE TRIGGER trigger_guard_badge_confirmation_eligibility', '42501');
  PERFORM pg_temp.expect_error('SELECT public.guard_badge_confirmation_eligibility()', '42501');
  PERFORM pg_temp.expect_error('SELECT public.recount_badges_on_owner_change()', '42501');

  RAISE NOTICE '#1152 eligibility checks: all passed';
END $$;

-- Definer, empty search_path and BYPASSRLS owner are the security contract of both functions. Do not remove.
DO $$
DECLARE v_fn text;
BEGIN
  PERFORM set_config('role', 'postgres', true);
  FOREACH v_fn IN ARRAY ARRAY['public.guard_badge_confirmation_eligibility()', 'public.recount_badges_on_owner_change()'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
                    WHERE p.oid = v_fn::regprocedure AND p.prosecdef
                      AND p.proconfig @> ARRAY['search_path=""'] AND r.rolbypassrls) THEN
      RAISE EXCEPTION '#1152 check failed: % is not a BYPASSRLS-owned SECURITY DEFINER with empty search_path', v_fn;
    END IF;
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE')
       OR has_function_privilege('public', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '#1152 check failed: % is executable by an API role', v_fn;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O' AND tgname IN
        ('trigger_guard_badge_confirmation_eligibility', 'trigger_recount_badges_on_owner_change')) <> 2 THEN
    RAISE EXCEPTION '#1152 check failed: a #1152 trigger is missing or disabled';
  END IF;
END $$;

-- #1154: claiming keeps the claimant's endorsement row and recounts; counts never drift.
DO $$
DECLARE
  v_b constant uuid := '20000000-0000-0000-0000-00000000b152';
  v_b2 constant uuid := '20000000-0000-0000-0000-0000000b2152';
  v_listing constant uuid := '10000000-0000-0000-0000-00000000b152';
  v_endorse constant text := 'INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (%L, %L)';
  v_withdraw constant text := 'DELETE FROM public.badge_confirmations WHERE provider_badge_id = %L AND user_id = %L';
  n int;
BEGIN
  -- Badge B holds u3's row (count 1). When u3 claims the listing, the row stays and the count drops to 0.
  PERFORM pg_temp.as_postgres();
  UPDATE public.providers SET provider_owner_id = pg_temp.u(3) WHERE provider_id = v_listing;
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 'claim after endorsing', v_b, 1);

  -- When u3 then withdraws, the count stays 0 and the row is gone.
  PERFORM pg_temp.as_user(pg_temp.u(3));
  PERFORM pg_temp.expect_rows(format(v_withdraw, v_b, pg_temp.u(3)), 1);
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 'withdraw after claim', v_b, 0);

  -- Five endorsers reach the threshold.
  FOR n IN 4..8 LOOP
    PERFORM pg_temp.as_user(pg_temp.u(n));
    PERFORM pg_temp.expect_rows(format(v_endorse, v_b, pg_temp.u(n)), 1);
  END LOOP;
  PERFORM pg_temp.expect_badge(5, 'COMMUNITY_CONFIRMED', 'threshold');

  -- When one of them (u4) becomes the owner, the count drops to 4 and the badge falls back to SELF_DECLARED.
  PERFORM pg_temp.as_postgres();
  UPDATE public.providers SET provider_owner_id = pg_temp.u(4) WHERE provider_id = v_listing;
  PERFORM pg_temp.expect_badge(4, 'SELF_DECLARED', 'claim demotes below the threshold', v_b, 5);

  -- When the owner column is cleared, u4's row counts again and the badge is promoted again.
  UPDATE public.providers SET provider_owner_id = NULL WHERE provider_id = v_listing;
  PERFORM pg_temp.expect_badge(5, 'COMMUNITY_CONFIRMED', 'owner cleared', v_b, 5);

  -- A change of user_created_id recounts the same way (u6 becomes the creator), and back.
  UPDATE public.providers SET user_created_id = pg_temp.u(6) WHERE provider_id = v_listing;
  PERFORM pg_temp.expect_badge(4, 'SELF_DECLARED', 'creator changed', v_b, 5);
  UPDATE public.providers SET user_created_id = pg_temp.u(2) WHERE provider_id = v_listing;
  PERFORM pg_temp.expect_badge(5, 'COMMUNITY_CONFIRMED', 'creator restored', v_b, 5);

  -- A claimant who withdraws later does not lower a count they never raised (u7 claims, then withdraws).
  UPDATE public.providers SET provider_owner_id = pg_temp.u(7) WHERE provider_id = v_listing;
  PERFORM pg_temp.expect_badge(4, 'SELF_DECLARED', 'u7 claims', v_b, 5);
  PERFORM pg_temp.as_user(pg_temp.u(7));
  PERFORM pg_temp.expect_rows(format(v_withdraw, v_b, pg_temp.u(7)), 1);
  PERFORM pg_temp.expect_badge(4, 'SELF_DECLARED', 'owner withdraws', v_b, 4);

  -- UMMAH_FLOW_VERIFIED is never downgraded by a recount.
  PERFORM pg_temp.as_postgres();
  UPDATE public.provider_badges SET trust_level = 'UMMAH_FLOW_VERIFIED' WHERE id = v_b2;
  FOREACH n IN ARRAY ARRAY[5, 6] LOOP
    PERFORM pg_temp.as_user(pg_temp.u(n));
    PERFORM pg_temp.expect_rows(format(v_endorse, v_b2, pg_temp.u(n)), 1);
  END LOOP;
  PERFORM pg_temp.expect_badge(2, 'UMMAH_FLOW_VERIFIED', 'verified badge endorsed', v_b2, 2);
  PERFORM pg_temp.as_postgres();
  UPDATE public.providers SET provider_owner_id = pg_temp.u(5) WHERE provider_id = v_listing;
  PERFORM pg_temp.expect_badge(1, 'UMMAH_FLOW_VERIFIED', 'verified badge after claim', v_b2, 2);
  PERFORM pg_temp.expect_badge(3, 'SELF_DECLARED', 'sibling badge recounted too', v_b, 4);

  -- A listing without badges, and an update that changes neither owner column, run without error.
  UPDATE public.providers SET provider_owner_id = pg_temp.u(3) WHERE provider_id = '10000000-0000-0000-0000-00000000c152';
  UPDATE public.providers SET provider_owner_id = pg_temp.u(5) WHERE provider_id = v_listing;
  UPDATE public.providers SET provider_name = 'Renamed B 1152' WHERE provider_id = v_listing;
  PERFORM pg_temp.expect_badge(3, 'SELF_DECLARED', 'unrelated update', v_b, 4);

  RAISE NOTICE '#1152 claim recount checks: all passed';
END $$;

-- Replacement brief: the badge row is created on the first confirmation and removed when an admin unticks the item.
-- Listing C starts with no badge rows. Types come from badge_types.provider_column_name.
DO $$
DECLARE
  v_c constant uuid := '10000000-0000-0000-0000-00000000c152';
  v_c1 constant uuid := '20000000-0000-0000-0000-0000000c1152';
  v_c2 constant uuid := '20000000-0000-0000-0000-0000000c2152';
  v_type uuid;
  v_endorse constant text := 'INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (%L, %L)';
BEGIN
  PERFORM pg_temp.as_postgres();
  SELECT id INTO v_type FROM public.badge_types WHERE badge_key = 'HAS_PARKING' AND provider_column_name = 'has_parking';
  IF v_type IS NULL THEN RAISE EXCEPTION '#1152 test setup failed: HAS_PARKING must map to has_parking'; END IF;
  UPDATE public.providers SET has_parking = true WHERE provider_id = v_c;

  -- First confirmation: the empty (self-declared, count 0) row is created, the boolean stays true.
  INSERT INTO public.provider_badges (id, provider_id, badge_type_id) VALUES (v_c1, v_c, v_type);
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 'lazy create', v_c1, 0);
  IF NOT (SELECT has_parking FROM public.providers WHERE provider_id = v_c) THEN
    RAISE EXCEPTION '#1152 check failed: creating the badge row cleared the boolean';
  END IF;
  -- Two first confirmations at once: the loser of the unique index gets 23505 and reads the winner's row.
  PERFORM pg_temp.expect_error(format('INSERT INTO public.provider_badges (provider_id, badge_type_id) VALUES (%L, %L)', v_c, v_type), '23505');

  PERFORM pg_temp.as_user(pg_temp.u(4));
  PERFORM pg_temp.expect_rows(format(v_endorse, v_c1, pg_temp.u(4)), 1);
  PERFORM pg_temp.as_user(pg_temp.u(5));
  PERFORM pg_temp.expect_rows(format(v_endorse, v_c1, pg_temp.u(5)), 1);
  PERFORM pg_temp.expect_badge(2, 'SELF_DECLARED', 'two confirmations', v_c1, 2);

  -- Admin unticks (boolean false, then the badge row goes): confirmations cascade, the boolean stays false.
  PERFORM pg_temp.as_postgres();
  UPDATE public.providers SET has_parking = false WHERE provider_id = v_c;
  DELETE FROM public.provider_badges WHERE id = v_c1;
  IF EXISTS (SELECT 1 FROM public.badge_confirmations WHERE provider_badge_id = v_c1)
     OR (SELECT has_parking FROM public.providers WHERE provider_id = v_c) THEN
    RAISE EXCEPTION '#1152 check failed: untick left confirmations behind or set the boolean back to true';
  END IF;

  -- Ticking it again starts with no number.
  UPDATE public.providers SET has_parking = true WHERE provider_id = v_c;
  INSERT INTO public.provider_badges (id, provider_id, badge_type_id) VALUES (v_c2, v_c, v_type);
  PERFORM pg_temp.expect_badge(0, 'SELF_DECLARED', 're-tick starts at zero', v_c2, 0);
  PERFORM pg_temp.as_user(pg_temp.u(4));
  PERFORM pg_temp.expect_rows(format(v_endorse, v_c2, pg_temp.u(4)), 1);
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'confirmation after re-tick', v_c2, 1);

  -- The eligibility guard also covers a first-ever confirmation by an ineligible account (direct insert).
  PERFORM pg_temp.as_user(pg_temp.u(11));
  PERFORM pg_temp.expect_error(format(v_endorse, v_c2, pg_temp.u(11)), 'UF001');
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'ineligible first confirmation rejected', v_c2, 1);

  RAISE NOTICE '#1152 lazy create and untick checks: all passed';
END $$;

-- Untick removes the badge (migration 172): a trigger on providers, so every edit path is covered. Listing C starts with
-- has_parking true and a confirmed badge (c2) from the block above.
DO $$
DECLARE
  v_c constant uuid := '10000000-0000-0000-0000-00000000c152';
  v_c2 constant uuid := '20000000-0000-0000-0000-0000000c2152';
  v_b constant uuid := '10000000-0000-0000-0000-00000000b152';
  v_bverified constant uuid := '20000000-0000-0000-0000-0000000b2152';
  v_cw constant uuid := '20000000-0000-0000-0000-0000000c3152';
  v_type uuid;
  v_endorse constant text := 'INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (%L, %L)';
BEGIN
  PERFORM pg_temp.as_postgres();

  -- A re-sent stored false deletes nothing: build a stale row (boolean false, row present), then send false again.
  SELECT id INTO v_type FROM public.badge_types WHERE badge_key = 'WOMEN_FRIENDLY' AND provider_column_name = 'women_friendly';
  INSERT INTO public.provider_badges (id, provider_id, badge_type_id) VALUES (v_cw, v_c, v_type);
  SET CONSTRAINTS ALL IMMEDIATE;  -- run pending deferred checks so ALTER TABLE is allowed
  ALTER TABLE public.providers DISABLE TRIGGER trigger_remove_badges_on_amenity_untick;
  UPDATE public.providers SET women_friendly = false WHERE provider_id = v_c;
  SET CONSTRAINTS ALL IMMEDIATE;
  ALTER TABLE public.providers ENABLE TRIGGER trigger_remove_badges_on_amenity_untick;
  UPDATE public.providers SET women_friendly = false, provider_name = 'Resent false' WHERE provider_id = v_c;
  IF NOT EXISTS (SELECT 1 FROM public.provider_badges WHERE id = v_cw) THEN
    RAISE EXCEPTION '#1152 check failed: a re-sent unchanged false deleted the badge';
  END IF;
  -- true to false deletes the badge and its confirmations (direct update: the owner edit form, any non-RPC path).
  IF NOT (SELECT has_parking FROM public.providers WHERE provider_id = v_c)
     OR (SELECT count(*) FROM public.badge_confirmations WHERE provider_badge_id = v_c2) <> 1 THEN
    RAISE EXCEPTION '#1152 test setup failed: listing C should have has_parking and one confirmation';
  END IF;
  UPDATE public.providers SET has_parking = false WHERE provider_id = v_c;
  IF EXISTS (SELECT 1 FROM public.provider_badges WHERE id = v_c2)
     OR EXISTS (SELECT 1 FROM public.badge_confirmations WHERE provider_badge_id = v_c2) THEN
    RAISE EXCEPTION '#1152 check failed: true to false left the badge or its confirmations';
  END IF;
  -- Only that item: the other badge on the listing stays.
  IF NOT EXISTS (SELECT 1 FROM public.provider_badges WHERE id = v_cw) THEN
    RAISE EXCEPTION '#1152 check failed: unticking one item removed another badge';
  END IF;

  -- The admin RPC path (dashboard values page): untick through admin_update_provider, then a re-sent false.
  UPDATE public.providers SET has_parking = true WHERE provider_id = v_c;
  SELECT id INTO v_type FROM public.badge_types WHERE badge_key = 'HAS_PARKING';
  -- A re-sent stored false through the RPC (what the dashboard values page does on every save): the stale women_friendly
  -- row from above (boolean false, row present) must stay.
  PERFORM public.admin_update_provider(v_c, '{"providers": {"women_friendly": false, "has_parking": false}}'::jsonb);
  IF NOT EXISTS (SELECT 1 FROM public.provider_badges WHERE id = v_cw) THEN
    RAISE EXCEPTION '#1152 check failed: a re-sent false through admin_update_provider deleted the badge';
  END IF;

  -- An admin-verified badge survives an untick (a moderator must not wipe it; #1170 owns verify and unverify).
  IF NOT (SELECT family_friendly FROM public.providers WHERE provider_id = v_b)
     OR (SELECT trust_level::text FROM public.provider_badges WHERE id = v_bverified) <> 'UMMAH_FLOW_VERIFIED' THEN
    RAISE EXCEPTION '#1152 test setup failed: listing B should carry a verified family-friendly badge';
  END IF;
  UPDATE public.providers SET family_friendly = false WHERE provider_id = v_b;
  IF NOT EXISTS (SELECT 1 FROM public.provider_badges WHERE id = v_bverified) THEN
    RAISE EXCEPTION '#1152 check failed: an untick removed a verified badge';
  END IF;

  -- First confirmation after an untick starts from nothing: new empty row, no old count.
  UPDATE public.providers SET has_parking = true WHERE provider_id = v_c;
  INSERT INTO public.provider_badges (id, provider_id, badge_type_id) VALUES (v_c2, v_c, v_type);
  PERFORM pg_temp.as_user(pg_temp.u(6));
  PERFORM pg_temp.expect_rows(format(v_endorse, v_c2, pg_temp.u(6)), 1);
  PERFORM pg_temp.expect_badge(1, 'SELF_DECLARED', 'first confirmation after an untick', v_c2, 1);

  -- Definer contract of the new function, and the trigger itself. Do not remove.
  PERFORM pg_temp.as_postgres();
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
                  WHERE p.oid = 'public.remove_badges_on_amenity_untick()'::regprocedure AND p.prosecdef
                    AND p.proconfig @> ARRAY['search_path=""'] AND r.rolbypassrls) THEN
    RAISE EXCEPTION '#1152 check failed: remove_badges_on_amenity_untick is not a BYPASSRLS-owned definer with empty search_path';
  END IF;
  IF has_function_privilege('anon', 'public.remove_badges_on_amenity_untick()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.remove_badges_on_amenity_untick()', 'EXECUTE')
     OR has_function_privilege('public', 'public.remove_badges_on_amenity_untick()', 'EXECUTE') THEN
    RAISE EXCEPTION '#1152 check failed: remove_badges_on_amenity_untick is executable by an API role';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trigger_remove_badges_on_amenity_untick' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '#1152 check failed: the untick trigger is missing or disabled';
  END IF;

  RAISE NOTICE '#1152 untick trigger checks: all passed';
END $$;

-- Drift guard: the five endorsable keys, badge_types.provider_column_name (read by the confirm route) and the columns
-- the 172 trigger watches must agree. src/__tests__/lib/endorsable-drift.test.ts holds the code side of the same list.
DO $$
DECLARE
  r record;
  v_src text := pg_get_functiondef('public.remove_badges_on_amenity_untick()'::regprocedure);
  v_trg text := pg_get_triggerdef((SELECT oid FROM pg_trigger WHERE tgname = 'trigger_remove_badges_on_amenity_untick'));
BEGIN
  PERFORM pg_temp.as_postgres();
  FOR r IN SELECT * FROM (VALUES ('PRAYER_FRIENDLY', 'has_prayer_space'), ('HAS_PARKING', 'has_parking'),
                                 ('FAMILY_FRIENDLY', 'family_friendly'), ('WOMEN_FRIENDLY', 'women_friendly'),
                                 ('CHILDREN_FRIENDLY', 'children_friendly')) v(badge_key, col) LOOP
    IF NOT EXISTS (SELECT 1 FROM public.badge_types WHERE badge_key = r.badge_key AND provider_column_name = r.col AND is_active) THEN
      RAISE EXCEPTION '#1152 drift: badge_types % is not mapped to %', r.badge_key, r.col;
    END IF;
    IF position(format('bt.provider_column_name = %L', r.col) IN v_src) = 0 THEN
      RAISE EXCEPTION '#1152 drift: the untick function does not handle %', r.col;
    END IF;
    IF position(lower(format('old.%s IS TRUE', r.col)) IN lower(v_trg)) = 0 OR position(r.col IN split_part(v_trg, ' ON ', 1)) = 0 THEN
      RAISE EXCEPTION '#1152 drift: the untick trigger does not watch %', r.col;
    END IF;
  END LOOP;
  IF (length(v_src) - length(replace(v_src, 'bt.provider_column_name = ', ''))) / length('bt.provider_column_name = ') <> 5 THEN
    RAISE EXCEPTION '#1152 drift: the untick function handles a column that is not one of the five';
  END IF;
  RAISE NOTICE '#1152 drift guard: all passed';
END $$;

-- Deleting auth users: the endorser's row cascades and the count follows; the creator is SET NULL.
SET LOCAL role postgres;
DELETE FROM auth.users WHERE id = pg_temp.u(8);
DO $$
BEGIN
  PERFORM pg_temp.expect_badge(2, 'SELF_DECLARED', 'endorser auth user deleted', '20000000-0000-0000-0000-00000000b152', 3);
END $$;
DELETE FROM auth.users WHERE id = pg_temp.u(2);
DO $$
BEGIN
  PERFORM pg_temp.expect_badge(2, 'SELF_DECLARED', 'creator auth user deleted', '20000000-0000-0000-0000-00000000b152', 3);
  RAISE NOTICE '#1152 auth user delete checks: all passed';
END $$;

ROLLBACK;
