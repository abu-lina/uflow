-- #1045: providers protected-column guard checks. LOCAL DB ONLY, always rolls back.
-- Needs migrations 162 (halal guard), 164 and 170 applied.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-providers-immutable-columns.sql
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000001045', 'owner-1045@example.com'),
  ('00000000-0000-0000-0000-000000002045', 'victim-1045@example.com'),
  ('00000000-0000-0000-0000-000000003045', 'admin-1045@example.com'),
  ('00000000-0000-0000-0000-000000004045', 'mod-1045@example.com')
ON CONFLICT (id) DO NOTHING;
-- Local databases may or may not create the profile row on signup.
INSERT INTO public.users (user_id, email)
VALUES ('00000000-0000-0000-0000-000000001045', 'owner-1045@example.com'),
       ('00000000-0000-0000-0000-000000002045', 'victim-1045@example.com'),
       ('00000000-0000-0000-0000-000000003045', 'admin-1045@example.com'),
       ('00000000-0000-0000-0000-000000004045', 'mod-1045@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000003045';
UPDATE public.users SET role = 'moderator' WHERE user_id = '00000000-0000-0000-0000-000000004045';

-- Owned provider, and an unclaimed one.
INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id)
VALUES ('10000000-0000-0000-0000-000000001045', 'Owned 1045', 'food',
        '00000000-0000-0000-0000-000000001045', '00000000-0000-0000-0000-000000001045'),
       ('10000000-0000-0000-0000-000000002045', 'Unclaimed 1045', 'food', NULL, NULL);
-- Approved food provider with full halal answers, for the real halal guard (162).
INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id, review_status)
VALUES ('10000000-0000-0000-0000-000000003045', 'Halal 1045', 'food',
        '00000000-0000-0000-0000-000000001045', '00000000-0000-0000-0000-000000001045', 'approved');
INSERT INTO public.food_providers (provider_id, no_alcohol, no_pork, no_gambling)
VALUES ('10000000-0000-0000-0000-000000003045', true, true, true);
-- Stand-in for any owner write path to food_providers (local has no owner UPDATE policy), rolled back.
CREATE POLICY "owner update 1045" ON public.food_providers FOR UPDATE USING (EXISTS (
  SELECT 1 FROM public.providers p WHERE p.provider_id = food_providers.provider_id AND p.provider_owner_id = auth.uid()));

-- Stand-in for a SECURITY DEFINER writer such as the halal guard (162), rolled back with the rest.
CREATE FUNCTION public.flag_stub_1045(p uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
  AS $f$ BEGIN UPDATE public.providers SET review_status = 'needs_revision', reviewed_by = NULL, reviewed_at = now()
              WHERE provider_id = p; END $f$;
GRANT EXECUTE ON FUNCTION public.flag_stub_1045(uuid) TO authenticated;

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
  RAISE EXCEPTION 'providers guard check failed: not rejected: %', p_sql;
END $f$;

-- #1071 (170): browsers have no INSERT on provider_id, so an insert naming it fails on the grant, before the guard.
CREATE FUNCTION pg_temp.expect_id_rejected(p_sql text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'permission denied for table providers' THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'providers guard check failed: not rejected: %', p_sql;
END $f$;

CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_rows int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> p_rows THEN
    RAISE EXCEPTION 'providers guard check failed: expected % row(s), got %: %', p_rows, v_rows, p_sql;
  END IF;
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid), pg_temp.expect_rejected(text), pg_temp.expect_id_rejected(text),
  pg_temp.expect_rows(text, int)
  TO anon, authenticated, service_role;

DO $$
DECLARE
  v_owner constant uuid := '00000000-0000-0000-0000-000000001045';
  v_victim constant uuid := '00000000-0000-0000-0000-000000002045';
  v_admin constant uuid := '00000000-0000-0000-0000-000000003045';
  v_mod constant uuid := '00000000-0000-0000-0000-000000004045';
  v_pid constant uuid := '10000000-0000-0000-0000-000000001045';
  v_unclaimed constant uuid := '10000000-0000-0000-0000-000000002045';
  v_halal constant uuid := '10000000-0000-0000-0000-000000003045';
  v_sql text;
  r public.providers;
BEGIN
  SELECT * INTO r FROM public.providers WHERE provider_id = v_pid;

  -- Owner: changing any protected column is rejected (single-row, multi-row, upsert).
  PERFORM pg_temp.as_user(v_owner);
  FOREACH v_sql IN ARRAY ARRAY[
    format('UPDATE public.providers SET user_created_id = %L WHERE provider_id = %L', v_victim, v_pid),
    format('UPDATE public.providers SET user_created_id = %L', v_victim),
    format('UPDATE public.providers SET provider_id = %L WHERE provider_id = %L', v_victim, v_pid),
    format('UPDATE public.providers SET provider_owner_id = %L WHERE provider_id = %L', v_victim, v_pid),
    format('UPDATE public.providers SET provider_owner_id = NULL WHERE provider_id = %L', v_pid),
    format('UPDATE public.providers SET review_status = %L WHERE provider_id = %L', 'approved', v_pid),
    format('UPDATE public.providers SET reviewed_by = %L WHERE provider_id = %L', v_owner, v_pid),
    format('UPDATE public.providers SET reviewed_at = now() WHERE provider_id = %L', v_pid)
  ] LOOP
    PERFORM pg_temp.expect_rejected(v_sql);
  END LOOP;
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id) VALUES (%L, %L, %L, %L) '
    'ON CONFLICT (provider_id) DO UPDATE SET user_created_id = %L', v_pid, 'x', 'food', v_owner, v_victim));

  -- Owner: re-sending unchanged protected values with a normal edit succeeds; so does a plain edit.
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_name = %L, user_created_id = %L, provider_id = %L, provider_owner_id = %L, '
    'review_status = %L, reviewed_by = %L, reviewed_at = %L WHERE provider_id = %L',
    'Owned 1045 b', r.user_created_id, r.provider_id, r.provider_owner_id,
    r.review_status, r.reviewed_by, r.reviewed_at, v_pid), 1);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_name = %L WHERE provider_id = %L', 'Owned 1045 c', v_pid), 1);

  -- Owner: claiming an unclaimed provider is not possible (RLS hides it, or the guard rejects it).
  BEGIN
    UPDATE public.providers SET provider_owner_id = v_owner WHERE provider_id = v_unclaimed;
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- SECURITY DEFINER writer called by the owner (halal guard, flag for revision) succeeds.
  PERFORM public.flag_stub_1045(v_pid);
  -- Real halal guard (162): owner's halal answer change flips the approved provider to needs_revision.
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.food_providers SET no_alcohol = false WHERE provider_id = %L', v_halal), 1);

  PERFORM set_config('role', 'postgres', true);
  IF (SELECT provider_owner_id FROM public.providers WHERE provider_id = v_unclaimed) IS NOT NULL THEN
    RAISE EXCEPTION 'providers guard check failed: owner claimed an unclaimed provider';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.providers WHERE provider_id = v_pid AND provider_name = 'Owned 1045 c'
                 AND user_created_id = v_owner AND provider_owner_id = v_owner AND review_status = 'needs_revision') THEN
    RAISE EXCEPTION 'providers guard check failed: owner edits or definer writer';
  END IF;
  IF (SELECT review_status FROM public.providers WHERE provider_id = v_halal) <> 'needs_revision' THEN
    RAISE EXCEPTION 'providers guard check failed: real halal guard did not flip the provider';
  END IF;

  -- Admin and moderator: protected columns can change.
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET review_status = %L, reviewed_by = %L, reviewed_at = now(), user_created_id = %L '
    'WHERE provider_id = %L', 'rejected', v_admin, v_victim, v_pid), 1);
  PERFORM pg_temp.as_user(v_mod);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET review_status = %L, reviewed_by = %L, provider_owner_id = %L, user_created_id = %L '
    'WHERE provider_id = %L', 'needs_revision', v_mod, v_victim, v_owner, v_pid), 1);

  -- Service role: claim (NULL to owner) and provider_id change succeed.
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_owner_id = %L WHERE provider_id = %L', v_owner, v_unclaimed), 1);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_id = %L WHERE provider_id = %L', '20000000-0000-0000-0000-000000002045', v_unclaimed), 1);

  -- Insert: provider_id equal to a user id is rejected for authenticated and anon (since #1071 by the grant).
  PERFORM pg_temp.as_user(v_owner);
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id) VALUES (%L, %L, %L, %L)',
    v_victim, 'Spoof 1045', 'food', v_owner));
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id) VALUES (%L, %L, %L, %L)',
    v_owner, 'Spoof 1045', 'food', v_owner));
  -- Insert: anything but a plain pending submission is rejected.
  FOREACH v_sql IN ARRAY ARRAY[
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, review_status) VALUES (%L, %L, %L, %L)',
           'Approved 1045', 'food', v_owner, 'approved'),
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, reviewed_by) VALUES (%L, %L, %L, %L)',
           'Reviewed 1045', 'food', v_owner, v_admin),
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, reviewed_at) VALUES (%L, %L, %L, now())',
           'Reviewed at 1045', 'food', v_owner),
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, provider_owner_id) VALUES (%L, %L, %L, %L)',
           'Victim owned 1045', 'food', v_owner, v_victim)
  ] LOOP
    PERFORM pg_temp.expect_rejected(v_sql);
  END LOOP;
  -- Normal pending insert succeeds, as a recommendation and as the owner.
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_name, listing_type, user_created_id, provider_owner_id) VALUES (%L, %L, %L, %L)',
    'Own 1045', 'food', v_owner, v_owner), 1);
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_name, listing_type, user_created_id) VALUES (%L, %L, %L)',
    'Normal 1045', 'food', v_owner), 1);
  -- #1071: the same insert with a chosen provider_id is rejected.
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id) VALUES (%L, %L, %L, %L)',
    '30000000-0000-0000-0000-000000001045', 'Normal 1045', 'food', v_owner));

  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  PERFORM set_config('role', 'anon', true);
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type) VALUES (%L, %L, %L)',
    v_victim, 'Spoof anon 1045', 'food'));  -- since #1071 the grant rejects it before RLS or the guard.
  PERFORM pg_temp.expect_rejected(format(
    'INSERT INTO public.providers (provider_name, listing_type, review_status) VALUES (%L, %L, %L)',
    'Approved anon 1045', 'food', 'approved'));

  -- Admin in a browser session: since #1071 no chosen provider_id on INSERT (UPDATE stays allowed by 166).
  -- Service role is not blocked.
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type) VALUES (%L, %L, %L)',
    v_victim, 'Admin 1045', 'food'));
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type) VALUES (%L, %L, %L)',
    v_mod, 'Service 1045', 'food'), 1);

  PERFORM set_config('role', 'postgres', true);
  RAISE NOTICE 'providers guard checks: all passed';
END $$;

ROLLBACK;
