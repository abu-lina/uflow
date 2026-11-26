-- #1015: token-gated checks. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-token-gated-fns.sql
BEGIN;

INSERT INTO public.waitlist (email, waitlist_token)
VALUES ('token-gated-1015@example.com', repeat('a', 64));

DO $$
DECLARE
  v_result json;
  v_role text;
  v_fn text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF has_table_privilege(v_role, 'public.waitlist', 'UPDATE')
       OR has_table_privilege(v_role, 'public.waitlist', 'DELETE') THEN
      RAISE EXCEPTION 'token-gated check failed: % table privileges', v_role;
    END IF;
    IF NOT has_table_privilege(v_role, 'public.waitlist', 'INSERT') THEN
      RAISE EXCEPTION 'token-gated check failed: % must keep INSERT on waitlist', v_role;
    END IF;
  END LOOP;

  PERFORM set_config('role', 'anon', true);
  BEGIN
    UPDATE public.waitlist SET selected_city = 'check-1015';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  PERFORM set_config('role', 'postgres', true);
  IF EXISTS (SELECT 1 FROM public.waitlist WHERE selected_city = 'check-1015') THEN
    RAISE EXCEPTION 'token-gated check failed: direct update';
  END IF;

  PERFORM set_config('role', 'anon', true);
  v_result := public.update_waitlist_entry_with_token('token-gated-1015@example.com', repeat('b', 64), 'Berlin');
  IF (v_result->>'success')::boolean THEN
    RAISE EXCEPTION 'token-gated check failed: wrong token';
  END IF;
  v_result := public.update_waitlist_entry_with_token('token-gated-1015@example.com', repeat('a', 64), 'Berlin');
  PERFORM set_config('role', 'postgres', true);
  IF NOT (v_result->>'success')::boolean THEN
    RAISE EXCEPTION 'token-gated check failed: right token: %', v_result;
  END IF;

  -- Hardening checks.
  FOREACH v_fn IN ARRAY ARRAY['public.validate_outreach_token(text)',
                              'public.update_waitlist_entry_with_token(text,text,text,boolean,boolean)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid = v_fn::regprocedure
                     AND proconfig @> ARRAY['search_path=public, pg_temp']) THEN
      RAISE EXCEPTION 'hardening check failed: search_path on %', v_fn;
    END IF;
  END LOOP;
  IF (SELECT error_message FROM public.validate_outreach_token('no-such-hash-1015')) IS DISTINCT FROM 'Token not found' THEN
    RAISE EXCEPTION 'hardening check failed: not-found message changed';
  END IF;

  RAISE NOTICE 'token-gated checks: all passed';
END $$;

-- THROWAWAY (#1007): failing assertion, reverted next.
DO $$ BEGIN IF has_table_privilege('anon', 'public.waitlist', 'INSERT') THEN RAISE EXCEPTION 'token-gated check failed: THROWAWAY'; END IF; END $$;

ROLLBACK;
