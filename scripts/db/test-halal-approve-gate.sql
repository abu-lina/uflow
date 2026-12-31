-- #1041: halal gate on providers writes. LOCAL DB ONLY, always rolls back.
-- Run via `npm run db:test` only: the fixture helper takes ALTER TABLE ... DISABLE TRIGGER USER locks on providers
-- and food_providers. Never run it by hand against UAT or prod.
-- Covers: approving a food provider below the bar is rejected for every writer (postgres, service_role, admin,
-- moderator) with HALAL_GATE and nothing changes; at the bar and non-food pass; admin_update_provider rejects
-- an approval below the bar, ends flagged when the payload has a false answer, and passes when it reaches the bar; admin_review_provider unchanged; stores use the #1316 gate; listing_type -> food
-- on an approved provider flags it (no row, below the bar), at the bar or non-approved unchanged, owner type changes are
-- rejected by the column guard (#1052); INSERT and the JoinHalal import are not rejected; unrelated writes on a below-bar row do
-- nothing; multi-row UPDATE with one bad row rolls back whole; no EXECUTE for API roles.
-- The reject check is deferred to commit, so each case forces it with SET CONSTRAINTS ALL IMMEDIATE.
BEGIN;

DO $$ BEGIN
  IF (SELECT count(*) FROM public.providers) > 150 THEN
    RAISE EXCEPTION 'refusing to run: this does not look like a local DB';
  END IF;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000001041', 'admin-1041@example.com'),
  ('00000000-0000-0000-0000-000000002041', 'mod-1041@example.com'),
  ('00000000-0000-0000-0000-000000003041', 'owner-1041@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email) VALUES
  ('00000000-0000-0000-0000-000000001041', 'admin-1041@example.com'),
  ('00000000-0000-0000-0000-000000002041', 'mod-1041@example.com'),
  ('00000000-0000-0000-0000-000000003041', 'owner-1041@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000001041';
UPDATE public.users SET role = 'moderator' WHERE user_id = '00000000-0000-0000-0000-000000002041';
INSERT INTO public.providers (provider_id, provider_name, listing_type, provider_owner_id) VALUES
  ('10000000-0000-0000-0000-000000001041', 'Halal gate 1041 A', 'food', '00000000-0000-0000-0000-000000003041'),
  ('10000000-0000-0000-0000-000000002041', 'Halal gate 1041 B', 'food', NULL);

-- Known state with every trigger off (fixture only): type, answers (no row when p_row is false), status.
CREATE FUNCTION pg_temp.put(p uuid, t public.listing_type_enum, p_row boolean, a boolean, b boolean, c boolean,
                            s public.review_status) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  SET CONSTRAINTS ALL IMMEDIATE;  -- ALTER TABLE refuses while trigger events are pending
  ALTER TABLE public.providers DISABLE TRIGGER USER;
  ALTER TABLE public.food_providers DISABLE TRIGGER USER;
  DELETE FROM public.food_providers WHERE provider_id = p;
  IF p_row THEN
    INSERT INTO public.food_providers (provider_id, no_alcohol, no_pork, no_gambling) VALUES (p, a, b, c);
  END IF;
  UPDATE public.providers SET listing_type = t, review_status = s, review_feedback = NULL,
    reviewed_by = NULL, reviewed_at = NULL WHERE provider_id = p;
  ALTER TABLE public.providers ENABLE TRIGGER USER;
  ALTER TABLE public.food_providers ENABLE TRIGGER USER;
  SET CONSTRAINTS ALL DEFERRED;
END $f$;

CREATE FUNCTION pg_temp.status_of(p uuid) RETURNS public.review_status LANGUAGE sql AS
  $f$ SELECT review_status FROM public.providers WHERE provider_id = p $f$;

CREATE FUNCTION pg_temp.as_role(r text, uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', r)::text, true);
  PERFORM set_config('role', r, true);
END $f$;

-- Runs p_sql and the deferred checks; true when HALAL_GATE rejected it (the write is rolled back), false when it passed.
CREATE FUNCTION pg_temp.gated(p_sql text) RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
    SET CONSTRAINTS ALL IMMEDIATE;
  EXCEPTION WHEN raise_exception THEN
    PERFORM set_config('role', 'postgres', true);
    SET CONSTRAINTS ALL DEFERRED;
    IF SQLERRM NOT LIKE 'HALAL_GATE: denied=[%], unanswered=[%]' THEN RAISE; END IF;
    RETURN true;
  END;
  PERFORM set_config('role', 'postgres', true);
  SET CONSTRAINTS ALL DEFERRED;
  RETURN false;
END $f$;

DO $$
DECLARE
  v_pid uuid := '10000000-0000-0000-0000-000000001041';
  v_pid2 uuid := '10000000-0000-0000-0000-000000002041';
  v_admin uuid := '00000000-0000-0000-0000-000000001041';
  v_mod uuid := '00000000-0000-0000-0000-000000002041';
  v_owner uuid := '00000000-0000-0000-0000-000000003041';
  v_approve text;
  v_col text;
  v_bad boolean;
  v_role text;
  v_uid uuid;
  v_row public.providers;
  v_fp public.food_providers;
  v_res jsonb;
  v_t public.listing_type_enum;
  v_s public.review_status;
  v_import uuid;
BEGIN
  v_approve := format('UPDATE public.providers SET review_status = %L WHERE provider_id = %L', 'approved', v_pid);

  -- 1. Direct approve, postgres: each answer false/NULL, and a missing row, is rejected; status unchanged.
  FOREACH v_col IN ARRAY ARRAY['no_alcohol', 'no_pork', 'no_gambling'] LOOP
    FOREACH v_bad IN ARRAY ARRAY[false, NULL]::boolean[] LOOP
      PERFORM pg_temp.put(v_pid, 'food', true,
        CASE WHEN v_col = 'no_alcohol' THEN v_bad ELSE true END,
        CASE WHEN v_col = 'no_pork' THEN v_bad ELSE true END,
        CASE WHEN v_col = 'no_gambling' THEN v_bad ELSE true END, 'pending');
      IF NOT pg_temp.gated(v_approve) THEN RAISE EXCEPTION '1: approve with % = % not rejected', v_col, v_bad; END IF;
      IF pg_temp.status_of(v_pid) <> 'pending' THEN RAISE EXCEPTION '1: rejected approve changed status'; END IF;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.put(v_pid, 'food', false, NULL, NULL, NULL, 'pending');
  IF NOT pg_temp.gated(v_approve) THEN RAISE EXCEPTION '1: approve with no food_providers row not rejected'; END IF;

  -- 2. Every writer is treated alike: below the bar rejected, at the bar allowed.
  FOR v_role, v_uid IN SELECT * FROM (VALUES ('postgres', NULL::uuid), ('service_role', NULL), ('authenticated', v_admin),
                                             ('authenticated', v_mod)) x LOOP
    PERFORM pg_temp.put(v_pid, 'food', true, true, NULL, true, 'pending');
    PERFORM pg_temp.as_role(v_role, v_uid);
    IF NOT pg_temp.gated(v_approve) THEN RAISE EXCEPTION '2: % (%) approved below the bar', v_role, v_uid; END IF;
    PERFORM pg_temp.put(v_pid, 'food', true, true, true, true, 'pending');
    PERFORM pg_temp.as_role(v_role, v_uid);
    IF pg_temp.gated(v_approve) THEN RAISE EXCEPTION '2: % (%) rejected at the bar', v_role, v_uid; END IF;
    IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION '2: % (%) at the bar not approved', v_role, v_uid; END IF;
  END LOOP;

  -- 3. Ummah listings are not gated. Stores have their own gate since #1316 (test-store-approve-gate-1316.sql):
  --    a store with no answers is rejected, never by the food answers.
  PERFORM pg_temp.put(v_pid, 'ummah', false, NULL, NULL, NULL, 'pending');
  IF pg_temp.gated(v_approve) THEN RAISE EXCEPTION '3: ummah rejected'; END IF;
  PERFORM pg_temp.put(v_pid, 'store', true, true, true, true, 'pending');
  IF NOT pg_temp.gated(v_approve) THEN RAISE EXCEPTION '3: store without store answers approved'; END IF;

  -- 4. admin_update_provider: approve below the bar rejected (answers and status unchanged);
  --    approve with answers brought to the bar in the same payload passes.
  PERFORM pg_temp.put(v_pid, 'food', true, true, NULL, true, 'pending');
  IF NOT pg_temp.gated(format($q$SELECT public.admin_update_provider(%L, '{"providers": {"review_status": "approved"}}')$q$, v_pid)) THEN
    RAISE EXCEPTION '4: admin_update_provider approved below the bar';
  END IF;
  SELECT * INTO v_fp FROM public.food_providers WHERE provider_id = v_pid;
  IF pg_temp.status_of(v_pid) <> 'pending' OR v_fp.no_pork IS NOT NULL THEN RAISE EXCEPTION '4: rejected call changed data'; END IF;
  -- D1 (accepted): a false answer in the same payload ends the provider flagged needs_revision with feedback (guard 162
  -- flips it inside the call), not rejected. A payload that brings the answers to the bar still succeeds (below).
  v_res := public.admin_update_provider(v_pid,
    '{"providers": {"review_status": "approved"}, "food_providers": {"no_alcohol": true, "no_pork": false, "no_gambling": true}}');
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN
    RAISE EXCEPTION '4: admin_update_provider did not end flagged needs_revision with a false answer in the payload';
  END IF;
  -- Not stale: 162 flips the row inside the call, and the RPC builds its return row last.
  IF v_res->>'review_status' <> 'needs_revision' OR coalesce(v_res->>'review_feedback', '') = '' THEN
    RAISE EXCEPTION '4: RPC returned a stale status % for the flagged row', v_res->>'review_status';
  END IF;
  PERFORM pg_temp.put(v_pid, 'food', true, true, NULL, true, 'pending');
  IF pg_temp.gated(format($q$SELECT public.admin_update_provider(%L,
       '{"providers": {"review_status": "approved"}, "food_providers": {"no_alcohol": true, "no_pork": true, "no_gambling": true}}')$q$, v_pid)) THEN
    RAISE EXCEPTION '4: admin_update_provider rejected a payload that reaches the bar';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION '4: payload at the bar not approved'; END IF;
  -- No extension row yet: the payload creates it at the bar.
  PERFORM pg_temp.put(v_pid, 'food', false, NULL, NULL, NULL, 'pending');
  IF pg_temp.gated(format($q$SELECT public.admin_update_provider(%L,
       '{"providers": {"review_status": "approved"}, "food_providers": {"no_alcohol": true, "no_pork": true, "no_gambling": true}}')$q$, v_pid)) THEN
    RAISE EXCEPTION '4: admin_update_provider rejected a payload that creates the row at the bar';
  END IF;

  -- 5. admin_review_provider still approves at the bar, with and without p_halal in the same call.
  PERFORM pg_temp.put(v_pid, 'food', true, true, true, true, 'pending');
  IF pg_temp.gated(format('SELECT public.admin_review_provider(%L, %L, NULL, %L)', v_pid, 'approved', v_admin)) THEN
    RAISE EXCEPTION '5: admin_review_provider rejected at the bar';
  END IF;
  PERFORM pg_temp.put(v_pid, 'food', true, NULL, false, NULL, 'pending');
  IF pg_temp.gated(format($q$SELECT public.admin_review_provider(%L, 'approved', NULL, %L,
       '{"no_alcohol": true, "no_pork": true, "no_gambling": true}')$q$, v_pid, v_admin)) THEN
    RAISE EXCEPTION '5: admin_review_provider rejected p_halal that reaches the bar';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION '5: admin_review_provider with p_halal not approved'; END IF;

  -- 6. listing_type -> food on an approved provider: no row or below the bar is flagged with feedback.
  FOR v_bad IN SELECT unnest(ARRAY[true, false]) LOOP  -- true: no row; false: row below the bar
    PERFORM pg_temp.put(v_pid, 'store', NOT v_bad, true, true, false, 'approved');
    UPDATE public.providers SET reviewed_by = v_admin WHERE provider_id = v_pid;
    IF pg_temp.gated(format('UPDATE public.providers SET listing_type = %L WHERE provider_id = %L', 'food', v_pid)) THEN
      RAISE EXCEPTION '6: listing_type change was rejected, expected a flag';
    END IF;
    SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
    IF v_row.review_status <> 'needs_revision' OR v_row.listing_type <> 'food' THEN
      RAISE EXCEPTION '6 (no row %): expected food/needs_revision, got %/%', v_bad, v_row.listing_type, v_row.review_status;
    END IF;
    IF v_row.review_feedback NOT LIKE 'Halal-Attestierung unvollständig: %Kein Glücksspiel%' THEN
      RAISE EXCEPTION '6: feedback missing: %', v_row.review_feedback;
    END IF;
    IF v_row.reviewed_by IS NOT NULL OR v_row.reviewed_at IS NULL THEN RAISE EXCEPTION '6: reviewed_by/at not reset'; END IF;
  END LOOP;
  -- At the bar: unchanged. Non-approved: unchanged.
  -- gated() forces the deferred triggers first, so a wrong flag shows up in the status read below.
  PERFORM pg_temp.put(v_pid, 'store', true, true, true, true, 'approved');
  PERFORM pg_temp.gated(format('UPDATE public.providers SET listing_type = %L WHERE provider_id = %L', 'food', v_pid));
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION '6: at the bar was flagged'; END IF;
  FOREACH v_s IN ARRAY ARRAY['pending', 'rejected', 'needs_revision', 'removed_by_owner']::public.review_status[] LOOP
    PERFORM pg_temp.put(v_pid, 'store', false, NULL, NULL, NULL, v_s);
    PERFORM pg_temp.gated(format('UPDATE public.providers SET listing_type = %L WHERE provider_id = %L', 'food', v_pid));
    SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
    IF v_row.review_status <> v_s OR v_row.review_feedback IS NOT NULL THEN RAISE EXCEPTION '6: % row was touched', v_s; END IF;
  END LOOP;
  -- Through admin_update_provider: the returned row already shows the flag.
  PERFORM pg_temp.put(v_pid, 'store', false, NULL, NULL, NULL, 'approved');
  v_res := public.admin_update_provider(v_pid, '{"providers": {"listing_type": "food"}}');
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN RAISE EXCEPTION '6: admin_update_provider type change not flagged'; END IF;
  -- Same call also brings the answers to the bar: not flagged (write order: providers first, food_providers later).
  PERFORM pg_temp.put(v_pid, 'store', false, NULL, NULL, NULL, 'approved');
  IF pg_temp.gated(format($q$SELECT public.admin_update_provider(%L,
       '{"providers": {"listing_type": "food"}, "food_providers": {"no_alcohol": true, "no_pork": true, "no_gambling": true}}')$q$, v_pid)) THEN
    RAISE EXCEPTION '6: type change with at-bar answers was rejected';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION '6: type change with at-bar answers was flagged'; END IF;
  -- An owner (authenticated, not admin) changing the type is rejected by the column guard (#1052, migration 166).
  PERFORM pg_temp.put(v_pid, 'store', false, NULL, NULL, NULL, 'approved');
  PERFORM pg_temp.as_role('authenticated', v_owner);
  BEGIN
    UPDATE public.providers SET listing_type = 'food' WHERE provider_id = v_pid;
    RAISE EXCEPTION '6: owner type change was not rejected';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM <> 'not allowed' THEN RAISE; END IF;
  END;
  PERFORM set_config('role', 'postgres', true);
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION '6: rejected owner type change changed status'; END IF;

  -- 7. INSERT is not gated: an approved food provider inserted before its row (import order), then a JoinHalal import.
  IF pg_temp.gated($q$INSERT INTO public.providers (provider_id, provider_name, listing_type, review_status)
       VALUES ('10000000-0000-0000-0000-000000004041', 'Halal gate 1041 insert', 'food', 'approved')$q$) THEN
    RAISE EXCEPTION '7: insert of an approved food provider was rejected';
  END IF;
  IF pg_temp.gated($q$SELECT public.upsert_joinhalal_providers('[{"import_source": "joinhalal", "import_source_id": "gate-1041",
       "provider_name": "Halal gate 1041 import", "review_status": "approved", "no_alcohol": true}]')$q$) THEN
    RAISE EXCEPTION '7: JoinHalal import was rejected';
  END IF;

  -- 7b. JoinHalal re-import UPDATE path (ON CONFLICT DO UPDATE sets listing_type): an approved non-food row that
  --     becomes food without answers is flagged; a re-import that meets the bar is not.
  PERFORM pg_temp.put(v_pid, 'store', false, NULL, NULL, NULL, 'approved');
  UPDATE public.providers SET import_source = 'joinhalal', import_source_id = 'gate-1041-b' WHERE provider_id = v_pid;
  PERFORM pg_temp.gated($q$SELECT public.upsert_joinhalal_providers('[{"import_source": "joinhalal",
       "import_source_id": "gate-1041-b", "provider_name": "Halal gate 1041 B"}]')$q$);
  IF pg_temp.status_of(v_pid) <> 'needs_revision' OR (SELECT listing_type FROM public.providers WHERE provider_id = v_pid) <> 'food' THEN
    RAISE EXCEPTION '7b: re-import turning an approved store into food below the bar was not flagged';
  END IF;
  PERFORM pg_temp.put(v_pid, 'store', false, NULL, NULL, NULL, 'approved');
  IF pg_temp.gated($q$SELECT public.upsert_joinhalal_providers('[{"import_source": "joinhalal",
       "import_source_id": "gate-1041-b", "provider_name": "Halal gate 1041 B",
       "no_alcohol": true, "no_pork": true, "no_gambling": true}]')$q$) THEN
    RAISE EXCEPTION '7b: re-import that meets the bar was rejected';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION '7b: re-import that meets the bar was flagged'; END IF;

  -- 8. Unrelated writes on an approved row already below the bar change nothing; re-sending the same status too.
  PERFORM pg_temp.put(v_pid, 'food', true, NULL, NULL, NULL, 'approved');
  IF pg_temp.gated(format('UPDATE public.providers SET provider_name = %L WHERE provider_id = %L', 'renamed 1041', v_pid))
     OR pg_temp.gated(format('UPDATE public.providers SET review_status = %L, listing_type = %L WHERE provider_id = %L', 'approved', 'food', v_pid))
     OR pg_temp.gated(format($q$SELECT public.admin_update_provider(%L, '{"providers": {"provider_name": "renamed again"}}')$q$, v_pid)) THEN
    RAISE EXCEPTION '8: unrelated write on a below-bar row was rejected';
  END IF;
  SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
  IF v_row.review_status <> 'approved' OR v_row.review_feedback IS NOT NULL THEN RAISE EXCEPTION '8: unrelated write changed status'; END IF;

  -- 9. Multi-row UPDATE with one row below the bar: the whole statement rolls back.
  PERFORM pg_temp.put(v_pid, 'food', true, true, true, true, 'pending');
  PERFORM pg_temp.put(v_pid2, 'food', true, true, false, true, 'pending');
  IF NOT pg_temp.gated(format('UPDATE public.providers SET review_status = %L WHERE provider_id IN (%L, %L)', 'approved', v_pid, v_pid2)) THEN
    RAISE EXCEPTION '9: multi-row approve with a bad row not rejected';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'pending' THEN RAISE EXCEPTION '9: good row stayed approved after rollback'; END IF;

  -- 10. New functions are not API endpoints.
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
               AND p.proname IN ('halal_unmet_answers', 'guard_providers_halal_approve', 'guard_providers_halal_listing_type')
               AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE'))) THEN
    RAISE EXCEPTION '10: anon or authenticated can execute a #1041 function';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
        AND proname IN ('halal_unmet_answers', 'guard_providers_halal_approve', 'guard_providers_halal_listing_type')) <> 3 THEN
    RAISE EXCEPTION '10: expected the three #1041 functions';
  END IF;

  RAISE NOTICE 'halal approve gate: 11 scenario groups OK';
END $$;

ROLLBACK;
