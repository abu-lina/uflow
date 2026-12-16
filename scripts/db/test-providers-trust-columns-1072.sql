-- #1072: owner writes to provider trust columns are rejected. LOCAL DB ONLY, always rolls back.
-- Needs migrations 164, 166 and 167 applied.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-providers-trust-columns-1072.sql
-- providers: muslim_owned, recommender_email may be set at insert; any later change is admin only (moderators rejected).
-- food_providers/store_providers/ummah_providers trust columns: non-admin insert (non-default) and update rejected.
\set ON_ERROR_STOP on

-- Refuse anything but the local stack before touching the DB (this file re-applies 167 and writes fixtures).
-- Client side: psql must connect to a loopback host or a local socket. Server side: same check as
-- test-editor-987.sh, the server must report a loopback or private address.
SELECT (:'HOST' IN ('127.0.0.1', 'localhost', '::1') OR :'HOST' LIKE '/%')
       AND coalesce(inet_server_addr() <<= ANY (ARRAY['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12',
                                                     '192.168.0.0/16', '::1/128']::inet[]), true)
       AS is_local_db \gset
\if :is_local_db
\else
  DO $$ BEGIN RAISE EXCEPTION '#1072 test refused: not a local DB (loopback host required)'; END $$;
\endif

BEGIN;

-- Re-running migration 167 on a migrated DB must not error (it is hand-applied on UAT and prod).
\ir ../../supabase/migrations/167_issue1072_provider_trust_columns.sql
-- Re-running 166 after 167 must not reopen the 167 columns (167 has its own triggers).
\ir ../../supabase/migrations/166_issue1052_providers_more_guarded_columns.sql

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000001072', 'owner-1072@example.com'),
  ('00000000-0000-0000-0000-000000003072', 'admin-1072@example.com'),
  ('00000000-0000-0000-0000-000000004072', 'mod-1072@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email)
VALUES ('00000000-0000-0000-0000-000000001072', 'owner-1072@example.com'),
       ('00000000-0000-0000-0000-000000003072', 'admin-1072@example.com'),
       ('00000000-0000-0000-0000-000000004072', 'mod-1072@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000003072';
UPDATE public.users SET role = 'moderator' WHERE user_id = '00000000-0000-0000-0000-000000004072';

-- Owned provider with stored trust values; a second one with recommender_email NULL.
INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id,
                              muslim_owned, recommender_email)
VALUES ('10000000-0000-0000-0000-000000001072', 'Owned 1072', 'ummah',
        '00000000-0000-0000-0000-000000001072', '00000000-0000-0000-0000-000000001072',
        true, 'recommender-1072@example.com'),
       ('10000000-0000-0000-0000-000000002072', 'Owned null 1072', 'store',
        '00000000-0000-0000-0000-000000001072', '00000000-0000-0000-0000-000000001072',
        false, NULL);
-- Stored MUSLIM_OWNED badge on the owned provider, for the badge delete path.
INSERT INTO public.provider_badges (provider_id, badge_type_id)
SELECT '10000000-0000-0000-0000-000000001072', id FROM public.badge_types WHERE badge_key = 'MUSLIM_OWNED';
INSERT INTO public.food_providers (provider_id, verification_method, last_verified_at, next_audit_due, halal_screened_at)
VALUES ('10000000-0000-0000-0000-000000001072', 'onsite', '2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z',
        '2026-01-02T00:00:00Z');
INSERT INTO public.store_providers (provider_id, verification_method)
VALUES ('10000000-0000-0000-0000-000000001072', 'onsite');
INSERT INTO public.ummah_providers (provider_id, is_verified, verified_at, verified_by, donation_count,
                                    community_service_view_count)
VALUES ('10000000-0000-0000-0000-000000001072', true, '2026-01-01T00:00:00Z',
        '00000000-0000-0000-0000-000000003072', 5, 42);

-- Stand-ins for any owner write path to the extension tables (UAT/prod have none, #1069), rolled back.
CREATE POLICY "any select 1072" ON public.store_providers FOR SELECT USING (true);
CREATE POLICY "any select 1072" ON public.food_providers FOR SELECT USING (true);
CREATE POLICY "any select 1072" ON public.ummah_providers FOR SELECT USING (true);
CREATE POLICY "any update 1072" ON public.store_providers FOR UPDATE USING (true);
CREATE POLICY "any update 1072" ON public.food_providers FOR UPDATE USING (true);
CREATE POLICY "any update 1072" ON public.ummah_providers FOR UPDATE USING (true);
CREATE POLICY "owner insert 1072" ON public.store_providers FOR INSERT WITH CHECK (EXISTS (
  SELECT 1 FROM public.providers p WHERE p.provider_id = store_providers.provider_id AND p.provider_owner_id = auth.uid()));
CREATE POLICY "owner insert 1072" ON public.food_providers FOR INSERT WITH CHECK (EXISTS (
  SELECT 1 FROM public.providers p WHERE p.provider_id = food_providers.provider_id AND p.provider_owner_id = auth.uid()));
CREATE POLICY "owner insert 1072" ON public.ummah_providers FOR INSERT WITH CHECK (EXISTS (
  SELECT 1 FROM public.providers p WHERE p.provider_id = ummah_providers.provider_id AND p.provider_owner_id = auth.uid()));
-- Staff insert stand-in, so admin and moderator inserts reach the guard trigger.
CREATE POLICY "staff insert 1072" ON public.store_providers FOR INSERT WITH CHECK (EXISTS (
  SELECT 1 FROM public.users u WHERE u.user_id = auth.uid() AND u.role IN ('admin', 'moderator')));
CREATE POLICY "staff insert 1072" ON public.food_providers FOR INSERT WITH CHECK (EXISTS (
  SELECT 1 FROM public.users u WHERE u.user_id = auth.uid() AND u.role IN ('admin', 'moderator')));
CREATE POLICY "staff insert 1072" ON public.ummah_providers FOR INSERT WITH CHECK (EXISTS (
  SELECT 1 FROM public.users u WHERE u.user_id = auth.uid() AND u.role IN ('admin', 'moderator')));
GRANT INSERT, UPDATE ON public.ummah_providers TO anon, authenticated;

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $f$;

CREATE FUNCTION pg_temp.expect_rejected(p_sql text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'not allowed' THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1072 guard check failed: not rejected: %', p_sql;
END $f$;

CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_rows int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> p_rows THEN
    RAISE EXCEPTION '#1072 guard check failed: expected % row(s), got %: %', p_rows, v_rows, p_sql;
  END IF;
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid), pg_temp.expect_rejected(text), pg_temp.expect_rows(text, int)
  TO anon, authenticated, service_role;

-- providers: muslim_owned, recommender_email.
DO $$
DECLARE
  v_owner constant uuid := '00000000-0000-0000-0000-000000001072';
  v_admin constant uuid := '00000000-0000-0000-0000-000000003072';
  v_mod constant uuid := '00000000-0000-0000-0000-000000004072';
  v_pid constant uuid := '10000000-0000-0000-0000-000000001072';
  v_null constant uuid := '10000000-0000-0000-0000-000000002072';
  v_sql text;
BEGIN
  -- Owner changing a guarded column after creation is rejected (both directions, set, change, clear).
  PERFORM pg_temp.as_user(v_owner);
  FOREACH v_sql IN ARRAY ARRAY[
    format('UPDATE public.providers SET muslim_owned = false WHERE provider_id = %L', v_pid),
    format('UPDATE public.providers SET muslim_owned = true WHERE provider_id = %L', v_null),
    format('UPDATE public.providers SET muslim_owned = NULL WHERE provider_id = %L', v_pid),
    format('UPDATE public.providers SET recommender_email = %L WHERE provider_id = %L', 'other@example.com', v_pid),
    format('UPDATE public.providers SET recommender_email = NULL WHERE provider_id = %L', v_pid),
    format('UPDATE public.providers SET recommender_email = %L WHERE provider_id = %L', 'late@example.com', v_null)
  ] LOOP
    PERFORM pg_temp.expect_rejected(v_sql);
  END LOOP;

  -- Owner editing other columns succeeds; re-sending unchanged stored values (full-row PATCH) succeeds.
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_name = %L WHERE provider_id = %L', 'Owned 1072 b', v_pid), 1);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_name = %L, muslim_owned = true, recommender_email = %L WHERE provider_id = %L',
    'Owned 1072 c', 'recommender-1072@example.com', v_pid), 1);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_name = %L, muslim_owned = false, recommender_email = NULL WHERE provider_id = %L',
    'Owned null 1072 b', v_null), 1);

  -- Owner badge insert must not flip muslim_owned through the badge-sync trigger. 168 (#1116) removed every
  -- browser insert policy; if an owner insert policy is ever added, the 167 guard still rejects the insert.
  PERFORM set_config('role', 'postgres', true);
  EXECUTE 'CREATE POLICY "owner insert 1072" ON public.provider_badges FOR INSERT WITH CHECK (EXISTS ('
          'SELECT 1 FROM public.providers p WHERE p.provider_id = provider_badges.provider_id '
          'AND p.provider_owner_id = auth.uid()))';
  PERFORM pg_temp.as_user(v_owner);
  PERFORM pg_temp.expect_rejected(format(
    'INSERT INTO public.provider_badges (provider_id, badge_type_id) '
    'SELECT %L, id FROM public.badge_types WHERE badge_key = %L', v_null, 'MUSLIM_OWNED'));

  -- Badge delete path: provider_badges has no DELETE policy, so an owner delete hits no rows today.
  PERFORM pg_temp.expect_rows(format(
    'DELETE FROM public.provider_badges WHERE provider_id = %L', v_pid), 0);
  -- If an owner delete policy is ever added, the badge-sync trigger's unset of muslim_owned is still rejected.
  PERFORM set_config('role', 'postgres', true);
  EXECUTE 'CREATE POLICY "owner delete 1072" ON public.provider_badges FOR DELETE USING (EXISTS ('
          'SELECT 1 FROM public.providers p WHERE p.provider_id = provider_badges.provider_id '
          'AND p.provider_owner_id = auth.uid()))';
  PERFORM pg_temp.as_user(v_owner);
  PERFORM pg_temp.expect_rejected(format(
    'DELETE FROM public.provider_badges WHERE provider_id = %L', v_pid));

  -- Owner insert may set both columns at creation.
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_name, listing_type, user_created_id, provider_owner_id, muslim_owned, recommender_email) '
    'VALUES (%L, %L, %L, %L, true, %L)', 'New 1072', 'food', v_owner, v_owner, 'rec@example.com'), 1);

  -- Hostile JWT: admin in user_metadata/app_metadata does not count; role comes from public.users.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated',
    'user_metadata', json_build_object('role', 'admin'), 'app_metadata', json_build_object('role', 'admin'))::text, true);
  PERFORM set_config('role', 'authenticated', true);
  PERFORM pg_temp.expect_rejected(format(
    'UPDATE public.providers SET muslim_owned = false WHERE provider_id = %L', v_pid));

  -- Moderator is rejected (admin-only, owner decision 2026-12-15); admin changes both columns.
  PERFORM pg_temp.as_user(v_mod);
  PERFORM pg_temp.expect_rejected(format(
    'UPDATE public.providers SET muslim_owned = false WHERE provider_id = %L', v_pid));
  PERFORM pg_temp.expect_rejected(format(
    'UPDATE public.providers SET recommender_email = %L WHERE provider_id = %L', 'mod@example.com', v_pid));
  -- Moderator still passes 166's columns (unchanged by 167).
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET review_feedback = %L WHERE provider_id = %L', 'mod note', v_pid), 1);
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET muslim_owned = true, recommender_email = NULL WHERE provider_id = %L', v_pid), 1);

  -- Service role (no JWT) is not guarded.
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET muslim_owned = true, recommender_email = %L WHERE provider_id = %L', 'svc@example.com', v_null), 1);

  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM public.providers WHERE provider_id = v_pid AND provider_name = 'Owned 1072 c'
                 AND muslim_owned AND recommender_email IS NULL) THEN
    RAISE EXCEPTION '#1072 guard check failed: owner or admin provider edits did not land';
  END IF;
  RAISE NOTICE '#1072 providers trust column checks: all passed';
END $$;

-- Extension tables: trust/bookkeeping columns.
DO $$
DECLARE
  v_owner constant uuid := '00000000-0000-0000-0000-000000001072';
  v_admin constant uuid := '00000000-0000-0000-0000-000000003072';
  v_mod constant uuid := '00000000-0000-0000-0000-000000004072';
  v_pid constant uuid := '10000000-0000-0000-0000-000000001072';
  v_bare constant uuid := '10000000-0000-0000-0000-000000002072';
  v_t text;
  v_sql text;
  v_set text;
  v_resend text;
  -- Per table: one SET clause per guarded column (changed value), one insert column list per guarded column.
  v_updates text[];
  v_inserts text[];
BEGIN
  FOREACH v_t IN ARRAY ARRAY['food_providers', 'store_providers', 'ummah_providers'] LOOP
    PERFORM set_config('role', 'postgres', true);
    CASE v_t
      WHEN 'food_providers' THEN
        v_updates := ARRAY['verification_method = ''online''', 'last_verified_at = NULL', 'next_audit_due = now()',
                           'halal_screened_at = NULL'];
        v_inserts := ARRAY['(provider_id, verification_method) VALUES (%L, ''onsite'')',
                           '(provider_id, last_verified_at) VALUES (%L, now())',
                           '(provider_id, next_audit_due) VALUES (%L, now())',
                           '(provider_id, halal_screened_at) VALUES (%L, now())'];
        v_resend := 'no_pork = true, verification_method = ''onsite'', last_verified_at = ''2026-01-01T00:00:00Z'', '
                    'next_audit_due = ''2027-01-01T00:00:00Z'', halal_screened_at = ''2026-01-02T00:00:00Z''';
      WHEN 'store_providers' THEN
        v_updates := ARRAY['verification_method = ''online'''];
        v_inserts := ARRAY['(provider_id, verification_method) VALUES (%L, ''onsite'')'];
        v_resend := 'no_pork = true, verification_method = ''onsite''';
      ELSE
        v_updates := ARRAY['is_verified = false', 'verified_at = NULL', 'verified_by = NULL', 'donation_count = 6',
                           'community_service_view_count = 0'];
        v_inserts := ARRAY['(provider_id, is_verified) VALUES (%L, true)',
                           '(provider_id, verified_at) VALUES (%L, now())',
                           format('(provider_id, verified_by) VALUES (%%L, %L)', v_owner),
                           '(provider_id, donation_count) VALUES (%L, 1)',
                           '(provider_id, community_service_view_count) VALUES (%L, 1)'];
        v_resend := format('updated_at = now(), is_verified = true, verified_at = ''2026-01-01T00:00:00Z'', '
                           'verified_by = %L, donation_count = 5, community_service_view_count = 42', v_admin);
    END CASE;

    -- Owner update or insert of a guarded column is rejected, including upsert.
    PERFORM pg_temp.as_user(v_owner);
    FOREACH v_set IN ARRAY v_updates LOOP
      PERFORM pg_temp.expect_rejected(format('UPDATE public.%I SET %s WHERE provider_id = %L', v_t, v_set, v_pid));
      PERFORM pg_temp.expect_rejected(format(
        'INSERT INTO public.%I (provider_id) VALUES (%L) ON CONFLICT (provider_id) DO UPDATE SET %s', v_t, v_pid, v_set));
    END LOOP;
    FOREACH v_sql IN ARRAY v_inserts LOOP
      PERFORM pg_temp.expect_rejected(format('INSERT INTO public.%I ' || v_sql, v_t, v_bare));
    END LOOP;

    -- Re-sent stored values pass; a plain insert (defaults) passes.
    PERFORM pg_temp.expect_rows(format('UPDATE public.%I SET %s WHERE provider_id = %L', v_t, v_resend, v_pid), 1);
    PERFORM pg_temp.expect_rows(format('INSERT INTO public.%I (provider_id) VALUES (%L)', v_t, v_bare), 1);

    -- Anon reaches the guard through the any-writer stand-in policy and is rejected.
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    PERFORM set_config('role', 'anon', true);
    PERFORM pg_temp.expect_rejected(format('UPDATE public.%I SET %s WHERE provider_id = %L', v_t, v_updates[1], v_pid));

    -- Hostile JWT metadata does not make the owner an admin.
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated',
      'user_metadata', json_build_object('role', 'admin'))::text, true);
    PERFORM set_config('role', 'authenticated', true);
    PERFORM pg_temp.expect_rejected(format('UPDATE public.%I SET %s WHERE provider_id = %L', v_t, v_updates[1], v_pid));

    -- Moderator update and insert of a guarded column are rejected (admin-only, owner decision 2026-12-15).
    PERFORM set_config('role', 'postgres', true);
    EXECUTE format('DELETE FROM public.%I WHERE provider_id = %L', v_t, v_bare);
    PERFORM pg_temp.as_user(v_mod);
    FOREACH v_set IN ARRAY v_updates LOOP
      PERFORM pg_temp.expect_rejected(format('UPDATE public.%I SET %s WHERE provider_id = %L', v_t, v_set, v_pid));
    END LOOP;
    FOREACH v_sql IN ARRAY v_inserts LOOP
      PERFORM pg_temp.expect_rejected(format('INSERT INTO public.%I ' || v_sql, v_t, v_bare));
    END LOOP;

    -- Admin inserts with a guarded value and changes every guarded column; service role re-sends.
    PERFORM pg_temp.as_user(v_admin);
    PERFORM pg_temp.expect_rows(format('INSERT INTO public.%I ' || v_inserts[1], v_t, v_bare), 1);
    PERFORM pg_temp.expect_rows(format('UPDATE public.%I SET %s WHERE provider_id = %L',
                                       v_t, array_to_string(v_updates, ', '), v_pid), 1);
    PERFORM set_config('request.jwt.claims', '', true);
    PERFORM set_config('role', 'service_role', true);
    PERFORM pg_temp.expect_rows(format('UPDATE public.%I SET %s WHERE provider_id = %L', v_t, v_resend, v_pid), 1);
  END LOOP;

  -- The admin edit RPC (service_role, SECURITY DEFINER) still writes verification_method.
  PERFORM set_config('role', 'service_role', true);
  PERFORM public.admin_update_provider(v_pid, jsonb_build_object(
    'food_providers', jsonb_build_object('verification_method', 'online'),
    'store_providers', jsonb_build_object('verification_method', 'online')));
  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM public.food_providers WHERE provider_id = v_pid AND verification_method = 'online')
     OR NOT EXISTS (SELECT 1 FROM public.store_providers WHERE provider_id = v_pid AND verification_method = 'online') THEN
    RAISE EXCEPTION '#1072 guard check failed: admin_update_provider did not write verification_method';
  END IF;

  -- Guard function is not callable by clients.
  IF has_function_privilege('anon', 'public.guard_provider_trust_columns()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.guard_provider_trust_columns()', 'EXECUTE') THEN
    RAISE EXCEPTION '#1072 guard check failed: guard_provider_trust_columns is executable by anon/authenticated';
  END IF;
  RAISE NOTICE '#1072 extension trust column checks: all passed';
END $$;

ROLLBACK;
