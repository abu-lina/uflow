-- #1035: users access guard checks. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-users-access-guard.sql
BEGIN;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-000000001035', 'guard-1035@example.com')
ON CONFLICT (id) DO NOTHING;
-- Local databases may or may not create the profile row on signup.
INSERT INTO public.users (user_id, email)
SELECT '00000000-0000-0000-0000-000000001035', 'guard-1035@example.com'
WHERE NOT EXISTS (SELECT 1 FROM public.users WHERE user_id = '00000000-0000-0000-0000-000000001035');

DO $$
DECLARE
  v_uid constant uuid := '00000000-0000-0000-0000-000000001035';
  v_role text;
  v_priv text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_priv IN ARRAY ARRAY['DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'] LOOP
      IF has_table_privilege(v_role, 'public.users', v_priv) THEN
        RAISE EXCEPTION 'users guard check failed: % holds %', v_role, v_priv;
      END IF;
    END LOOP;
    FOREACH v_priv IN ARRAY ARRAY['SELECT', 'INSERT', 'UPDATE'] LOOP
      IF NOT has_table_privilege(v_role, 'public.users', v_priv) THEN
        RAISE EXCEPTION 'users guard check failed: % lost %', v_role, v_priv;
      END IF;
    END LOOP;
  END LOOP;

  IF (SELECT count(*) FROM pg_trigger
      WHERE tgrelid = 'public.users'::regclass AND tgname = 'guard_users_role') <> 1 THEN
    RAISE EXCEPTION 'users guard check failed: expected exactly one guard trigger';
  END IF;

  -- A signed-in user cannot raise their own role.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    UPDATE public.users SET role = 'admin' WHERE user_id = v_uid;
    RAISE EXCEPTION 'users guard check failed: role update was allowed';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'not allowed' THEN RAISE; END IF;
  END;
  -- Edits that leave role alone still work.
  UPDATE public.users SET email = 'guard-1035b@example.com' WHERE user_id = v_uid;

  -- Service role (admin set-role route) can change it.
  PERFORM set_config('role', 'service_role', true);
  UPDATE public.users SET role = 'admin' WHERE user_id = v_uid;
  PERFORM set_config('role', 'postgres', true);
  IF (SELECT role::text FROM public.users WHERE user_id = v_uid) <> 'admin'
     OR (SELECT email FROM public.users WHERE user_id = v_uid) <> 'guard-1035b@example.com' THEN
    RAISE EXCEPTION 'users guard check failed: service role or non-role update';
  END IF;

  -- A signed-in user cannot create an elevated row.
  DELETE FROM public.users WHERE user_id = v_uid;
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    INSERT INTO public.users (user_id, email, role) VALUES (v_uid, 'guard-1035@example.com', 'admin');
    RAISE EXCEPTION 'users guard check failed: elevated insert was allowed';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'not allowed' THEN RAISE; END IF;
  END;
  -- A plain signed-in insert of a 'user' row still works.
  INSERT INTO public.users (user_id, email, role) VALUES (v_uid, 'guard-1035@example.com', 'user');
  PERFORM set_config('role', 'postgres', true);
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE user_id = v_uid AND role = 'user') THEN
    RAISE EXCEPTION 'users guard check failed: plain user insert';
  END IF;

  RAISE NOTICE 'users guard checks: all passed';
END $$;

ROLLBACK;
