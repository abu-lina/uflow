-- #1001: halal guard trigger on food_providers. LOCAL DB ONLY, always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-halal-guard-trigger.sql
-- Covers: 3x3x3 grid of answers on an approved row (flips to needs_revision unless all true, reason recorded),
-- pending rows untouched, the flip happens in the same transaction as the write, INSERT path, and no EXECUTE for API roles.
BEGIN;

DO $$
DECLARE
  v_pid uuid;
  v_vals boolean[] := ARRAY[true, false, NULL];
  a boolean; b boolean; c boolean;
  v_status public.review_status;
  v_feedback text;
  v_cases int := 0;
BEGIN
  IF (SELECT count(*) FROM public.providers) > 150 THEN
    RAISE EXCEPTION 'refusing to run: this does not look like the local seed DB';
  END IF;
  SELECT p.provider_id INTO v_pid FROM public.providers p
    JOIN public.food_providers fp USING (provider_id)
    WHERE p.listing_type = 'food' AND p.review_status = 'approved' ORDER BY p.provider_id LIMIT 1;
  IF v_pid IS NULL THEN RAISE EXCEPTION 'seed data missing'; END IF;

  -- Approved row: the guard flips it unless all three answers are true.
  FOREACH a IN ARRAY v_vals LOOP FOREACH b IN ARRAY v_vals LOOP FOREACH c IN ARRAY v_vals LOOP
    UPDATE public.food_providers SET no_alcohol = true, no_pork = true, no_gambling = true WHERE provider_id = v_pid;
    UPDATE public.providers SET review_status = 'approved', review_feedback = NULL WHERE provider_id = v_pid;
    UPDATE public.food_providers SET no_alcohol = a, no_pork = b, no_gambling = c WHERE provider_id = v_pid;
    SELECT review_status, review_feedback INTO v_status, v_feedback FROM public.providers WHERE provider_id = v_pid;
    v_cases := v_cases + 1;
    IF (a IS TRUE AND b IS TRUE AND c IS TRUE) THEN
      IF v_status <> 'approved' THEN RAISE EXCEPTION 'grid (%,%,%): all true must stay approved, got %', a, b, c, v_status; END IF;
    ELSE
      IF v_status <> 'needs_revision' THEN RAISE EXCEPTION 'grid (%,%,%): expected needs_revision, got %', a, b, c, v_status; END IF;
      IF v_feedback IS NULL OR v_feedback = '' THEN RAISE EXCEPTION 'grid (%,%,%): no reason recorded', a, b, c; END IF;
    END IF;
  END LOOP; END LOOP; END LOOP;

  -- Pending rows are left alone (admin_review_provider writes answers before it approves).
  UPDATE public.food_providers SET no_alcohol = true, no_pork = true, no_gambling = true WHERE provider_id = v_pid;
  UPDATE public.providers SET review_status = 'pending', review_feedback = NULL WHERE provider_id = v_pid;
  UPDATE public.food_providers SET no_alcohol = false WHERE provider_id = v_pid;
  IF (SELECT review_status FROM public.providers WHERE provider_id = v_pid) <> 'pending' THEN
    RAISE EXCEPTION 'pending row was flipped';
  END IF;

  -- INSERT path: a food_providers row inserted with a bad answer under an approved provider.
  DELETE FROM public.food_providers WHERE provider_id = v_pid;
  UPDATE public.providers SET review_status = 'approved', review_feedback = NULL WHERE provider_id = v_pid;
  INSERT INTO public.food_providers (provider_id, no_alcohol, no_pork, no_gambling) VALUES (v_pid, true, NULL, true);
  IF (SELECT review_status FROM public.providers WHERE provider_id = v_pid) <> 'needs_revision' THEN
    RAISE EXCEPTION 'insert with null answer did not flag the approved provider';
  END IF;

  -- Trigger function is not an API endpoint.
  IF has_function_privilege('anon', 'public.guard_food_provider_halal()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.guard_food_provider_halal()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon or authenticated can execute guard_food_provider_halal';
  END IF;

  RAISE NOTICE 'halal guard trigger: % grid cases + pending, insert, grants OK', v_cases;
END $$;

ROLLBACK;
