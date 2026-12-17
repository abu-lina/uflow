-- #1071: browsers (anon, authenticated) cannot choose provider_id on insert; upsert_joinhalal_providers is
-- service_role only. LOCAL DB ONLY, always rolls back. Needs migration 170.
-- INSERT only: browser-session admin/moderator UPDATE of provider_id is still allowed by 166, out of scope here.
-- Not tested: 170's abort on a different upsert_joinhalal_providers signature. The block sits in a migration
-- with its own COMMIT, so running it here could commit fixture changes; it is the 157 pattern, reviewed by hand.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-providers-id-reuse-1071.sql
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000001071', 'owner-1071@example.com'),
  ('00000000-0000-0000-0000-000000002071', 'admin-1071@example.com'),
  ('00000000-0000-0000-0000-000000003071', 'mod-1071@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email)
VALUES ('00000000-0000-0000-0000-000000001071', 'owner-1071@example.com'),
       ('00000000-0000-0000-0000-000000002071', 'admin-1071@example.com'),
       ('00000000-0000-0000-0000-000000003071', 'mod-1071@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000002071';
UPDATE public.users SET role = 'moderator' WHERE user_id = '00000000-0000-0000-0000-000000003071';

-- The owner's existing listing, created by a server path with its own id.
INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id)
VALUES ('10000000-0000-0000-0000-000000001071', 'Owned 1071', 'food',
        '00000000-0000-0000-0000-000000001071', '00000000-0000-0000-0000-000000001071');

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $f$;

-- Rejected by the missing column grant itself (42501, permission denied), not by RLS or a guard trigger.
CREATE FUNCTION pg_temp.expect_id_rejected(p_sql text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'permission denied for table providers' THEN RAISE; END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1071 check failed: not rejected: %', p_sql;
END $f$;

CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_rows int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> p_rows THEN
    RAISE EXCEPTION '#1071 check failed: expected % row(s), got %: %', p_rows, v_rows, p_sql;
  END IF;
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid), pg_temp.expect_id_rejected(text), pg_temp.expect_rows(text, int)
  TO anon, authenticated, service_role;

DO $$
DECLARE
  v_owner constant uuid := '00000000-0000-0000-0000-000000001071';
  v_admin constant uuid := '00000000-0000-0000-0000-000000002071';
  v_mod constant uuid := '00000000-0000-0000-0000-000000003071';
  v_pid constant uuid := '10000000-0000-0000-0000-000000001071';
  v_new constant uuid := '20000000-0000-0000-0000-000000001071';
BEGIN
  PERFORM pg_temp.as_user(v_owner);

  -- Owner inserts a pending row without provider_id: succeeds and gets a system id.
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_name, listing_type, user_created_id, provider_owner_id) VALUES (%L, %L, %L, %L)',
    'Fresh 1071', 'food', v_owner, v_owner), 1);
  -- Multi-row, as PostgREST sends a batch.
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_name, listing_type, user_created_id) VALUES (%L, %L, %L), (%L, %L, %L)',
    'Batch a 1071', 'food', v_owner, 'Batch b 1071', 'food', v_owner), 2);

  -- Owner inserts with an explicit provider_id: rejected (new id, and as an upsert).
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id) VALUES (%L, %L, %L, %L)',
    v_new, 'Chosen id 1071', 'food', v_owner));
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id) VALUES (%L, %L, %L, %L) '
    'ON CONFLICT (provider_id) DO UPDATE SET provider_name = EXCLUDED.provider_name',
    v_pid, 'Upsert 1071', 'food', v_owner));

  -- Owner deletes their own row: still allowed. Re-inserting with the deleted id: rejected.
  PERFORM pg_temp.expect_rows(format('DELETE FROM public.providers WHERE provider_id = %L', v_pid), 1);
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id) '
    'VALUES (%L, %L, %L, %L, %L)', v_pid, 'Reused 1071', 'food', v_owner, v_owner));

  -- Anon with an explicit id: rejected.
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  PERFORM set_config('role', 'anon', true);
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type) VALUES (%L, %L, %L)',
    v_new, 'Anon 1071', 'food'));

  -- Admin and moderator in a browser session are the authenticated role too, so an explicit id is rejected
  -- for them as well. Changed by #1071: before, the 164 guard let them through. Admin routes use service_role.
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type) VALUES (%L, %L, %L)',
    v_new, 'Admin 1071', 'food'));
  -- Without an id an admin insert still works (an approved row too: the guards exempt admins).
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_name, listing_type, review_status) VALUES (%L, %L, %L)',
    'Admin approved 1071', 'food', 'approved'), 1);
  PERFORM pg_temp.as_user(v_mod);
  PERFORM pg_temp.expect_id_rejected(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type) VALUES (%L, %L, %L)',
    v_new, 'Mod 1071', 'food'));

  -- Server paths: service_role and postgres choose their own ids.
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type) VALUES (%L, %L, %L)',
    v_new, 'Service 1071', 'food'), 1);
  PERFORM set_config('role', 'postgres', true);
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type) VALUES (%L, %L, %L)',
    v_pid, 'Postgres 1071', 'food'), 1);

  -- No table-level INSERT for browsers or PUBLIC (a PUBLIC grant would reopen provider_id for everyone),
  -- and no PUBLIC column grant either.
  IF has_table_privilege('anon', 'public.providers', 'INSERT')
     OR has_table_privilege('authenticated', 'public.providers', 'INSERT') THEN
    RAISE EXCEPTION '#1071 check failed: anon or authenticated has table-level INSERT on providers';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c, aclexplode(c.relacl) a
              WHERE c.oid = 'public.providers'::regclass AND a.grantee = 0 AND a.privilege_type = 'INSERT')
     OR EXISTS (SELECT 1 FROM pg_attribute t, aclexplode(t.attacl) a
                 WHERE t.attrelid = 'public.providers'::regclass AND a.grantee = 0 AND a.privilege_type = 'INSERT') THEN
    RAISE EXCEPTION '#1071 check failed: PUBLIC has INSERT on providers';
  END IF;
  IF NOT has_any_column_privilege('authenticated', 'public.providers', 'INSERT')
     OR has_column_privilege('anon', 'public.providers', 'provider_id', 'INSERT')
     OR has_column_privilege('authenticated', 'public.providers', 'provider_id', 'INSERT') THEN
    RAISE EXCEPTION '#1071 check failed: browser INSERT grants on providers are not "every column but provider_id"';
  END IF;
  -- Every other column stays insertable by browsers: the grant only drops provider_id.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns c, unnest(ARRAY['anon', 'authenticated']) AS r(role)
     WHERE c.table_schema = 'public' AND c.table_name = 'providers' AND c.is_generated = 'NEVER'
       AND c.column_name <> 'provider_id'
       AND NOT has_column_privilege(r.role, 'public.providers', c.column_name, 'INSERT')
  ) THEN
    RAISE EXCEPTION '#1071 check failed: a providers column other than provider_id lost its browser INSERT grant';
  END IF;

  -- upsert_joinhalal_providers: only service_role (scripts/import-joinhalal.ts) may execute it.
  IF has_function_privilege('anon', 'public.upsert_joinhalal_providers(jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.upsert_joinhalal_providers(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '#1071 check failed: anon or authenticated can execute upsert_joinhalal_providers';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.upsert_joinhalal_providers(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION '#1071 check failed: service_role cannot execute upsert_joinhalal_providers';
  END IF;

  RAISE NOTICE '#1071 provider_id insert checks: all passed';
END $$;

ROLLBACK;
