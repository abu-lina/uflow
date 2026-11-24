-- #1021: Storage policies from migrations 160 and 163 against the real storage schema. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-storage-policies.sql
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('a1021000-0000-4000-8000-000000000001', 'owner-1021@test.local'),
  ('a1021000-0000-4000-8000-000000000002', 'other-1021@test.local'),
  ('a1021000-0000-4000-8000-000000000003', 'admin-1021@test.local');
INSERT INTO public.users (user_id, email, role) VALUES
  ('a1021000-0000-4000-8000-000000000001', 'owner-1021@test.local', 'user'),
  ('a1021000-0000-4000-8000-000000000002', 'other-1021@test.local', 'user'),
  ('a1021000-0000-4000-8000-000000000003', 'admin-1021@test.local', 'admin')
ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role;
INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES
  ('provider-images', 'providers/a1021000-0000-4000-8000-000000000001-mine.jpg', 'a1021000-0000-4000-8000-000000000001'),
  ('provider-certificates', 'certificates/a1021000-0000-4000-8000-000000000001-c.pdf', NULL);

-- Runs one statement as role/sub; returns affected rows, or -1 when RLS refuses it.
CREATE FUNCTION pg_temp.try_as(p_role text, p_sub text, p_sql text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE
  n int;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', p_role)::text, true);
  -- The Storage API sets this before its deletes; protect_delete() refuses direct SQL deletes otherwise.
  PERFORM set_config('storage.allow_delete_query', 'true', true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  BEGIN
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
  EXCEPTION WHEN insufficient_privilege THEN
    n := -1;
  END;
  RESET ROLE;
  RETURN n;
END $$;

-- Rows of a bucket visible to role/sub.
CREATE FUNCTION pg_temp.count_as(p_role text, p_sub text, p_bucket text) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  n bigint;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_sub, 'role', p_role)::text, true);
  EXECUTE format('SET LOCAL ROLE %I', p_role);
  SELECT count(*) INTO n FROM storage.objects WHERE bucket_id = p_bucket;
  RESET ROLE;
  RETURN n;
END $$;

DO $$
DECLARE
  o  text := 'a1021000-0000-4000-8000-000000000001';
  x  text := 'a1021000-0000-4000-8000-000000000002';
  a  text := 'a1021000-0000-4000-8000-000000000003';
  n  int;
  ins text := 'INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES (%L, %L, %L)';
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname NOT LIKE '1021 %'
      AND concat_ws(' ', qual, with_check) ~ '''(provider-images|community-service-images|zakat-images|provider-certificates)'''
  ) THEN
    RAISE EXCEPTION 'a policy outside migration 160 covers one of the four buckets';
  END IF;

  IF pg_temp.try_as('anon', '', format(ins, 'provider-images', 'providers/anon-x.jpg', NULL)) <> -1 THEN
    RAISE EXCEPTION 'signed-out upload to provider-images was accepted';
  END IF;
  IF pg_temp.try_as('anon', '', format(ins, 'community-service-images', 'community-services/anon-x.jpg', NULL)) <> -1 THEN
    RAISE EXCEPTION 'signed-out upload to community-service-images was accepted';
  END IF;
  IF pg_temp.try_as('authenticated', o, format(ins, 'provider-images', 'providers/' || x || '-x.jpg', o)) <> -1 THEN
    RAISE EXCEPTION 'upload under another user''s prefix was accepted';
  END IF;
  IF pg_temp.try_as('authenticated', o, format(ins, 'provider-images', 'providers/' || o || '-x.jpg', o)) <> 1 THEN
    RAISE EXCEPTION 'upload under own prefix was refused';
  END IF;
  IF pg_temp.try_as('authenticated', a, format(ins, 'community-service-images', 'any/name.jpg', a)) <> 1 THEN
    RAISE EXCEPTION 'admin upload with any name was refused';
  END IF;
  IF pg_temp.try_as('authenticated', a, format(ins, 'zakat-images', a || '-x.jpg', a)) <> -1 THEN
    RAISE EXCEPTION 'write to zakat-images was accepted';
  END IF;
  IF pg_temp.try_as('authenticated', a, format(ins, 'provider-certificates', 'certificates/' || a || '-c.pdf', a)) <> -1 THEN
    RAISE EXCEPTION 'browser write to provider-certificates was accepted';
  END IF;

  n := pg_temp.try_as('authenticated', x, format(
    'DELETE FROM storage.objects WHERE bucket_id = %L AND name = %L', 'provider-images', 'providers/' || o || '-mine.jpg'));
  IF n <> 0 THEN RAISE EXCEPTION 'another user deleted the owner''s image (%)', n; END IF;
  n := pg_temp.try_as('authenticated', o, format(
    'UPDATE storage.objects SET metadata = ''{}'' WHERE bucket_id = %L AND name = %L', 'provider-images', 'providers/' || o || '-mine.jpg'));
  IF n <> 1 THEN RAISE EXCEPTION 'owner could not replace their image (%)', n; END IF;
  n := pg_temp.try_as('authenticated', o, format(
    'DELETE FROM storage.objects WHERE bucket_id = %L AND name = %L', 'provider-images', 'providers/' || o || '-mine.jpg'));
  IF n <> 1 THEN RAISE EXCEPTION 'owner could not delete their image (%)', n; END IF;

  -- #1044 (migration 163): certificates are read only through the server route.
  IF EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = '1021 provider-certificates: signed-in read'
  ) THEN
    RAISE EXCEPTION 'the signed-in read policy on provider-certificates is still there (migration 163 not applied)';
  END IF;
  IF pg_temp.count_as('authenticated', x, 'provider-certificates') <> 0 THEN
    RAISE EXCEPTION 'signed-in user read a certificate';
  END IF;
  IF pg_temp.count_as('authenticated', o, 'provider-certificates') <> 0 THEN
    RAISE EXCEPTION 'signed-in uploader read their certificate';
  END IF;
  IF pg_temp.count_as('anon', '', 'provider-certificates') <> 0 THEN
    RAISE EXCEPTION 'signed-out visitor read a certificate';
  END IF;

  RAISE NOTICE 'storage policies: all checks passed';
END $$;

ROLLBACK;
