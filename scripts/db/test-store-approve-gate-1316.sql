-- #1316: store approval rule. LOCAL DB ONLY, always rolls back.
-- Run via `npm run db:test` only: the fixture helper takes ALTER TABLE ... DISABLE TRIGGER USER locks on providers
-- and store_providers. Never run it by hand against UAT or prod.
-- Covers: admin_review_provider store gate per main category (base four + groceries / clothing-fashion /
-- cosmetics-care extras), missing row, legacy answers ignored, store_rules_checked_at stamped only there;
-- change-to-no flag on store_providers (applicable only, unchanged values never fire, insert path); category or
-- listing type change on an approved store re-checks the new category at commit (unmet -> needs_revision) and clears
-- the marker; commit-time gate on direct UPDATE and
-- INSERT for every writer, multi-row rollback, admin_update_provider (approve, approve + answers, approve + category
-- change); absent key vs null for the eight keys in both RPCs; no API write on store_rules_checked_at; food not
-- gated by store answers; API roles cannot rename or delete the three question categories; no EXECUTE for API roles.
-- The commit-time gate is deferred, so each case forces it with SET CONSTRAINTS ALL IMMEDIATE.
BEGIN;

DO $$ BEGIN
  IF (SELECT count(*) FROM public.providers) > 150 THEN
    RAISE EXCEPTION 'refusing to run: this does not look like a local DB';
  END IF;
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000001316', 'admin-1316@example.com'),
  ('00000000-0000-0000-0000-000000002316', 'owner-1316@example.com'),
  ('00000000-0000-0000-0000-000000003316', 'mod-1316@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email) VALUES
  ('00000000-0000-0000-0000-000000001316', 'admin-1316@example.com'),
  ('00000000-0000-0000-0000-000000002316', 'owner-1316@example.com'),
  ('00000000-0000-0000-0000-000000003316', 'mod-1316@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000001316';
UPDATE public.users SET role = 'moderator' WHERE user_id = '00000000-0000-0000-0000-000000003316';
INSERT INTO public.providers (provider_id, provider_name, listing_type, provider_owner_id) VALUES
  ('10000000-0000-0000-0000-000000001316', 'Store gate 1316 A', 'store', '00000000-0000-0000-0000-000000002316'),
  ('10000000-0000-0000-0000-000000002316', 'Store gate 1316 B', 'store', NULL);

-- Stand-ins for any API write path to store_providers (local has none), rolled back. The guard trigger is under test.
CREATE POLICY "any select 1316" ON public.store_providers FOR SELECT USING (true);
CREATE POLICY "any update 1316" ON public.store_providers FOR UPDATE USING (true);
CREATE POLICY "any insert 1316" ON public.store_providers FOR INSERT WITH CHECK (true);
-- anon has table grants on categories but no write policy; these stand-ins let anon reach the slug guard.
CREATE POLICY "anon update 1316" ON public.categories FOR UPDATE TO anon USING (true);
CREATE POLICY "anon delete 1316" ON public.categories FOR DELETE TO anon USING (true);

CREATE FUNCTION pg_temp.cat(s text) RETURNS uuid LANGUAGE sql AS
  $f$ SELECT category_id FROM public.categories WHERE slug = s $f$;

-- Known state with every trigger off (fixture only): type, main category slug, answers (no row when p_ans is NULL),
-- status. p_ans keys are store_providers column names.
CREATE FUNCTION pg_temp.put(p uuid, t public.listing_type_enum, p_slug text, p_ans jsonb, s public.review_status)
RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  SET CONSTRAINTS ALL IMMEDIATE;  -- ALTER TABLE refuses while trigger events are pending
  ALTER TABLE public.providers DISABLE TRIGGER USER;
  ALTER TABLE public.store_providers DISABLE TRIGGER USER;
  DELETE FROM public.store_providers WHERE provider_id = p;
  IF p_ans IS NOT NULL THEN
    INSERT INTO public.store_providers SELECT * FROM jsonb_populate_record(NULL::public.store_providers,
      p_ans || jsonb_build_object('provider_id', p, 'verification_method', 'online', 'has_certificate', false,
                                  'created_at', now(), 'updated_at', now()));
  END IF;
  UPDATE public.providers SET listing_type = t, category_id = CASE WHEN p_slug IS NULL THEN NULL ELSE pg_temp.cat(p_slug) END,
    review_status = s, review_feedback = NULL, reviewed_by = NULL, reviewed_at = NULL WHERE provider_id = p;
  -- The sync trigger is off too: keep provider_categories valid for the deferred category check.
  -- Deferred while rewriting, then checked before the triggers come back.
  SET CONSTRAINTS ALL DEFERRED;
  DELETE FROM public.provider_categories WHERE provider_id = p;
  INSERT INTO public.provider_categories (provider_id, category_id)
    SELECT p, category_id FROM public.providers WHERE provider_id = p AND category_id IS NOT NULL;
  SET CONSTRAINTS ALL IMMEDIATE;
  ALTER TABLE public.providers ENABLE TRIGGER USER;
  ALTER TABLE public.store_providers ENABLE TRIGGER USER;
  SET CONSTRAINTS ALL DEFERRED;
END $f$;

CREATE FUNCTION pg_temp.status_of(p uuid) RETURNS public.review_status LANGUAGE sql AS
  $f$ SELECT review_status FROM public.providers WHERE provider_id = p $f$;

CREATE FUNCTION pg_temp.sp(p uuid) RETURNS jsonb LANGUAGE sql AS
  $f$ SELECT to_jsonb(sp) FROM public.store_providers sp WHERE provider_id = p $f$;

CREATE FUNCTION pg_temp.as_role(r text, uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', r)::text, true);
  PERFORM set_config('role', r, true);
END $f$;

-- Runs p_sql and the deferred checks. Returns the HALAL_GATE message when the gate rejected it (the write is rolled
-- back), NULL when it passed. Any other error propagates.
CREATE FUNCTION pg_temp.gate(p_sql text) RETURNS text LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
    SET CONSTRAINTS ALL IMMEDIATE;
  EXCEPTION WHEN raise_exception THEN
    PERFORM set_config('role', 'postgres', true);
    SET CONSTRAINTS ALL DEFERRED;
    -- The app parses this exact shape (src/services/admin/providerEdit.ts).
    IF SQLERRM !~ '^HALAL_GATE: denied=\[[a-z_,]*\], unanswered=\[[a-z_,]*\]$' THEN RAISE; END IF;
    RETURN SQLERRM;
  END;
  PERFORM set_config('role', 'postgres', true);
  SET CONSTRAINTS ALL DEFERRED;
  RETURN NULL;
END $f$;

DO $$
DECLARE
  v_pid uuid := '10000000-0000-0000-0000-000000001316';
  v_pid2 uuid := '10000000-0000-0000-0000-000000002316';
  v_new uuid := '10000000-0000-0000-0000-000000003316';
  v_admin uuid := '00000000-0000-0000-0000-000000001316';
  v_owner uuid := '00000000-0000-0000-0000-000000002316';
  v_base jsonb := '{"no_riba": true, "no_gambling_products": true, "no_adult_products": true, "no_alcohol_tobacco": true}';
  v_grocery jsonb;
  v_review text;
  v_approve text;
  v_msg text;
  v_row public.providers;
  v_sp jsonb;
  v_role text;
  v_uid uuid;
  v_res jsonb;
  v_col text;
  v_cat uuid;
  v_mod uuid := '00000000-0000-0000-0000-000000003316';
BEGIN
  v_grocery := v_base || '{"halal_meat_only": true, "no_pork_products": true}';
  v_review := format('SELECT public.admin_review_provider(%L, %L, NULL, %L)', v_pid, 'approved', v_admin);
  v_approve := format('UPDATE public.providers SET review_status = %L WHERE provider_id = %L', 'approved', v_pid);

  -- AC2: Lebensmittel store with halal_meat_only = false is refused with the exact message, stays pending.
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', v_grocery || '{"halal_meat_only": false}', 'pending');
  v_msg := pg_temp.gate(v_review);
  IF v_msg IS DISTINCT FROM 'HALAL_GATE: denied=[halal_meat_only], unanswered=[]' THEN
    RAISE EXCEPTION 'AC2: expected denied=[halal_meat_only], got %', v_msg;
  END IF;
  IF pg_temp.status_of(v_pid) <> 'pending' THEN RAISE EXCEPTION 'AC2: refused store changed status'; END IF;
  -- Each applicable grocery question blocks on false and on NULL; names come out in question order.
  PERFORM pg_temp.put(v_pid, 'store', 'groceries',
    '{"no_riba": null, "no_gambling_products": true, "no_adult_products": false, "no_alcohol_tobacco": true, "halal_meat_only": true}', 'pending');
  v_msg := pg_temp.gate(v_review);
  IF v_msg IS DISTINCT FROM 'HALAL_GATE: denied=[no_adult_products], unanswered=[no_riba,no_pork_products]' THEN
    RAISE EXCEPTION 'AC2: grocery mixed answers, got %', v_msg;
  END IF;

  -- AC3: Kleidung & Mode with base four + modest_clothing, meat/cosmetics NULL: approved, marker set.
  PERFORM pg_temp.put(v_pid, 'store', 'clothing-fashion', v_base || '{"modest_clothing": true}', 'pending');
  v_msg := pg_temp.gate(v_review);
  IF v_msg IS NOT NULL THEN RAISE EXCEPTION 'AC3: clothing store refused: %', v_msg; END IF;
  IF pg_temp.status_of(v_pid) <> 'approved' OR pg_temp.sp(v_pid)->>'store_rules_checked_at' IS NULL THEN
    RAISE EXCEPTION 'AC3: clothing store not approved or store_rules_checked_at not set';
  END IF;
  -- Clothing without modest_clothing is refused, and never asked the meat questions.
  PERFORM pg_temp.put(v_pid, 'store', 'clothing-fashion', v_base, 'pending');
  v_msg := pg_temp.gate(v_review);
  IF v_msg IS DISTINCT FROM 'HALAL_GATE: denied=[], unanswered=[modest_clothing]' THEN
    RAISE EXCEPTION 'AC3: clothing without modest_clothing, got %', v_msg;
  END IF;
  -- Kosmetik & Pflege asks no_pork_alcohol_ingredients.
  PERFORM pg_temp.put(v_pid, 'store', 'cosmetics-care', v_base || '{"no_pork_alcohol_ingredients": false}', 'pending');
  v_msg := pg_temp.gate(v_review);
  IF v_msg IS DISTINCT FROM 'HALAL_GATE: denied=[no_pork_alcohol_ingredients], unanswered=[]' THEN
    RAISE EXCEPTION 'AC3: cosmetics store, got %', v_msg;
  END IF;

  -- AC4: any other store category (and no category) with only the base four true is approved.
  PERFORM pg_temp.put(v_pid, 'store', 'electronics', v_base, 'pending');
  v_msg := pg_temp.gate(v_review);
  IF v_msg IS NOT NULL OR pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC4: electronics store: %', v_msg; END IF;
  PERFORM pg_temp.put(v_pid, 'store', NULL, v_base, 'pending');
  v_msg := pg_temp.gate(v_review);
  IF v_msg IS NOT NULL OR pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC4: store without category: %', v_msg; END IF;
  PERFORM pg_temp.put(v_pid, 'store', 'electronics', v_base || '{"no_riba": false}', 'pending');
  IF pg_temp.gate(v_review) IS DISTINCT FROM 'HALAL_GATE: denied=[no_riba], unanswered=[]' THEN
    RAISE EXCEPTION 'AC4: base question false not refused';
  END IF;

  -- AC5: no store_providers row: every applicable question unanswered.
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', NULL, 'pending');
  v_msg := pg_temp.gate(v_review);
  IF v_msg IS DISTINCT FROM
     'HALAL_GATE: denied=[], unanswered=[no_riba,no_gambling_products,no_adult_products,no_alcohol_tobacco,halal_meat_only,no_pork_products]' THEN
    RAISE EXCEPTION 'AC5: missing row, got %', v_msg;
  END IF;
  IF pg_temp.status_of(v_pid) <> 'pending' THEN RAISE EXCEPTION 'AC5: refused store changed status'; END IF;

  -- AC6: legacy no_alcohol / no_pork / no_gambling false do not block when the new answers are all true.
  PERFORM pg_temp.put(v_pid, 'store', 'groceries',
    v_grocery || '{"no_alcohol": false, "no_pork": false, "no_gambling": false}', 'pending');
  v_msg := pg_temp.gate(v_review);
  IF v_msg IS NOT NULL OR pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC6: legacy answers blocked: %', v_msg; END IF;
  v_sp := pg_temp.sp(v_pid);
  IF (v_sp->>'no_alcohol')::boolean OR (v_sp->>'no_pork')::boolean OR (v_sp->>'no_gambling')::boolean THEN
    RAISE EXCEPTION 'AC6: legacy answers were rewritten';
  END IF;

  -- AC7: approved store, applicable answer true -> false and NULL -> false: needs_revision with feedback.
  FOREACH v_col IN ARRAY ARRAY['true', 'null'] LOOP
    PERFORM pg_temp.put(v_pid, 'store', 'groceries', v_grocery || jsonb_build_object('halal_meat_only', v_col::jsonb), 'approved');
    UPDATE public.providers SET reviewed_by = v_admin WHERE provider_id = v_pid;
    UPDATE public.store_providers SET halal_meat_only = false WHERE provider_id = v_pid;
    SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
    IF v_row.review_status <> 'needs_revision' THEN RAISE EXCEPTION 'AC7: % -> false did not flag', v_col; END IF;
    IF coalesce(v_row.review_feedback, '') NOT LIKE '%Halal-Fleisch%' THEN
      RAISE EXCEPTION 'AC7: feedback missing the question: %', v_row.review_feedback;
    END IF;
    IF v_row.reviewed_by IS NOT NULL OR v_row.reviewed_at IS NULL THEN RAISE EXCEPTION 'AC7: reviewed_by/at not reset'; END IF;
  END LOOP;
  -- true -> NULL on an applicable answer flags too (a value other than true).
  PERFORM pg_temp.put(v_pid, 'store', 'electronics', v_base, 'approved');
  UPDATE public.store_providers SET no_riba = NULL WHERE provider_id = v_pid;
  IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN RAISE EXCEPTION 'AC7: true -> NULL did not flag'; END IF;
  -- Non-applicable columns never flag: meat on clothing, modest on grocery, cosmetics on electronics.
  PERFORM pg_temp.put(v_pid, 'store', 'clothing-fashion', v_base || '{"modest_clothing": true, "halal_meat_only": true}', 'approved');
  UPDATE public.store_providers SET halal_meat_only = false, no_pork_products = false, no_pork_alcohol_ingredients = false
   WHERE provider_id = v_pid;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC7: non-applicable change flagged a clothing store'; END IF;
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', v_grocery, 'approved');
  UPDATE public.store_providers SET modest_clothing = false WHERE provider_id = v_pid;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC7: modest_clothing flagged a grocery'; END IF;
  -- Legacy columns never flag.
  UPDATE public.store_providers SET no_alcohol = false, no_pork = false, no_gambling = false WHERE provider_id = v_pid;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC7: legacy column flagged a store'; END IF;
  -- Unchanged stored false / NULL re-sent (legacy approved store, nothing answered yet): no flag.
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', '{"no_riba": false}', 'approved');
  UPDATE public.store_providers SET no_riba = false, halal_meat_only = NULL WHERE provider_id = v_pid;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC7: unchanged values flagged'; END IF;
  -- Insert path: approved store without a row gets one with NULL answers: no flag; with an applicable false: flag.
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', NULL, 'approved');
  INSERT INTO public.store_providers (provider_id) VALUES (v_pid);
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC7: insert with NULL answers flagged'; END IF;
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', NULL, 'approved');
  INSERT INTO public.store_providers (provider_id, modest_clothing) VALUES (v_pid, false);
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC7: insert with non-applicable false flagged'; END IF;
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', NULL, 'approved');
  INSERT INTO public.store_providers (provider_id, no_pork_products) VALUES (v_pid, false);
  IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN RAISE EXCEPTION 'AC7: insert with applicable false not flagged'; END IF;
  -- Pending stores are never touched by the flag.
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', v_grocery, 'pending');
  UPDATE public.store_providers SET halal_meat_only = false WHERE provider_id = v_pid;
  SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
  IF v_row.review_status <> 'pending' OR v_row.review_feedback IS NOT NULL THEN RAISE EXCEPTION 'AC7: pending store touched'; END IF;
  -- A non-store listing writing the new columns is never flagged or gated.
  PERFORM pg_temp.put(v_pid, 'food', NULL, v_grocery, 'approved');
  UPDATE public.store_providers SET halal_meat_only = false, no_riba = false WHERE provider_id = v_pid;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC7: food listing flagged by store answers'; END IF;

  -- AC8 (PO decision, replaces "stays approved"): an approved store whose main category or listing type changes is
  -- re-checked at commit against the NEW category. Unmet -> needs_revision with the unmet questions named, marker cleared.
  -- Met -> stays approved, marker cleared. Decided on the final answers of the transaction.
  -- Owner moves clothing -> groceries without meat answers (RLS path, deferred check fired as the owner).
  PERFORM pg_temp.put(v_pid, 'store', 'clothing-fashion', v_base || '{"modest_clothing": true}', 'pending');
  IF pg_temp.gate(v_review) IS NOT NULL THEN RAISE EXCEPTION 'AC8: setup approval refused'; END IF;
  UPDATE public.providers SET reviewed_by = v_admin WHERE provider_id = v_pid;
  v_cat := pg_temp.cat('groceries');  -- API roles cannot call pg_temp helpers
  PERFORM pg_temp.as_role('authenticated', v_owner);
  UPDATE public.providers SET category_id = v_cat WHERE provider_id = v_pid;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  PERFORM set_config('role', 'postgres', true);
  SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
  IF v_row.category_id IS DISTINCT FROM v_cat THEN RAISE EXCEPTION 'AC8: owner category change did not land'; END IF;
  IF v_row.review_status <> 'needs_revision' THEN RAISE EXCEPTION 'AC8: owner clothing -> groceries stayed %', v_row.review_status; END IF;
  IF coalesce(v_row.review_feedback, '') NOT LIKE '%Nur Halal-Fleisch%Keine Schweinefleischprodukte%' THEN
    RAISE EXCEPTION 'AC8: feedback does not name the unmet questions: %', v_row.review_feedback;
  END IF;
  IF v_row.reviewed_by IS NOT NULL OR v_row.reviewed_at IS NULL THEN RAISE EXCEPTION 'AC8: reviewed_by/at not reset'; END IF;
  IF pg_temp.sp(v_pid)->>'store_rules_checked_at' IS NOT NULL THEN RAISE EXCEPTION 'AC8: marker not cleared'; END IF;
  -- Re-approval then asks the grocery answers, and passes with them.
  IF pg_temp.gate(v_review) IS DISTINCT FROM 'HALAL_GATE: denied=[], unanswered=[halal_meat_only,no_pork_products]' THEN
    RAISE EXCEPTION 'AC8: re-approval did not ask the grocery answers';
  END IF;
  IF pg_temp.gate(format($q$SELECT public.admin_review_provider(%L, 'approved', NULL, %L,
       '{"halal_meat_only": true, "no_pork_products": true}')$q$, v_pid, v_admin)) IS NOT NULL THEN
    RAISE EXCEPTION 'AC8: re-approval with the grocery answers refused';
  END IF;
  IF pg_temp.sp(v_pid)->>'store_rules_checked_at' IS NULL THEN RAISE EXCEPTION 'AC8: re-approval did not set the marker'; END IF;
  -- Owner moves groceries -> clothing with modest_clothing true: met, stays approved, marker cleared.
  v_cat := pg_temp.cat('clothing-fashion');
  PERFORM pg_temp.as_role('authenticated', v_owner);
  UPDATE public.providers SET category_id = v_cat WHERE provider_id = v_pid;
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  PERFORM set_config('role', 'postgres', true);
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC8: owner move with answers met was flagged'; END IF;
  IF pg_temp.sp(v_pid)->>'store_rules_checked_at' IS NOT NULL THEN RAISE EXCEPTION 'AC8: owner category change kept the marker'; END IF;
  -- Clothing -> another base-only category with the base four true: stays approved, marker cleared.
  PERFORM pg_temp.put(v_pid, 'store', 'clothing-fashion',
    v_base || '{"modest_clothing": true, "store_rules_checked_at": "2026-01-01T00:00:00Z"}', 'approved');
  IF pg_temp.gate(format('UPDATE public.providers SET category_id = %L WHERE provider_id = %L', pg_temp.cat('electronics'), v_pid)) IS NOT NULL THEN
    RAISE EXCEPTION 'AC8: category change was refused';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'approved' OR pg_temp.sp(v_pid)->>'store_rules_checked_at' IS NOT NULL THEN
    RAISE EXCEPTION 'AC8: clothing -> electronics not approved without marker';
  END IF;
  -- Same admin_update_provider call changes the category AND supplies the new answers: stays approved
  -- (providers is written before store_providers, so this proves the check reads the final state).
  PERFORM pg_temp.put(v_pid, 'store', 'clothing-fashion', v_base || '{"modest_clothing": true}', 'approved');
  IF pg_temp.gate(format($q$SELECT public.admin_update_provider(%L, jsonb_build_object(
       'providers', jsonb_build_object('category_id', %L::text),
       'store_providers', '{"halal_meat_only": true, "no_pork_products": true}'::jsonb))$q$, v_pid, pg_temp.cat('groceries'))) IS NOT NULL THEN
    RAISE EXCEPTION 'AC8: same-call category change + answers refused';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'AC8: same-call category change + answers was flagged'; END IF;
  -- Same call without the new answers: flagged.
  PERFORM pg_temp.put(v_pid, 'store', 'clothing-fashion', v_base || '{"modest_clothing": true}', 'approved');
  PERFORM pg_temp.gate(format($q$SELECT public.admin_update_provider(%L, jsonb_build_object(
       'providers', jsonb_build_object('category_id', %L::text)))$q$, v_pid, pg_temp.cat('cosmetics-care')));
  IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN RAISE EXCEPTION 'AC8: admin category change with unmet answers not flagged'; END IF;
  -- Legacy approved store (new answers NULL, old ones set) whose category changes: flagged.
  PERFORM pg_temp.put(v_pid, 'store', 'electronics', '{"no_alcohol": true, "no_pork": true, "no_gambling": true}', 'approved');
  PERFORM pg_temp.gate(format('UPDATE public.providers SET category_id = %L WHERE provider_id = %L', pg_temp.cat('household-living'), v_pid));
  IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN RAISE EXCEPTION 'AC8: legacy approved store category change not flagged'; END IF;
  -- Approved store with no store_providers row whose category changes: flagged.
  PERFORM pg_temp.put(v_pid, 'store', 'electronics', NULL, 'approved');
  PERFORM pg_temp.gate(format('UPDATE public.providers SET category_id = %L WHERE provider_id = %L', pg_temp.cat('groceries'), v_pid));
  IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN RAISE EXCEPTION 'AC8: approved store without a row not flagged'; END IF;
  -- Pending store category change: untouched.
  PERFORM pg_temp.put(v_pid, 'store', 'electronics', NULL, 'pending');
  PERFORM pg_temp.gate(format('UPDATE public.providers SET category_id = %L WHERE provider_id = %L', pg_temp.cat('groceries'), v_pid));
  SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
  IF v_row.review_status <> 'pending' OR v_row.review_feedback IS NOT NULL THEN RAISE EXCEPTION 'AC8: pending store touched'; END IF;
  -- Food listing switched to store: same rule. Answers met: approved, marker NULL. Unmet: flagged.
  PERFORM pg_temp.put(v_pid, 'food', NULL, v_base || '{"store_rules_checked_at": "2026-01-01T00:00:00Z"}', 'approved');
  IF pg_temp.gate(format('UPDATE public.providers SET listing_type = %L WHERE provider_id = %L', 'store', v_pid)) IS NOT NULL THEN
    RAISE EXCEPTION 'AC8: food -> store refused';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'approved' OR pg_temp.sp(v_pid)->>'store_rules_checked_at' IS NOT NULL THEN
    RAISE EXCEPTION 'AC8: food -> store with answers met not approved without marker';
  END IF;
  PERFORM pg_temp.put(v_pid, 'food', 'groceries', v_base, 'approved');
  PERFORM pg_temp.gate(format('UPDATE public.providers SET listing_type = %L WHERE provider_id = %L', 'store', v_pid));
  IF pg_temp.status_of(v_pid) <> 'needs_revision' THEN RAISE EXCEPTION 'AC8: food -> store with unmet answers not flagged'; END IF;

  -- AC9: anon / authenticated (owner and admin) cannot write store_rules_checked_at, insert or update.
  FOR v_role, v_uid IN SELECT * FROM (VALUES ('anon', NULL::uuid), ('authenticated', v_owner), ('authenticated', v_admin)) x LOOP
    PERFORM pg_temp.put(v_pid, 'store', 'groceries', v_grocery, 'approved');
    PERFORM pg_temp.as_role(v_role, v_uid);
    BEGIN
      UPDATE public.store_providers SET store_rules_checked_at = now() WHERE provider_id = v_pid;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('role', 'postgres', true);
    IF pg_temp.sp(v_pid)->>'store_rules_checked_at' IS NOT NULL THEN RAISE EXCEPTION 'AC9: % (%) updated the marker', v_role, v_uid; END IF;
    PERFORM pg_temp.put(v_pid, 'store', 'groceries', NULL, 'pending');
    PERFORM pg_temp.as_role(v_role, v_uid);
    BEGIN
      INSERT INTO public.store_providers (provider_id, store_rules_checked_at) VALUES (v_pid, now());
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('role', 'postgres', true);
    IF pg_temp.sp(v_pid)->>'store_rules_checked_at' IS NOT NULL THEN RAISE EXCEPTION 'AC9: % (%) inserted the marker', v_role, v_uid; END IF;
  END LOOP;
  -- An admin's other answer edits still land (the guard is only on the marker).
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', v_grocery, 'pending');
  PERFORM pg_temp.as_role('authenticated', v_admin);
  UPDATE public.store_providers SET no_riba = false WHERE provider_id = v_pid;
  PERFORM set_config('role', 'postgres', true);
  IF (pg_temp.sp(v_pid)->>'no_riba')::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'AC9: admin answer edit did not land'; END IF;
  -- admin_update_provider: API roles cannot call it, and the service-role call ignores the marker key.
  IF has_function_privilege('anon', 'public.admin_update_provider(uuid, jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.admin_update_provider(uuid, jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'AC9: API roles can execute admin_update_provider';
  END IF;
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', v_grocery, 'approved');
  PERFORM public.admin_update_provider(v_pid, '{"store_providers": {"store_rules_checked_at": "2026-01-01T00:00:00Z", "no_riba": true}}');
  IF pg_temp.sp(v_pid)->>'store_rules_checked_at' IS NOT NULL THEN RAISE EXCEPTION 'AC9: admin_update_provider set the marker'; END IF;

  -- Absent key = keep, null = unanswered, for all eight keys in both RPCs.
  FOREACH v_col IN ARRAY ARRAY['no_riba', 'no_gambling_products', 'no_adult_products', 'no_alcohol_tobacco',
                               'halal_meat_only', 'no_pork_products', 'no_pork_alcohol_ingredients', 'modest_clothing'] LOOP
    PERFORM pg_temp.put(v_pid, 'store', 'other', jsonb_build_object(v_col, true), 'pending');
    PERFORM public.admin_update_provider(v_pid, '{"store_providers": {"verification_method": "online"}}');
    IF (pg_temp.sp(v_pid)->>v_col)::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'keys: update_provider absent % not kept', v_col; END IF;
    PERFORM public.admin_update_provider(v_pid, jsonb_build_object('store_providers', jsonb_build_object(v_col, NULL)));
    IF pg_temp.sp(v_pid)->>v_col IS NOT NULL THEN RAISE EXCEPTION 'keys: update_provider null % not stored', v_col; END IF;
    PERFORM public.admin_update_provider(v_pid, jsonb_build_object('store_providers', jsonb_build_object(v_col, false)));
    IF (pg_temp.sp(v_pid)->>v_col)::boolean IS DISTINCT FROM false THEN RAISE EXCEPTION 'keys: update_provider false % not stored', v_col; END IF;

    PERFORM pg_temp.put(v_pid, 'store', 'other', jsonb_build_object(v_col, true), 'pending');
    PERFORM public.admin_review_provider(v_pid, 'pending', NULL, v_admin, '{"verification_method": "online"}');
    IF (pg_temp.sp(v_pid)->>v_col)::boolean IS DISTINCT FROM true THEN RAISE EXCEPTION 'keys: review_provider absent % not kept', v_col; END IF;
    PERFORM public.admin_review_provider(v_pid, 'pending', NULL, v_admin, jsonb_build_object(v_col, NULL));
    IF pg_temp.sp(v_pid)->>v_col IS NOT NULL THEN RAISE EXCEPTION 'keys: review_provider null % not stored', v_col; END IF;
    -- New row from p_halal: an absent key is unanswered.
    PERFORM pg_temp.put(v_pid, 'store', 'other', NULL, 'pending');
    PERFORM public.admin_review_provider(v_pid, 'pending', NULL, v_admin, jsonb_build_object(v_col, true));
    IF (pg_temp.sp(v_pid)->>v_col)::boolean IS DISTINCT FROM true OR pg_temp.sp(v_pid)->>'no_riba' IS NOT NULL AND v_col <> 'no_riba' THEN
      RAISE EXCEPTION 'keys: review_provider new row for % wrong: %', v_col, pg_temp.sp(v_pid);
    END IF;
  END LOOP;
  -- admin_review_provider with p_halal that brings a store to the bar approves in one call.
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', NULL, 'pending');
  IF pg_temp.gate(format('SELECT public.admin_review_provider(%L, %L, NULL, %L, %L)', v_pid, 'approved', v_admin, v_grocery)) IS NOT NULL
     OR pg_temp.status_of(v_pid) <> 'approved' THEN
    RAISE EXCEPTION 'review_provider with p_halal at the bar not approved';
  END IF;

  -- Direct writes (added by foreman): approving a store below the bar is refused at commit for every writer.
  FOR v_role, v_uid IN SELECT * FROM (VALUES ('postgres', NULL::uuid), ('service_role', NULL), ('authenticated', v_admin)) x LOOP
    PERFORM pg_temp.put(v_pid, 'store', 'groceries', v_grocery || '{"no_pork_products": false}', 'pending');
    PERFORM pg_temp.as_role(v_role, v_uid);
    IF pg_temp.gate(v_approve) IS DISTINCT FROM 'HALAL_GATE: denied=[no_pork_products], unanswered=[]' THEN
      RAISE EXCEPTION 'direct: % (%) approved a grocery with a no', v_role, v_uid;
    END IF;
    IF pg_temp.status_of(v_pid) <> 'pending' THEN RAISE EXCEPTION 'direct: refused approve changed status'; END IF;
    PERFORM pg_temp.put(v_pid, 'store', 'groceries', v_grocery, 'pending');
    PERFORM pg_temp.as_role(v_role, v_uid);
    IF pg_temp.gate(v_approve) IS NOT NULL OR pg_temp.status_of(v_pid) <> 'approved' THEN
      RAISE EXCEPTION 'direct: % (%) refused at the bar', v_role, v_uid;
    END IF;
  END LOOP;
  -- No row: refused.
  PERFORM pg_temp.put(v_pid, 'store', 'electronics', NULL, 'pending');
  IF pg_temp.gate(v_approve) IS DISTINCT FROM
     'HALAL_GATE: denied=[], unanswered=[no_riba,no_gambling_products,no_adult_products,no_alcohol_tobacco]' THEN
    RAISE EXCEPTION 'direct: approve without a row not refused';
  END IF;
  -- Direct INSERT as approved: refused without a row (fail closed); allowed when the row arrives at the bar before commit.
  IF pg_temp.gate(format($q$INSERT INTO public.providers (provider_id, provider_name, listing_type, review_status, category_id)
       VALUES (%L, 'Store gate 1316 insert', 'store', 'approved', %L)$q$, v_new, pg_temp.cat('groceries'))) IS NULL THEN
    RAISE EXCEPTION 'direct: insert of an approved store without answers not refused';
  END IF;
  IF EXISTS (SELECT 1 FROM public.providers WHERE provider_id = v_new) THEN RAISE EXCEPTION 'direct: refused insert persisted'; END IF;
  IF pg_temp.gate(format($q$WITH p AS (INSERT INTO public.providers (provider_id, provider_name, listing_type, review_status, category_id)
       VALUES (%L, 'Store gate 1316 insert', 'store', 'approved', %L) RETURNING provider_id)
       INSERT INTO public.store_providers (provider_id, no_riba, no_gambling_products, no_adult_products, no_alcohol_tobacco)
       SELECT provider_id, true, true, true, true FROM p$q$, v_new, pg_temp.cat('electronics'))) IS NOT NULL THEN
    RAISE EXCEPTION 'direct: insert of an approved store with answers at the bar refused';
  END IF;
  -- Multi-row UPDATE with one bad store: the whole statement rolls back.
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', v_grocery, 'pending');
  PERFORM pg_temp.put(v_pid2, 'store', 'groceries', v_grocery || '{"halal_meat_only": null}', 'pending');
  IF pg_temp.gate(format('UPDATE public.providers SET review_status = %L WHERE provider_id IN (%L, %L)', 'approved', v_pid, v_pid2)) IS NULL THEN
    RAISE EXCEPTION 'direct: multi-row approve with a bad store not refused';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'pending' THEN RAISE EXCEPTION 'direct: good row stayed approved after rollback'; END IF;
  -- Unrelated writes on a legacy approved store (nothing answered) change nothing and are not refused.
  PERFORM pg_temp.put(v_pid, 'store', 'groceries', '{"no_alcohol": false}', 'approved');
  IF pg_temp.gate(format('UPDATE public.providers SET provider_name = %L WHERE provider_id = %L', 'renamed 1316', v_pid)) IS NOT NULL
     OR pg_temp.gate(format('UPDATE public.providers SET review_status = %L WHERE provider_id = %L', 'approved', v_pid)) IS NOT NULL
     OR pg_temp.gate(format($q$SELECT public.admin_update_provider(%L, '{"providers": {"provider_name": "renamed again"},
          "store_providers": {"no_alcohol": false, "no_pork": false, "no_gambling": false}}')$q$, v_pid)) IS NOT NULL THEN
    RAISE EXCEPTION 'direct: unrelated write on a legacy approved store refused';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'approved' THEN RAISE EXCEPTION 'direct: unrelated write changed status'; END IF;

  -- admin_update_provider: approve below the bar refused, nothing persists; approve + answers in one call passes
  -- (no marker: only admin_review_provider sets it); approve + category change that misses the new answers persists nothing.
  PERFORM pg_temp.put(v_pid, 'store', 'electronics', v_base || '{"no_riba": null}', 'pending');
  IF pg_temp.gate(format($q$SELECT public.admin_update_provider(%L, '{"providers": {"review_status": "approved"}}')$q$, v_pid)) IS NULL THEN
    RAISE EXCEPTION 'update_provider: approved below the bar';
  END IF;
  IF pg_temp.status_of(v_pid) <> 'pending' THEN RAISE EXCEPTION 'update_provider: refused call changed status'; END IF;
  IF pg_temp.gate(format($q$SELECT public.admin_update_provider(%L, '{"providers": {"review_status": "approved"},
       "store_providers": {"no_riba": true}}')$q$, v_pid)) IS NOT NULL OR pg_temp.status_of(v_pid) <> 'approved' THEN
    RAISE EXCEPTION 'update_provider: approve + answers in one call not approved';
  END IF;
  IF pg_temp.sp(v_pid)->>'store_rules_checked_at' IS NOT NULL THEN RAISE EXCEPTION 'update_provider: set the marker'; END IF;
  PERFORM pg_temp.put(v_pid, 'store', 'electronics', v_base, 'pending');
  IF pg_temp.gate(format($q$SELECT public.admin_update_provider(%L, jsonb_build_object('providers', jsonb_build_object(
       'review_status', 'approved', 'category_id', %L::text)))$q$, v_pid, pg_temp.cat('groceries'))) IS NULL THEN
    RAISE EXCEPTION 'update_provider: approve + category change below the new bar not refused';
  END IF;
  SELECT * INTO v_row FROM public.providers WHERE provider_id = v_pid;
  IF v_row.review_status <> 'pending' OR v_row.category_id IS DISTINCT FROM pg_temp.cat('electronics') THEN
    RAISE EXCEPTION 'update_provider: refused approve + category change persisted something';
  END IF;
  -- Approve + a false answer in one payload ends flagged (same as food, D1 in 165), not approved.
  PERFORM pg_temp.put(v_pid, 'store', 'electronics', v_base, 'pending');
  v_res := public.admin_update_provider(v_pid, '{"providers": {"review_status": "approved"}, "store_providers": {"no_riba": false}}');
  SET CONSTRAINTS ALL IMMEDIATE;
  SET CONSTRAINTS ALL DEFERRED;
  IF pg_temp.status_of(v_pid) = 'approved' THEN RAISE EXCEPTION 'update_provider: approve with a false answer ended approved'; END IF;

  -- Question categories (security F1): an admin or moderator renaming a question slug away (or deleting the category)
  -- would let a grocery be approved without the grocery questions, then renamed back. API roles may not change a slug
  -- FROM or TO groceries / clothing-fashion / cosmetics-care, nor delete those categories. RLS lets admins and
  -- moderators update and delete categories, so the trigger is what is under test.
  FOR v_role, v_uid IN SELECT * FROM (VALUES ('anon', NULL::uuid), ('authenticated', v_mod), ('authenticated', v_admin)) x LOOP
    -- (a) rename away is refused at the rename (so the approve-then-rename-back sequence never starts).
    PERFORM pg_temp.as_role(v_role, v_uid);
    BEGIN
      UPDATE public.categories SET slug = 'groceries-renamed-1316' WHERE slug = 'groceries';
      RAISE EXCEPTION 'F1: % (%) renamed the groceries slug', v_role, v_uid;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    -- (b) delete is refused.
    BEGIN
      DELETE FROM public.categories WHERE slug = 'cosmetics-care';
      RAISE EXCEPTION 'F1: % (%) deleted the cosmetics-care category', v_role, v_uid;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    -- (c) renaming an unrelated category still works: the new slug must exist before renaming back.
    UPDATE public.categories SET slug = 'electronics-renamed-1316' WHERE slug = 'electronics';
    PERFORM set_config('role', 'postgres', true);
    IF (SELECT count(*) FROM public.categories WHERE slug = 'electronics-renamed-1316') <> 1 THEN
      RAISE EXCEPTION 'F1: % (%) unrelated rename did not land', v_role, v_uid;
    END IF;
    PERFORM pg_temp.as_role(v_role, v_uid);
    UPDATE public.categories SET slug = 'electronics' WHERE slug = 'electronics-renamed-1316';
    PERFORM set_config('role', 'postgres', true);
    IF (SELECT count(*) FROM public.categories WHERE slug IN ('groceries', 'clothing-fashion', 'cosmetics-care')) <> 3 THEN
      RAISE EXCEPTION 'F1: a question category changed under % (%)', v_role, v_uid;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.categories WHERE slug = 'electronics') THEN RAISE EXCEPTION 'F1: electronics rename did not land'; END IF;
    -- Rename TO a question slug is refused too (the real one moved away first by postgres).
    UPDATE public.categories SET slug = 'clothing-fashion-away-1316' WHERE slug = 'clothing-fashion';
    PERFORM pg_temp.as_role(v_role, v_uid);
    BEGIN
      UPDATE public.categories SET slug = 'clothing-fashion' WHERE slug = 'electronics';
      RAISE EXCEPTION 'F1: % (%) renamed a category to clothing-fashion', v_role, v_uid;
    EXCEPTION WHEN insufficient_privilege THEN NULL;
    END;
    PERFORM set_config('role', 'postgres', true);
    UPDATE public.categories SET slug = 'clothing-fashion' WHERE slug = 'clothing-fashion-away-1316';
  END LOOP;
  -- Other column edits on a question category still work for admins (only the slug is guarded).
  PERFORM pg_temp.as_role('authenticated', v_admin);
  UPDATE public.categories SET description_en = 'edited 1316' WHERE slug = 'groceries';
  PERFORM set_config('role', 'postgres', true);
  IF (SELECT description_en FROM public.categories WHERE slug = 'groceries') IS DISTINCT FROM 'edited 1316' THEN
    RAISE EXCEPTION 'F1: admin edit of another column on a question category did not land';
  END IF;
  -- (d) postgres and service_role can still change it.
  FOREACH v_role IN ARRAY ARRAY['postgres', 'service_role'] LOOP
    PERFORM pg_temp.as_role(v_role, NULL);
    UPDATE public.categories SET slug = 'groceries-renamed-1316' WHERE slug = 'groceries';
    PERFORM set_config('role', 'postgres', true);
    IF (SELECT count(*) FROM public.categories WHERE slug = 'groceries-renamed-1316') <> 1 THEN
      RAISE EXCEPTION 'F1: % rename did not land', v_role;
    END IF;
    PERFORM pg_temp.as_role(v_role, NULL);
    UPDATE public.categories SET slug = 'groceries' WHERE slug = 'groceries-renamed-1316';
    PERFORM set_config('role', 'postgres', true);
    IF NOT EXISTS (SELECT 1 FROM public.categories WHERE slug = 'groceries') THEN RAISE EXCEPTION 'F1: % rename failed', v_role; END IF;
  END LOOP;

  -- Every question name is a real column: a typo would read as NULL and silently block every approval.
  SELECT string_agg(q, ', ') INTO v_msg
    FROM unnest(public.store_halal_questions(pg_temp.cat('groceries')) || public.store_halal_questions(pg_temp.cat('cosmetics-care'))
                || public.store_halal_questions(pg_temp.cat('clothing-fashion'))) q
   WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_schema = 'public' AND table_name = 'store_providers' AND column_name = q);
  IF v_msg IS NOT NULL THEN RAISE EXCEPTION 'questions: not a store_providers column: %', v_msg; END IF;

  -- Grants: the new functions are not API endpoints.
  IF EXISTS (SELECT 1 FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
               AND p.proname IN ('store_halal_questions', 'store_halal_unmet_answers', 'guard_providers_store_approve',
                                 'guard_store_provider_answers', 'clear_store_rules_checked_at', 'guard_store_rules_checked_at',
                                 'store_halal_unmet_feedback', 'guard_providers_store_category_change',
                                 'guard_store_question_categories')
               AND (has_function_privilege('anon', p.oid, 'EXECUTE') OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
                    OR has_function_privilege('public', p.oid, 'EXECUTE'))) THEN
    RAISE EXCEPTION 'grants: anon, authenticated or PUBLIC can execute a #1316 function';
  END IF;
  IF (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace
        AND proname IN ('store_halal_questions', 'store_halal_unmet_answers', 'guard_providers_store_approve',
                        'guard_store_provider_answers', 'clear_store_rules_checked_at', 'guard_store_rules_checked_at',
                        'store_halal_unmet_feedback', 'guard_providers_store_category_change',
                        'guard_store_question_categories')) <> 9 THEN
    RAISE EXCEPTION 'grants: expected the nine #1316 functions';
  END IF;

  RAISE NOTICE '#1316 store approve gate: all checks passed';
END $$;

ROLLBACK;
