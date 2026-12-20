-- #1069: anon and authenticated have no TRUNCATE, TRIGGER or REFERENCES on providers, food_providers,
-- store_providers, ummah_providers; SELECT, INSERT, UPDATE, DELETE stay. LOCAL DB ONLY, always rolls back.
-- Needs migration 173 applied. Run it with `npm run db:test` (run-all.sh anchors DB_URL to a local database).
-- Not checked here, both covered by #1177: MAINTAIN (PG17+), and tables other than this fixed list of four.
\set ON_ERROR_STOP on

-- Refuse anything but the local stack before touching the DB (this file re-applies 173 and writes fixtures).
-- Same hosts as run-all.sh: a TCP connection to exactly 127.0.0.1, localhost or ::1 (no Unix socket path), and the
-- server must report a loopback or private address. Neither check can tell a tunnel on 127.0.0.1 from local.
SELECT :'HOST' IN ('127.0.0.1', 'localhost', '::1')
       AND coalesce(inet_server_addr() <<= ANY (ARRAY['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12',
                                                     '192.168.0.0/16', '::1/128']::inet[]), false)
       AS is_local_db \gset
\if :is_local_db
\else
  DO $$ BEGIN RAISE EXCEPTION '#1069 test refused: not a local DB (loopback host required)'; END $$;
\endif

CREATE FUNCTION pg_temp.check_privileges(p_when text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
  v_role text;
  v_tbl text;
  v_priv text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_tbl IN ARRAY ARRAY['public.providers', 'public.food_providers', 'public.store_providers',
                                 'public.ummah_providers'] LOOP
      FOREACH v_priv IN ARRAY ARRAY['TRUNCATE', 'TRIGGER', 'REFERENCES'] LOOP
        IF has_table_privilege(v_role, v_tbl, v_priv) THEN
          RAISE EXCEPTION '#1069 (%): % still has % on %', p_when, v_role, v_priv, v_tbl;
        END IF;
      END LOOP;
      -- REFERENCES can also be granted per column.
      IF has_any_column_privilege(v_role, v_tbl, 'REFERENCES') THEN
        RAISE EXCEPTION '#1069 (%): % still has column REFERENCES on %', p_when, v_role, v_tbl;
      END IF;
      FOREACH v_priv IN ARRAY ARRAY['SELECT', 'UPDATE', 'DELETE'] LOOP
        IF NOT has_table_privilege(v_role, v_tbl, v_priv) THEN
          RAISE EXCEPTION '#1069 (%): % lost % on %', p_when, v_role, v_priv, v_tbl;
        END IF;
      END LOOP;
      -- providers INSERT is per column since 170 (every column but provider_id); the others keep table INSERT.
      IF v_tbl = 'public.providers' THEN
        IF NOT has_column_privilege(v_role, v_tbl, 'provider_name', 'INSERT')
           OR has_column_privilege(v_role, v_tbl, 'provider_id', 'INSERT') THEN
          RAISE EXCEPTION '#1069 (%): % providers INSERT changed from the 170 column grants', p_when, v_role;
        END IF;
      ELSIF NOT has_table_privilege(v_role, v_tbl, 'INSERT') THEN
        RAISE EXCEPTION '#1069 (%): % lost INSERT on %', p_when, v_role, v_tbl;
      END IF;
    END LOOP;
  END LOOP;
END $f$;

-- Checked on the migrated DB before re-applying 173: a later migration that re-grants fails here in CI.
SELECT pg_temp.check_privileges('migrated DB');

-- Safe to re-run (it is hand-applied on UAT and prod). 173 has its own BEGIN/COMMIT, so it runs outside the
-- fixture transaction below; it only revokes, so on a migrated DB the re-run changes nothing.
\ir ../../supabase/migrations/173_issue1069_revoke_provider_table_ddl_privileges.sql
-- proves re-run is safe
\ir ../../supabase/migrations/173_issue1069_revoke_provider_table_ddl_privileges.sql
SELECT pg_temp.check_privileges('after re-run');

BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000001069', 'owner-1069@example.com'),
  ('00000000-0000-0000-0000-000000003069', 'admin-1069@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email)
VALUES ('00000000-0000-0000-0000-000000001069', 'owner-1069@example.com'),
       ('00000000-0000-0000-0000-000000003069', 'admin-1069@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000003069';
INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id)
VALUES ('10000000-0000-0000-0000-000000001069', 'Owned 1069', 'store',
        '00000000-0000-0000-0000-000000001069', '00000000-0000-0000-0000-000000001069');
INSERT INTO public.food_providers (provider_id) VALUES ('10000000-0000-0000-0000-000000001069');

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $f$;

CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_rows int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> p_rows THEN
    RAISE EXCEPTION '#1069 check failed: expected % row(s), got %: %', p_rows, v_rows, p_sql;
  END IF;
END $f$;

CREATE FUNCTION pg_temp.expect_no_privilege(p_sql text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN insufficient_privilege THEN
    RETURN;
  END;
  RAISE EXCEPTION '#1069 check failed: not rejected: %', p_sql;
END $f$;

GRANT EXECUTE ON FUNCTION pg_temp.as_user(uuid), pg_temp.expect_rows(text, int), pg_temp.expect_no_privilege(text)
  TO anon, authenticated;

-- Owner and admin browser sessions still update providers.
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000001069');
SELECT pg_temp.expect_rows($$UPDATE public.providers SET provider_name = 'Owner edit 1069'
                             WHERE provider_id = '10000000-0000-0000-0000-000000001069'$$, 1);
RESET role;
SELECT pg_temp.as_user('00000000-0000-0000-0000-000000003069');
SELECT pg_temp.expect_rows($$UPDATE public.providers SET provider_name = 'Admin edit 1069'
                             WHERE provider_id = '10000000-0000-0000-0000-000000001069'$$, 1);

-- TRUNCATE ignores RLS; it is now refused outright.
SELECT pg_temp.expect_no_privilege('TRUNCATE public.providers CASCADE');
SELECT pg_temp.expect_no_privilege('TRUNCATE public.food_providers');
SELECT pg_temp.expect_no_privilege('TRUNCATE public.store_providers');
SELECT pg_temp.expect_no_privilege('TRUNCATE public.ummah_providers');
RESET role;
SET LOCAL role anon;
SELECT pg_temp.expect_no_privilege('TRUNCATE public.providers CASCADE');
SELECT pg_temp.expect_no_privilege('TRUNCATE public.food_providers');
SELECT pg_temp.expect_no_privilege('TRUNCATE public.store_providers');
SELECT pg_temp.expect_no_privilege('TRUNCATE public.ummah_providers');
RESET role;

ROLLBACK;
\echo '#1069 provider table privileges: all checks passed'
