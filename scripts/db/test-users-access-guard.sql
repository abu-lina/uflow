-- #1035: users access guard checks. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-users-access-guard.sql
BEGIN;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000001035', 'guard-1035@example.com'),
  ('00000000-0000-0000-0000-000000002035', 'guard-2035@example.com')
ON CONFLICT (id) DO NOTHING;
-- Local databases may or may not create the profile row on signup.
INSERT INTO public.users (user_id, email)
VALUES ('00000000-0000-0000-0000-000000001035', 'guard-1035@example.com'),
       ('00000000-0000-0000-0000-000000002035', 'guard-2035@example.com')
ON CONFLICT (user_id) DO NOTHING;

DO $$
DECLARE
  v_uid constant uuid := '00000000-0000-0000-0000-000000001035';
  v_other constant uuid := '00000000-0000-0000-0000-000000002035';
  v_role text;
  v_priv text;
  v_sql text;
  v_rows int;
BEGIN
  -- Least-privilege table grants per API role.
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'] LOOP
      IF has_table_privilege(v_role, 'public.users', v_priv)
         <> (v_priv = 'SELECT' OR (v_role = 'authenticated' AND v_priv IN ('INSERT', 'UPDATE'))) THEN
        RAISE EXCEPTION 'users guard check failed: unexpected % for %', v_priv, v_role;
      END IF;
    END LOOP;
  END LOOP;

  IF (SELECT count(*) FROM pg_trigger
      WHERE tgrelid = 'public.users'::regclass AND tgname = 'guard_users_role') <> 1 THEN
    RAISE EXCEPTION 'users guard check failed: expected exactly one guard trigger';
  END IF;

  -- Protected columns unchanged for API role: single-row, multi-row and upsert updates.
  PERFORM set_config('request.jwt.claims',
    json_build_object('sub', v_uid, 'role', 'authenticated', 'email', 'guard-1035@example.com')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  FOREACH v_sql IN ARRAY ARRAY[
    format('UPDATE public.users SET role = %L WHERE user_id = %L', 'owner', v_uid),
    format('UPDATE public.users SET role = %L', 'owner'),
    format('INSERT INTO public.users (user_id, email) VALUES (%L, %L) ON CONFLICT (user_id) DO UPDATE SET role = %L',
           v_uid, 'guard-1035@example.com', 'owner'),
    format('UPDATE public.users SET email = %L WHERE user_id = %L', 'changed-1035@example.com', v_uid),
    format('INSERT INTO public.users (user_id, email) VALUES (%L, %L) ON CONFLICT (user_id) DO UPDATE SET email = %L',
           v_uid, 'guard-1035@example.com', 'changed-1035@example.com')
  ] LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'users guard check failed: not rejected for API role: %', v_sql;
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'not allowed' THEN RAISE; END IF;
    END;
  END LOOP;
  -- Updates that leave the protected columns alone allowed for API role.
  UPDATE public.users SET updated_at = '2000-01-01Z' WHERE user_id = v_uid;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN RAISE EXCEPTION 'users guard check failed: unprotected-column update'; END IF;

  -- Allowed for service role: single-row and multi-row update, both protected columns.
  PERFORM set_config('role', 'service_role', true);
  UPDATE public.users SET role = 'owner' WHERE user_id = v_uid;
  UPDATE public.users SET role = 'owner' WHERE user_id IN (v_uid, v_other);
  UPDATE public.users SET email = 'guard-1035b@example.com' WHERE user_id = v_uid;
  PERFORM set_config('role', 'postgres', true);
  IF (SELECT count(*) FROM public.users WHERE user_id IN (v_uid, v_other) AND role = 'owner') <> 2
     OR (SELECT email FROM public.users WHERE user_id = v_uid) <> 'guard-1035b@example.com' THEN
    RAISE EXCEPTION 'users guard check failed: service role update';
  END IF;

  -- Non-default value or another address on insert rejected for API role.
  DELETE FROM public.users WHERE user_id = v_uid;
  PERFORM set_config('role', 'authenticated', true);
  FOREACH v_sql IN ARRAY ARRAY[
    format('INSERT INTO public.users (user_id, email) VALUES (%L, %L)', v_uid, 'someone-else-1035@example.com'),
    format('INSERT INTO public.users (user_id, email, role) VALUES (%L, %L, %L)', v_uid, 'guard-1035@example.com', 'owner'),
    format('INSERT INTO public.users (user_id, email, role) VALUES (%L, %L, %L) ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email',
           v_uid, 'guard-1035@example.com', 'owner')
  ] LOOP
    BEGIN
      EXECUTE v_sql;
      RAISE EXCEPTION 'users guard check failed: not rejected for API role: %', v_sql;
    EXCEPTION WHEN insufficient_privilege THEN
      IF SQLERRM <> 'not allowed' THEN RAISE; END IF;
    END;
  END LOOP;
  -- Insert with the default value and the caller's own address allowed (case-insensitive).
  INSERT INTO public.users (user_id, email, role) VALUES (v_uid, 'Guard-1035@Example.com', 'user');
  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE user_id = v_uid AND role = 'user') THEN
    RAISE EXCEPTION 'users guard check failed: default-value insert';
  END IF;

  RAISE NOTICE 'users guard checks: all passed';
END $$;

ROLLBACK;
