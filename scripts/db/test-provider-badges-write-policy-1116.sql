-- #1116: provider_badges writes. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-provider-badges-write-policy-1116.sql
-- No browser session inserts or deletes badges; only admins (public.users.role = 'admin') update them.
-- Owners, moderators and users with role 'admin' only in their user metadata are rejected. Reads are unchanged.
-- badge_verifications: only an admin records a verification, in their own name (the verify route's second write).
\set ON_ERROR_STOP on

-- Refuse anything but the local stack before touching the DB (same check as test-providers-trust-columns-1072.sql).
SELECT (:'HOST' IN ('127.0.0.1', 'localhost', '::1') OR :'HOST' LIKE '/%')
       AND coalesce(inet_server_addr() <<= ANY (ARRAY['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12',
                                                     '192.168.0.0/16', '::1/128']::inet[]), true)
       AS is_local_db \gset
\if :is_local_db
\else
  DO $$ BEGIN RAISE EXCEPTION '#1116 test refused: not a local DB (loopback host required)'; END $$;
\endif

BEGIN;

-- Re-running migration 168 on a migrated DB must not error (it is hand-applied on UAT and prod).
\ir ../../supabase/migrations/168_issue1116_provider_badges_write_policy.sql

-- owner, stranger, metadata admin (auth metadata says admin, public.users says user), moderator, admin.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
  ('00000000-0000-0000-0000-000000001116', 'owner-1116@example.com', '{}'),
  ('00000000-0000-0000-0000-000000002116', 'stranger-1116@example.com', '{}'),
  ('00000000-0000-0000-0000-000000003116', 'metaadmin-1116@example.com', '{"role": "admin"}'),
  ('00000000-0000-0000-0000-000000004116', 'mod-1116@example.com', '{}'),
  ('00000000-0000-0000-0000-000000005116', 'admin-1116@example.com', '{}')
ON CONFLICT (id) DO NOTHING;
-- #1152: endorsers must have a verified email and an account at least 7 days old.
UPDATE auth.users SET email_confirmed_at = now(), created_at = now() - interval '30 days' WHERE email LIKE '%-1116@example.com';
INSERT INTO public.users (user_id, email) VALUES
  ('00000000-0000-0000-0000-000000001116', 'owner-1116@example.com'),
  ('00000000-0000-0000-0000-000000002116', 'stranger-1116@example.com'),
  ('00000000-0000-0000-0000-000000003116', 'metaadmin-1116@example.com'),
  ('00000000-0000-0000-0000-000000004116', 'mod-1116@example.com'),
  ('00000000-0000-0000-0000-000000005116', 'admin-1116@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'moderator' WHERE user_id = '00000000-0000-0000-0000-000000004116';
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000005116';

INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id, muslim_owned)
VALUES ('10000000-0000-0000-0000-000000001116', 'Owned 1116', 'food',
        '00000000-0000-0000-0000-000000001116', '00000000-0000-0000-0000-000000001116', false);
-- One stored badge on the owned listing, for the update, delete and read checks.
INSERT INTO public.provider_badges (id, provider_id, badge_type_id)
SELECT '20000000-0000-0000-0000-000000001116', '10000000-0000-0000-0000-000000001116', id
  FROM public.badge_types WHERE badge_key = 'HALAL';

CREATE FUNCTION pg_temp.as_user(p_uid uuid, p_meta jsonb DEFAULT '{}') RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated',
    'user_metadata', p_meta)::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $f$;

CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  PERFORM set_config('role', 'anon', true);
END $f$;

-- RLS rejects an insert with this message (42501); a table-grant denial would not count.
CREATE FUNCTION pg_temp.expect_rejected(p_sql text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT LIKE 'new row violates row-level security policy%' THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1116 check failed: not rejected: % (as %)', p_sql, current_setting('request.jwt.claims', true);
END $f$;

-- RLS hides rows from UPDATE/DELETE: a rejected update or delete touches 0 rows.
CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_rows int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> p_rows THEN
    RAISE EXCEPTION '#1116 check failed: expected % row(s), got %: % (as %)', p_rows, v_rows, p_sql,
      current_setting('request.jwt.claims', true);
  END IF;
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid, jsonb), pg_temp.as_anon(), pg_temp.expect_rejected(text),
  pg_temp.expect_rows(text, int) TO anon, authenticated, service_role;

DO $$
DECLARE
  v_owner constant uuid := '00000000-0000-0000-0000-000000001116';
  v_stranger constant uuid := '00000000-0000-0000-0000-000000002116';
  v_metaadmin constant uuid := '00000000-0000-0000-0000-000000003116';
  v_mod constant uuid := '00000000-0000-0000-0000-000000004116';
  v_admin constant uuid := '00000000-0000-0000-0000-000000005116';
  v_pid constant uuid := '10000000-0000-0000-0000-000000001116';
  v_badge constant uuid := '20000000-0000-0000-0000-000000001116';
  v_uid uuid;
  v_key text;
  v_insert text;
  v_update_trust constant text := format(
    'UPDATE public.provider_badges SET trust_level = ''UMMAH_FLOW_VERIFIED'' WHERE id = %L', v_badge);
  v_update_other constant text := format(
    'UPDATE public.provider_badges SET confirmation_count = 9 WHERE id = %L', v_badge);
  v_delete constant text := format('DELETE FROM public.provider_badges WHERE id = %L', v_badge);
  v_read constant text := format('SELECT 1 FROM public.provider_badges WHERE id = %L', v_badge);
BEGIN
  -- 1. A signed-in non-admin inserting any badge type on any listing (own or not) is rejected.
  --    Admins and moderators may not insert either: creation inserts through the service role.
  --    The owner tries every badge type; everyone else the two trust types named in the issue.
  FOR v_key IN SELECT badge_key FROM public.badge_types ORDER BY badge_key LOOP
    PERFORM pg_temp.as_user(v_owner, '{"role": "admin"}');
    PERFORM pg_temp.expect_rejected(format(
      'INSERT INTO public.provider_badges (provider_id, badge_type_id) SELECT %L, id FROM public.badge_types WHERE badge_key = %L',
      v_pid, v_key));
  END LOOP;
  FOREACH v_uid IN ARRAY ARRAY[v_stranger, v_metaadmin, v_mod, v_admin] LOOP
    FOREACH v_key IN ARRAY ARRAY['MUSLIM_OWNED', 'SUPPORTS_SADAQAH'] LOOP
      PERFORM pg_temp.as_user(v_uid, '{"role": "admin"}');
      PERFORM pg_temp.expect_rejected(format(
        'INSERT INTO public.provider_badges (provider_id, badge_type_id) SELECT %L, id FROM public.badge_types WHERE badge_key = %L',
        v_pid, v_key));
    END LOOP;
  END LOOP;
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_rejected(format(
    'INSERT INTO public.provider_badges (provider_id, badge_type_id) SELECT %L, id FROM public.badge_types WHERE badge_key = %L',
    v_pid, 'MUSLIM_OWNED'));

  -- 2. The listing owner changing trust_level (or any column) of their own badge is rejected.
  -- 3. role 'admin' in user metadata (auth.users and JWT) but 'user' in public.users is rejected.
  -- 4. A moderator is rejected. Strangers and anon too.
  FOREACH v_uid IN ARRAY ARRAY[v_owner, v_metaadmin, v_mod, v_stranger] LOOP
    PERFORM pg_temp.as_user(v_uid, '{"role": "admin"}');
    PERFORM pg_temp.expect_rows(v_update_trust, 0);
    PERFORM pg_temp.expect_rows(v_update_other, 0);
  END LOOP;
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_rows(v_update_trust, 0);

  -- 8. Delete from any browser role touches nothing (no DELETE policy), admins included.
  FOREACH v_uid IN ARRAY ARRAY[v_owner, v_mod, v_admin] LOOP
    PERFORM pg_temp.as_user(v_uid);
    PERFORM pg_temp.expect_rows(v_delete, 0);
  END LOOP;
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_rows(v_delete, 0);

  -- 7. Anyone reads badges as before.
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_rows(v_read, 1);
  PERFORM pg_temp.as_user(v_stranger);
  PERFORM pg_temp.expect_rows(v_read, 1);

  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM public.provider_badges WHERE id = v_badge
                 AND trust_level = 'SELF_DECLARED' AND confirmation_count = 0) THEN
    RAISE EXCEPTION '#1116 check failed: a rejected update changed the badge';
  END IF;

  -- #1150: the 168 update policy does not block endorsements; a non-owner endorsement still bumps the count.
  PERFORM pg_temp.as_user(v_stranger);
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.badge_confirmations (provider_badge_id, user_id) VALUES (%L, %L)', v_badge, v_stranger), 1);
  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM public.provider_badges WHERE id = v_badge AND confirmation_count = 1) THEN
    RAISE EXCEPTION '#1116 check failed: a non-owner endorsement did not bump confirmation_count (#1150)';
  END IF;

  -- TRUNCATE skips RLS: API roles must not hold it on either table.
  IF has_table_privilege('authenticated', 'public.provider_badges', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.badge_verifications', 'TRUNCATE')
     OR has_table_privilege('anon', 'public.provider_badges', 'TRUNCATE')
     OR has_table_privilege('anon', 'public.badge_verifications', 'TRUNCATE') THEN
    RAISE EXCEPTION '#1116 check failed: anon or authenticated can TRUNCATE provider_badges or badge_verifications';
  END IF;

  -- 5. A real admin verifies (verify route) and unverifies (unverify route) through their own session.
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_rows(v_update_trust, 1);
  -- The verify route then records the verification as the admin.
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.badge_verifications (provider_badge_id, verified_by_user_id, reason) VALUES (%L, %L, %L)',
    v_badge, v_admin, 'checked'), 1);
  -- Nobody else may record a verification, not even in their own name; metadata admin and moderator included.
  FOREACH v_uid IN ARRAY ARRAY[v_owner, v_metaadmin, v_mod] LOOP
    PERFORM pg_temp.as_user(v_uid, '{"role": "admin"}');
    PERFORM pg_temp.expect_rejected(format(
      'INSERT INTO public.badge_verifications (provider_badge_id, verified_by_user_id) VALUES (%L, %L)', v_badge, v_uid));
  END LOOP;
  -- An admin may not record a verification in another user's name.
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_rejected(format(
    'INSERT INTO public.badge_verifications (provider_badge_id, verified_by_user_id) VALUES (%L, %L)', v_badge, v_owner));
  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM public.provider_badges WHERE id = v_badge AND trust_level = 'UMMAH_FLOW_VERIFIED') THEN
    RAISE EXCEPTION '#1116 check failed: admin verify did not land';
  END IF;
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.provider_badges SET trust_level = ''SELF_DECLARED'', confirmation_count = 0 WHERE id = %L', v_badge), 1);
  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM public.provider_badges WHERE id = v_badge AND trust_level = 'SELF_DECLARED') THEN
    RAISE EXCEPTION '#1116 check failed: admin unverify did not land';
  END IF;

  -- 6. Provider creation inserts a self-declared trust badge through the service role; the sync trigger sets
  --    providers.muslim_owned.
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.provider_badges (provider_id, badge_type_id, trust_level, confirmation_count) '
    'SELECT %L, id, ''SELF_DECLARED'', 0 FROM public.badge_types WHERE badge_key = %L', v_pid, 'MUSLIM_OWNED'), 1);
  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM public.providers WHERE provider_id = v_pid AND muslim_owned) THEN
    RAISE EXCEPTION '#1116 check failed: service-role MUSLIM_OWNED badge did not sync providers.muslim_owned';
  END IF;

  RAISE NOTICE '#1116 provider_badges write checks: all passed';
END $$;

ROLLBACK;
