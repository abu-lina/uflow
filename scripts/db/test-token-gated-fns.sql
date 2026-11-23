-- #1015: functions signed-out users can call with a token. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-token-gated-fns.sql
BEGIN;

INSERT INTO public.waitlist (email, waitlist_token)
VALUES ('token-gated-1015@example.com', repeat('a', 64));

DO $$
DECLARE
  v_result json;
  v_config text[];
BEGIN
  -- A signed-out caller without the token cannot change a waitlist entry directly.
  PERFORM set_config('role', 'anon', true);
  BEGIN
    UPDATE public.waitlist SET selected_city = 'changed-without-token';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  PERFORM set_config('role', 'postgres', true);
  IF EXISTS (SELECT 1 FROM public.waitlist WHERE selected_city = 'changed-without-token') THEN
    RAISE EXCEPTION 'anon changed a waitlist entry without the token';
  END IF;

  -- The token function rejects a wrong token and accepts the right one.
  PERFORM set_config('role', 'anon', true);
  v_result := public.update_waitlist_entry_with_token('token-gated-1015@example.com', repeat('b', 64), 'Berlin');
  IF (v_result->>'success')::boolean THEN
    RAISE EXCEPTION 'update_waitlist_entry_with_token accepted a wrong token';
  END IF;
  v_result := public.update_waitlist_entry_with_token('token-gated-1015@example.com', repeat('a', 64), 'Berlin');
  PERFORM set_config('role', 'postgres', true);
  IF NOT (v_result->>'success')::boolean THEN
    RAISE EXCEPTION 'update_waitlist_entry_with_token rejected the right token: %', v_result;
  END IF;

  -- validate_outreach_token pins search_path and keeps the messages the landing page shows.
  SELECT proconfig INTO v_config FROM pg_proc WHERE oid = 'public.validate_outreach_token(text)'::regprocedure;
  IF v_config IS NULL OR NOT EXISTS (SELECT 1 FROM unnest(v_config) c WHERE c LIKE 'search_path=%') THEN
    RAISE EXCEPTION 'validate_outreach_token must set search_path';
  END IF;
  IF (SELECT error_message FROM public.validate_outreach_token('no-such-hash-1015')) IS DISTINCT FROM 'Token not found' THEN
    RAISE EXCEPTION 'validate_outreach_token changed its not-found message';
  END IF;

  RAISE NOTICE 'token-gated functions: all checks passed';
END $$;

ROLLBACK;
