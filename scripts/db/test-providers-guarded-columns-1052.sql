-- #1052: owner writes to more admin/system-only provider columns are rejected. LOCAL DB ONLY, always rolls back.
-- Needs migrations 164 and 166 applied.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-providers-guarded-columns-1052.sql
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000001052', 'owner-1052@example.com'),
  ('00000000-0000-0000-0000-000000003052', 'admin-1052@example.com'),
  ('00000000-0000-0000-0000-000000004052', 'mod-1052@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email)
VALUES ('00000000-0000-0000-0000-000000001052', 'owner-1052@example.com'),
       ('00000000-0000-0000-0000-000000003052', 'admin-1052@example.com'),
       ('00000000-0000-0000-0000-000000004052', 'mod-1052@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000003052';
UPDATE public.users SET role = 'moderator' WHERE user_id = '00000000-0000-0000-0000-000000004052';

-- Owned store provider with stored values in every guarded column.
INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id,
                              review_feedback, import_source, import_source_id, import_source_url,
                              last_enriched_at, enrichment_eligible)
VALUES ('10000000-0000-0000-0000-000000001052', 'Owned 1052', 'store',
        '00000000-0000-0000-0000-000000001052', '00000000-0000-0000-0000-000000001052',
        'Please add photos', 'joinhalal', 'jh-1052', 'https://example.com/jh-1052',
        '2026-01-01T00:00:00Z', false);
INSERT INTO public.store_providers (provider_id, has_certificate, certificate_url)
VALUES ('10000000-0000-0000-0000-000000001052', true, 'certificates/10000000-0000-0000-0000-000000001052-a.pdf');
INSERT INTO public.food_providers (provider_id, has_certificate, certificate_url)
VALUES ('10000000-0000-0000-0000-000000001052', true, 'certificates/10000000-0000-0000-0000-000000001052-a.pdf');
-- Owned store provider without an extension row, for the insert checks.
INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id)
VALUES ('10000000-0000-0000-0000-000000002052', 'Owned bare 1052', 'store',
        '00000000-0000-0000-0000-000000001052', '00000000-0000-0000-0000-000000001052');

-- Stand-ins for any owner write path to the extension tables (local has none), rolled back.
-- UPDATE needs the row visible to every tested role; migrations give anon no SELECT on these pending rows.
CREATE POLICY "any select 1052" ON public.store_providers FOR SELECT USING (true);
CREATE POLICY "any select 1052" ON public.food_providers FOR SELECT USING (true);
-- Any-writer UPDATE stand-ins: cover owner and admin; the guard trigger is what is under test.
CREATE POLICY "any update 1052" ON public.store_providers FOR UPDATE USING (true);
CREATE POLICY "any update 1052" ON public.food_providers FOR UPDATE USING (true);
CREATE POLICY "owner insert 1052" ON public.store_providers FOR INSERT WITH CHECK (EXISTS (
  SELECT 1 FROM public.providers p WHERE p.provider_id = store_providers.provider_id AND p.provider_owner_id = auth.uid()));
CREATE POLICY "owner insert 1052" ON public.food_providers FOR INSERT WITH CHECK (EXISTS (
  SELECT 1 FROM public.providers p WHERE p.provider_id = food_providers.provider_id AND p.provider_owner_id = auth.uid()));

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
  RAISE EXCEPTION '#1052 guard check failed: not rejected: %', p_sql;
END $f$;

CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_rows int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> p_rows THEN
    RAISE EXCEPTION '#1052 guard check failed: expected % row(s), got %: %', p_rows, v_rows, p_sql;
  END IF;
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid), pg_temp.expect_rejected(text), pg_temp.expect_rows(text, int)
  TO anon, authenticated, service_role;

DO $$
DECLARE
  v_owner constant uuid := '00000000-0000-0000-0000-000000001052';
  v_admin constant uuid := '00000000-0000-0000-0000-000000003052';
  v_mod constant uuid := '00000000-0000-0000-0000-000000004052';
  v_pid constant uuid := '10000000-0000-0000-0000-000000001052';
  v_bare constant uuid := '10000000-0000-0000-0000-000000002052';
  v_sql text;
  r public.providers;
BEGIN
  SELECT * INTO r FROM public.providers WHERE provider_id = v_pid;

  -- AC1: owner updating any guarded column is rejected.
  PERFORM pg_temp.as_user(v_owner);
  FOREACH v_sql IN ARRAY ARRAY[
    format('UPDATE public.providers SET review_feedback = %L WHERE provider_id = %L', 'all good', v_pid),
    format('UPDATE public.providers SET review_feedback = NULL WHERE provider_id = %L', v_pid),
    format('UPDATE public.providers SET listing_type = %L WHERE provider_id = %L', 'food', v_pid),
    format('UPDATE public.providers SET import_source = NULL WHERE provider_id = %L', v_pid),
    format('UPDATE public.providers SET import_source_id = %L WHERE provider_id = %L', 'jh-other', v_pid),
    format('UPDATE public.providers SET import_source_url = %L WHERE provider_id = %L', 'https://evil.example', v_pid),
    format('UPDATE public.providers SET last_enriched_at = NULL WHERE provider_id = %L', v_pid),
    format('UPDATE public.providers SET enrichment_eligible = true WHERE provider_id = %L', v_pid)
  ] LOOP
    PERFORM pg_temp.expect_rejected(v_sql);
  END LOOP;

  -- AC1: owner updating other columns succeeds.
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_name = %L, created_at = now() WHERE provider_id = %L', 'Owned 1052 b', v_pid), 1);

  -- AC2: owner re-sending the unchanged stored value of every guarded column succeeds.
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_name = %L, review_feedback = %L, listing_type = %L, import_source = %L, '
    'import_source_id = %L, import_source_url = %L, last_enriched_at = %L, enrichment_eligible = %L '
    'WHERE provider_id = %L',
    'Owned 1052 c', r.review_feedback, r.listing_type, r.import_source, r.import_source_id, r.import_source_url,
    r.last_enriched_at, r.enrichment_eligible, v_pid), 1);

  -- AC4: authenticated insert with a guarded column set, or review_status other than pending, is rejected.
  FOREACH v_sql IN ARRAY ARRAY[
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, review_status) VALUES (%L, %L, %L, %L)',
           'Needs revision 1052', 'food', v_owner, 'needs_revision'),
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, review_feedback) VALUES (%L, %L, %L, %L)',
           'Feedback 1052', 'food', v_owner, 'pre-approved'),
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, import_source) VALUES (%L, %L, %L, %L)',
           'Import 1052', 'food', v_owner, 'joinhalal'),
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, import_source_id) VALUES (%L, %L, %L, %L)',
           'Import id 1052', 'food', v_owner, 'jh-1052'),
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, import_source_url) VALUES (%L, %L, %L, %L)',
           'Import url 1052', 'food', v_owner, 'https://example.com'),
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, last_enriched_at) VALUES (%L, %L, %L, now())',
           'Enriched 1052', 'food', v_owner),
    format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, enrichment_eligible) VALUES (%L, %L, %L, false)',
           'Not eligible 1052', 'food', v_owner)
  ] LOOP
    PERFORM pg_temp.expect_rejected(v_sql);
  END LOOP;

  -- AC4: a plain pending insert succeeds (listing_type is required, so it is never a guarded insert value).
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_name, listing_type, user_created_id, provider_owner_id) VALUES (%L, %L, %L, %L)',
    'Plain 1052', 'food', v_owner, v_owner), 1);

  -- AC4: anon is guarded too.
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  PERFORM set_config('role', 'anon', true);
  PERFORM pg_temp.expect_rejected(format(
    'INSERT INTO public.providers (provider_name, listing_type, import_source) VALUES (%L, %L, %L)',
    'Anon 1052', 'food', 'joinhalal'));
  -- Anon UPDATE: no RLS update path on providers, so no row changes.
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET review_feedback = %L WHERE provider_id = %L', 'anon', v_pid), 0);

  -- Hostile JWT: an owner claiming admin in user_metadata/app_metadata is still rejected (role comes from public.users).
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated',
    'user_metadata', json_build_object('role', 'admin'), 'app_metadata', json_build_object('role', 'admin'))::text, true);
  PERFORM set_config('role', 'authenticated', true);
  PERFORM pg_temp.expect_rejected(format(
    'UPDATE public.providers SET review_feedback = %L WHERE provider_id = %L', 'forged', v_pid));
  PERFORM pg_temp.expect_rejected(format(
    'INSERT INTO public.providers (provider_name, listing_type, user_created_id, import_source) VALUES (%L, %L, %L, %L)',
    'Forged 1052', 'food', v_owner, 'joinhalal'));

  -- Moderator is exempt like admin.
  PERFORM pg_temp.as_user(v_mod);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET review_feedback = %L, import_source_id = %L WHERE provider_id = %L', 'mod', 'jh-mod', v_pid), 1);

  -- AC3: admin updates every guarded column.
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET review_feedback = %L, listing_type = %L, import_source = NULL, import_source_id = NULL, '
    'import_source_url = NULL, last_enriched_at = now(), enrichment_eligible = true WHERE provider_id = %L',
    'ok', 'ummah', v_pid), 1);

  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM public.providers WHERE provider_id = v_pid AND provider_name = 'Owned 1052 c'
                 AND review_feedback = 'ok' AND listing_type = 'ummah' AND enrichment_eligible) THEN
    RAISE EXCEPTION '#1052 guard check failed: owner or admin edits did not land';
  END IF;
  RAISE NOTICE '#1052 guard checks: all passed';
END $$;

-- Certificate columns, same checks on both extension tables.
DO $$
DECLARE
  v_owner constant uuid := '00000000-0000-0000-0000-000000001052';
  v_admin constant uuid := '00000000-0000-0000-0000-000000003052';
  v_mod constant uuid := '00000000-0000-0000-0000-000000004052';
  v_pid constant uuid := '10000000-0000-0000-0000-000000001052';
  v_bare constant uuid := '10000000-0000-0000-0000-000000002052';
  v_t text;
  v_sql text;
  v_has boolean;
  v_url text;
BEGIN
  FOREACH v_t IN ARRAY ARRAY['store_providers', 'food_providers'] LOOP
    PERFORM set_config('role', 'postgres', true);
    EXECUTE format('SELECT has_certificate, certificate_url FROM public.%I WHERE provider_id = %L', v_t, v_pid)
      INTO v_has, v_url;

    PERFORM pg_temp.as_user(v_owner);
    -- AC1 and AC4: owner update or insert of a certificate column is rejected, including upsert.
    FOREACH v_sql IN ARRAY ARRAY[
      format('UPDATE public.%I SET has_certificate = false WHERE provider_id = %L', v_t, v_pid),
      format('UPDATE public.%I SET certificate_url = %L WHERE provider_id = %L', v_t, 'certificates/x.pdf', v_pid),
      format('INSERT INTO public.%I (provider_id, has_certificate) VALUES (%L, true)', v_t, v_bare),
      format('INSERT INTO public.%I (provider_id, certificate_url) VALUES (%L, %L)', v_t, v_bare, 'certificates/x.pdf'),
      format('INSERT INTO public.%I (provider_id, no_pork) VALUES (%L, true) '
             'ON CONFLICT (provider_id) DO UPDATE SET has_certificate = false', v_t, v_pid)
    ] LOOP
      PERFORM pg_temp.expect_rejected(v_sql);
    END LOOP;
    -- AC1 and AC2: other columns, and re-sent stored certificate values, succeed; a plain insert succeeds.
    PERFORM pg_temp.expect_rows(format(
      'UPDATE public.%I SET no_pork = true, has_certificate = %L, certificate_url = %L WHERE provider_id = %L',
      v_t, v_has, v_url, v_pid), 1);
    PERFORM pg_temp.expect_rows(format('INSERT INTO public.%I (provider_id, no_pork) VALUES (%L, true)', v_t, v_bare), 1);

    -- Anon UPDATE reaches the guard through the any-writer stand-in policy and is rejected.
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
    PERFORM set_config('role', 'anon', true);
    PERFORM pg_temp.expect_rejected(format(
      'UPDATE public.%I SET certificate_url = %L WHERE provider_id = %L', v_t, 'certificates/anon.pdf', v_pid));

    -- Moderator is exempt like admin.
    PERFORM pg_temp.as_user(v_mod);
    PERFORM pg_temp.expect_rows(format(
      'UPDATE public.%I SET certificate_url = %L WHERE provider_id = %L', v_t, 'certificates/mod.pdf', v_pid), 1);

    -- AC3: admin changes certificate columns; service role is not guarded.
    PERFORM pg_temp.as_user(v_admin);
    PERFORM pg_temp.expect_rows(format(
      'UPDATE public.%I SET has_certificate = false, certificate_url = NULL WHERE provider_id = %L', v_t, v_pid), 1);
    PERFORM set_config('role', 'service_role', true);
    PERFORM pg_temp.expect_rows(format(
      'UPDATE public.%I SET has_certificate = true, certificate_url = %L WHERE provider_id = %L',
      v_t, 'certificates/y.pdf', v_pid), 1);
  END LOOP;

  PERFORM set_config('role', 'postgres', true);
  RAISE NOTICE '#1052 certificate guard checks: all passed';
END $$;

ROLLBACK;
