-- #1001: halal guard triggers on food_providers. LOCAL DB ONLY (it updates every food provider in one case), always rolls back.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-halal-guard-trigger.sql
-- Covers: 3x3x3 grid on an approved row; unrelated saves never flip (even below the bar); non-approved rows untouched;
-- upsert with unchanged vs changed answers; multi-row UPDATE; admin_update_provider (flip, no flip, updated_at matches
-- the returned row); existing review_feedback and reviewed_* handling; single-column writes; INSERT path per column; approved stores with stale rows are ignored; no EXECUTE for API roles.
-- Creates its own admin and two approved food providers, so it runs on an unseeded DB (#1007).
BEGIN;

-- Fixtures (rolled back with the rest). Answers are written before approval, so the guard stays quiet.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-000000001001', 'admin-1001@example.com')
ON CONFLICT (id) DO NOTHING;
-- Local databases may or may not create the profile row on signup.
INSERT INTO public.users (user_id, email) VALUES ('00000000-0000-0000-0000-000000001001', 'admin-1001@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000001001';
INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id) VALUES
  ('10000000-0000-0000-0000-000000001001', 'Halal guard 1001 A', 'food', '00000000-0000-0000-0000-000000001001'),
  ('10000000-0000-0000-0000-000000002001', 'Halal guard 1001 B', 'food', '00000000-0000-0000-0000-000000001001');
INSERT INTO public.food_providers (provider_id, no_alcohol, no_pork, no_gambling) VALUES
  ('10000000-0000-0000-0000-000000001001', true, true, true),
  ('10000000-0000-0000-0000-000000002001', true, true, true);
UPDATE public.providers SET review_status = 'approved'
WHERE provider_id IN ('10000000-0000-0000-0000-000000001001', '10000000-0000-0000-0000-000000002001');

-- Known state: answers, status, feedback, reviewer. Writes answers first (status is set after, so the guard stays quiet).
CREATE FUNCTION pg_temp.reset_row(p uuid, a boolean, b boolean, c boolean, s public.review_status, fb text, rb uuid)
RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  UPDATE public.providers SET review_status = 'pending' WHERE provider_id = p;
  INSERT INTO public.food_providers (provider_id, no_alcohol, no_pork, no_gambling) VALUES (p, a, b, c)
    ON CONFLICT (provider_id) DO UPDATE SET no_alcohol = a, no_pork = b, no_gambling = c;
  UPDATE public.providers SET review_status = s, review_feedback = fb, reviewed_by = rb,
    reviewed_at = now() - interval '1 day' WHERE provider_id = p;
END $f$;

CREATE FUNCTION pg_temp.status_of(p uuid) RETURNS public.review_status LANGUAGE sql AS
  $f$ SELECT review_status FROM public.providers WHERE provider_id = p $f$;

DO $$
DECLARE
  v_pid uuid;
  v_admin uuid;
  v_vals boolean[] := ARRAY[true, false, NULL];
  a boolean; b boolean; c boolean;
  v_feedback text;
  v_cases int := 0;
  v_s public.review_status;
  v_res jsonb;
  v_row public.providers;
  v_col text;
  v_store uuid;
  v_bad boolean;
BEGIN
  v_admin := '00000000-0000-0000-0000-000000001001';
  v_pid := '10000000-0000-0000-0000-000000001001';

  -- 1. Grid: from all-true, any answer written as false/NULL flips an approved row; all-true stays approved.
  FOREACH a IN ARRAY v_vals LOOP FOREACH b IN ARRAY v_vals LOOP FOREACH c IN ARRAY v_vals LOOP
    PERFORM pg_temp.reset_row(v_pid, true, true, true, 'approved', NULL, v_admin);
    UPDATE public.food_providers SET no_alcohol = a, no_pork = b, no_gambling = c WHERE provider_id = v_pid;
    v_cases := v_cases + 1;
    IF a IS TRUE AND b IS TRUE AND c IS TRUE THEN
      IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'grid (%,%,%): all true must stay approved', a, b, c; END IF;
    ELSE
      SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
      IF v_row.review_status <> 'needs_revision' THEN RAISE EXCEPTION 'grid (%,%,%): expected needs_revision, got %', a, b, c, v_row.review_status; END IF;
      IF coalesce(v_row.review_feedback, '') = '' THEN RAISE EXCEPTION 'grid (%,%,%): no reason recorded', a, b, c; END IF;
    END IF;
  END LOOP; END LOOP; END LOOP;

  -- 1b. Single-column writes: each answer alone, on its own, must flip (the grid writes all three at once).
  FOREACH v_col IN ARRAY ARRAY['no_alcohol', 'no_pork', 'no_gambling'] LOOP
    FOREACH v_bad IN ARRAY ARRAY[false, NULL]::boolean[] LOOP
      PERFORM pg_temp.reset_row(v_pid, true, true, true, 'approved', NULL, v_admin);
      EXECUTE format('UPDATE public.food_providers SET %I = $1 WHERE provider_id = $2', v_col) USING v_bad, v_pid;
      IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN
        RAISE EXCEPTION 'single-column write % = % did not flip', v_col, v_bad;
      END IF;
    END LOOP;
  END LOOP;

  -- 2. Unrelated column update never flips: all-true row, and an approved row that is already below the bar.
  PERFORM pg_temp.reset_row(v_pid, true, true, true, 'approved', NULL, v_admin);
  UPDATE public.food_providers SET certificate_url = 'https://example.com/c.pdf' WHERE provider_id = v_pid;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'certificate_url update flipped an all-true row'; END IF;
  PERFORM pg_temp.reset_row(v_pid, NULL, NULL, NULL, 'approved', NULL, v_admin);
  UPDATE public.food_providers SET certificate_url = 'https://example.com/d.pdf' WHERE provider_id = v_pid;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'certificate_url update flipped a NULL-answer row'; END IF;
  -- Re-writing the same answers is not a change either (what admin_update_provider does on every save).
  UPDATE public.food_providers SET no_alcohol = NULL, no_pork = NULL, no_gambling = NULL WHERE provider_id = v_pid;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'same-value answer write flipped a row'; END IF;

  -- 3. Non-approved rows are untouched (status and feedback).
  FOREACH v_s IN ARRAY ARRAY['pending', 'rejected', 'needs_revision', 'removed_by_owner']::public.review_status[] LOOP
    PERFORM pg_temp.reset_row(v_pid, true, true, true, v_s, 'keep me', v_admin);
    UPDATE public.food_providers SET no_alcohol = false WHERE provider_id = v_pid;
    SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
    IF v_row.review_status <> v_s OR v_row.review_feedback IS DISTINCT FROM 'keep me' THEN
      RAISE EXCEPTION 'status % row was touched by the guard', v_s;
    END IF;
  END LOOP;

  -- 4. Upsert (INSERT ... ON CONFLICT DO UPDATE): unchanged answers no flip, changed answer flips.
  PERFORM pg_temp.reset_row(v_pid, true, NULL, true, 'approved', NULL, v_admin);
  INSERT INTO public.food_providers (provider_id, no_alcohol, no_pork, no_gambling) VALUES (v_pid, true, NULL, true)
    ON CONFLICT (provider_id) DO UPDATE SET no_alcohol = EXCLUDED.no_alcohol, no_pork = EXCLUDED.no_pork, no_gambling = EXCLUDED.no_gambling;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'upsert with unchanged answers flipped a row'; END IF;
  INSERT INTO public.food_providers (provider_id, no_alcohol, no_pork, no_gambling) VALUES (v_pid, false, NULL, true)
    ON CONFLICT (provider_id) DO UPDATE SET no_alcohol = EXCLUDED.no_alcohol, no_pork = EXCLUDED.no_pork, no_gambling = EXCLUDED.no_gambling;
  IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN RAISE EXCEPTION 'upsert with a changed answer did not flip'; END IF;

  -- 5. Multi-row UPDATE: every approved food provider whose answer changes is flipped.
  UPDATE public.food_providers SET no_alcohol = true, no_pork = true, no_gambling = true;
  UPDATE public.providers SET review_status = 'approved' WHERE listing_type = 'food' AND provider_id IN (SELECT provider_id FROM public.food_providers);
  IF (SELECT count(*) FROM public.providers WHERE review_status = 'approved' AND listing_type = 'food') < 2 THEN
    RAISE EXCEPTION 'seed needs at least two food providers for the multi-row case';
  END IF;
  UPDATE public.food_providers SET no_pork = false;
  IF EXISTS (SELECT 1 FROM public.providers p JOIN public.food_providers f USING (provider_id)
             WHERE p.listing_type = 'food' AND p.review_status = 'approved') THEN
    RAISE EXCEPTION 'multi-row update left an approved food provider below the bar';
  END IF;

  -- 6. Through admin_update_provider: re-saving unchanged answers does not flip; a changed answer flips,
  --    and the returned updated_at matches the stored row (optimistic lock in the edit-provider route).
  PERFORM pg_temp.reset_row(v_pid, true, NULL, true, 'approved', NULL, v_admin);
  v_res := public.admin_update_provider(v_pid, jsonb_build_object('food_providers',
    jsonb_build_object('no_alcohol', true, 'no_pork', NULL, 'no_gambling', true)));
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'admin_update_provider re-save flipped a row'; END IF;
  v_res := public.admin_update_provider(v_pid, jsonb_build_object('food_providers',
    jsonb_build_object('no_alcohol', false, 'no_pork', NULL, 'no_gambling', true)));
  IF v_res->>'review_status' <> 'needs_revision' OR pg_temp.status_of(v_pid) <> 'needs_revision' THEN
    RAISE EXCEPTION 'admin_update_provider with a changed answer did not flip (result %)', v_res->>'review_status';
  END IF;
  IF (v_res->>'updated_at')::timestamptz <> (SELECT updated_at FROM public.providers WHERE provider_id = v_pid) THEN
    RAISE EXCEPTION 'returned updated_at does not match the stored row';
  END IF;

  -- 7. Existing feedback is replaced by the reason; reviewed_at refreshed; reviewed_by cleared.
  PERFORM pg_temp.reset_row(v_pid, true, true, true, 'approved', 'old note', v_admin);
  UPDATE public.food_providers SET no_pork = NULL WHERE provider_id = v_pid;
  SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
  IF v_row.review_feedback NOT LIKE '%Kein verbotenes Fleisch%' OR v_row.review_feedback LIKE '%old note%' THEN
    RAISE EXCEPTION 'feedback not replaced: %', v_row.review_feedback;
  END IF;
  IF v_row.reviewed_by IS NOT NULL OR v_row.reviewed_at < now() - interval '1 minute' THEN
    RAISE EXCEPTION 'reviewed_by/reviewed_at not reset by the guard';
  END IF;

  -- 8. INSERT path: a new food_providers row below the bar under an approved provider.
  FOREACH v_col IN ARRAY ARRAY['no_alcohol', 'no_pork', 'no_gambling'] LOOP
    FOREACH v_bad IN ARRAY ARRAY[false, NULL]::boolean[] LOOP
      PERFORM pg_temp.reset_row(v_pid, true, true, true, 'pending', NULL, NULL);
      DELETE FROM public.food_providers WHERE provider_id = v_pid;
      UPDATE public.providers SET review_status = 'approved' WHERE provider_id = v_pid;
      EXECUTE format('INSERT INTO public.food_providers (provider_id, no_alcohol, no_pork, no_gambling) VALUES ($1, %s, %s, %s)',
        CASE WHEN v_col = 'no_alcohol' THEN coalesce(v_bad::text, 'NULL') ELSE 'true' END,
        CASE WHEN v_col = 'no_pork' THEN coalesce(v_bad::text, 'NULL') ELSE 'true' END,
        CASE WHEN v_col = 'no_gambling' THEN coalesce(v_bad::text, 'NULL') ELSE 'true' END) USING v_pid;
      IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN
        RAISE EXCEPTION 'insert with % = % did not flag the approved provider', v_col, v_bad;
      END IF;
    END LOOP;
  END LOOP;

  -- 8b. Approved STORE with a stale food_providers row: never flipped (stores are out of scope, #998).
  SELECT provider_id INTO v_store FROM public.providers
    WHERE listing_type = 'food' AND provider_id <> v_pid ORDER BY provider_id LIMIT 1;
  IF v_store IS NULL THEN RAISE EXCEPTION 'seed needs a second provider to act as the store'; END IF;
  PERFORM pg_temp.reset_row(v_store, true, true, true, 'pending', NULL, NULL);
  UPDATE public.providers SET listing_type = 'store' WHERE provider_id = v_store;
  DELETE FROM public.food_providers WHERE provider_id = v_store;
  UPDATE public.providers SET review_status = 'approved' WHERE provider_id = v_store;
  INSERT INTO public.food_providers (provider_id, no_alcohol, no_pork, no_gambling) VALUES (v_store, false, false, false);
  IF pg_temp.status_of(v_store) <> 'approved' THEN RAISE EXCEPTION 'insert flipped an approved store'; END IF;
  UPDATE public.food_providers SET no_alcohol = true, no_pork = NULL, no_gambling = true WHERE provider_id = v_store;
  UPDATE public.food_providers SET no_alcohol = false WHERE provider_id = v_store;
  IF pg_temp.status_of(v_store) <> 'approved' THEN RAISE EXCEPTION 'true -> false flipped an approved store'; END IF;
  UPDATE public.food_providers SET no_pork = false WHERE provider_id = v_store;
  IF pg_temp.status_of(v_store) <> 'approved' THEN RAISE EXCEPTION 'NULL -> false flipped an approved store'; END IF;
  -- The food case still flips (section 8 runs the same writes on a food listing).

  -- 9. The trigger function is not an API endpoint.
  IF has_function_privilege('anon', 'public.guard_food_provider_halal()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.guard_food_provider_halal()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon or authenticated can execute guard_food_provider_halal';
  END IF;

  RAISE NOTICE 'halal guard trigger: % grid cases + 8 scenario groups OK', v_cases;
END $$;

ROLLBACK;
