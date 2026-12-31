-- #1316: store approval rule (#998). Apply AFTER 179: admin_update_provider below is 179's body.
-- Rollout (owner, by hand): 179 first, then this file; UAT, then prod. Pre-checks and rollback are in the PR.
--
-- What it does
--   1. Eight nullable store answers on store_providers (true = yes, false = no, NULL = unanswered), no default,
--      no backfill. store_rules_checked_at NULL on an approved store means "not checked under the new rules".
--      Legacy no_alcohol / no_pork / no_gambling stay as they are and no longer count for stores.
--   2. store_halal_questions(category): the base four, plus extras by main category SLUG (ids differ per database):
--      groceries -> halal_meat_only, no_pork_products; cosmetics-care -> no_pork_alcohol_ingredients;
--      clothing-fashion -> modest_clothing. store_halal_unmet_answers(provider) lists denied / unanswered ones;
--      a store with no store_providers row has all of them unanswered.
--   3. admin_review_provider (155's body): stores use the store gate (same HALAL_GATE message), p_halal takes the
--      eight keys (absent = keep, null = unanswered), a successful store approval sets store_rules_checked_at.
--      The food branch is unchanged.
--   4. admin_update_provider (179's body): store_providers takes the eight keys, same rule. Never sets the marker.
--   5. Commit-time gate on providers (store copy of 165): a store becoming approved by UPDATE, or INSERTED as
--      approved, must pass the store gate at commit, for every writer. Fails closed: no row = refused.
--      Re-saving an approved store (approved -> approved) and food -> store on an approved row are not gated.
--   6. Change-to-no flag on store_providers (store copy of 162): an approved store whose APPLICABLE answer changes
--      to a value other than true becomes needs_revision (reason in review_feedback, reviewed_at = now(),
--      reviewed_by = NULL). Unchanged values and non-applicable columns never fire. INSERT fires only on an
--      applicable false: a new row with NULL answers changes nothing (before it, every answer was unanswered),
--      so legacy approved stores without a row are not hidden when one is created.
--   7. A store's main category or listing type changing clears store_rules_checked_at at once. PO decision
--      (2026-12-30, replaces AC8 "stays approved" and decision 6): an APPROVED store is then re-checked at commit
--      against its new category. Unmet answers -> needs_revision (unmet questions named in review_feedback,
--      reviewed_at = now(), reviewed_by = NULL); all met -> stays approved. Deferred, so an admin_update_provider
--      call that changes the category AND supplies the new answers (providers is written first) stays approved.
--      Food -> store follows the same rule. Consequence: a legacy approved store (new answers NULL) whose
--      category or type changes becomes needs_revision.
--   8. No API role (anon, authenticated, admins included) may write store_rules_checked_at, on INSERT or UPDATE.
--      New functions: no EXECUTE for PUBLIC, anon, authenticated; none needs an allow-list entry.
--   9. The questions are keyed on three category slugs, so API roles (admins and moderators included) may not
--      change a slug FROM or TO groceries / clothing-fashion / cosmetics-care, nor delete those categories:
--      otherwise rename -> approve -> rename back would skip the category questions (security F1).
--      postgres and service_role can still change them.
--
-- Lock order (same window as 165, accepted, fails closed): the commit-time gate holds the providers row (the
-- approving write) and then takes FOR SHARE on the store_providers row. The flag trigger and admin_review_provider
-- write store_providers, then providers. admin_update_provider writes providers, then store_providers. An approve
-- can therefore deadlock (40P01) against a concurrent writer of the store row; one side aborts, no bad approval
-- commits, and the app maps 40P01/40001 to a retryable 409.
-- The category re-check (7) takes the same order as the commit gate: the providers row (held by the category
-- write), then FOR SHARE on store_providers, then an UPDATE of the providers row it already holds.
--
-- Idempotent: running it twice changes nothing.

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  v_missing text;
BEGIN
  SELECT string_agg(s, ', ') INTO v_missing
    FROM unnest(ARRAY['groceries', 'clothing-fashion', 'cosmetics-care']) s
   WHERE NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.slug = s);
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION '#1316: category slug missing: %', v_missing;
  END IF;
END $$;

ALTER TABLE public.store_providers
  ADD COLUMN IF NOT EXISTS no_riba boolean,
  ADD COLUMN IF NOT EXISTS no_gambling_products boolean,
  ADD COLUMN IF NOT EXISTS no_adult_products boolean,
  ADD COLUMN IF NOT EXISTS no_alcohol_tobacco boolean,
  ADD COLUMN IF NOT EXISTS halal_meat_only boolean,
  ADD COLUMN IF NOT EXISTS no_pork_products boolean,
  ADD COLUMN IF NOT EXISTS no_pork_alcohol_ingredients boolean,
  ADD COLUMN IF NOT EXISTS modest_clothing boolean,
  ADD COLUMN IF NOT EXISTS store_rules_checked_at timestamptz;

COMMENT ON COLUMN public.store_providers.no_riba IS 'Every store: We offer no interest-based credit or financing.';
COMMENT ON COLUMN public.store_providers.no_gambling_products IS 'Every store: We sell no gambling or lottery products.';
COMMENT ON COLUMN public.store_providers.no_adult_products IS 'Every store: We sell no adult or sexual products.';
COMMENT ON COLUMN public.store_providers.no_alcohol_tobacco IS 'Every store: We sell no alcohol, tobacco or vapes.';
COMMENT ON COLUMN public.store_providers.halal_meat_only IS 'Main category groceries: All meat we sell is halal.';
COMMENT ON COLUMN public.store_providers.no_pork_products IS 'Main category groceries: We sell no pork products.';
COMMENT ON COLUMN public.store_providers.no_pork_alcohol_ingredients IS 'Main category cosmetics-care: Our products contain no pork-derived ingredients and no alcohol.';
COMMENT ON COLUMN public.store_providers.modest_clothing IS 'Main category clothing-fashion: We sell no indecent clothing (modest range only).';
COMMENT ON COLUMN public.store_providers.store_rules_checked_at IS '#1316: set by admin_review_provider on store approval; NULL on an approved store = not checked under the new rules.';

-- Applicable questions, in message order. Not SECURITY DEFINER: only definer functions call it.
CREATE OR REPLACE FUNCTION public.store_halal_questions(p_category_id uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT ARRAY['no_riba', 'no_gambling_products', 'no_adult_products', 'no_alcohol_tobacco']
    || CASE (SELECT c.slug FROM public.categories c WHERE c.category_id = p_category_id)
         WHEN 'groceries' THEN ARRAY['halal_meat_only', 'no_pork_products']
         WHEN 'cosmetics-care' THEN ARRAY['no_pork_alcohol_ingredients']
         WHEN 'clothing-fashion' THEN ARRAY['modest_clothing']
         ELSE ARRAY[]::text[]
       END;
$$;

REVOKE ALL ON FUNCTION public.store_halal_questions(uuid) FROM PUBLIC, anon, authenticated;

-- Store version of halal_unmet_answers (165). FOR SHARE: a concurrent writer setting an answer to false waits for
-- this check (and its flag trigger then runs after it). FOR SHARE is not allowed in a STABLE function.
CREATE OR REPLACE FUNCTION public.store_halal_unmet_answers(p_provider_id uuid, OUT denied text[], OUT unanswered text[])
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_answers jsonb;
  v_q text;
BEGIN
  denied := ARRAY[]::text[];
  unanswered := ARRAY[]::text[];
  SELECT to_jsonb(sp) INTO v_answers FROM public.store_providers sp WHERE sp.provider_id = p_provider_id FOR SHARE;
  -- No row: v_answers is NULL, so every question is unanswered.
  FOREACH v_q IN ARRAY public.store_halal_questions(
    (SELECT p.category_id FROM public.providers p WHERE p.provider_id = p_provider_id)
  ) LOOP
    IF (v_answers->>v_q)::boolean IS NULL THEN unanswered := array_append(unanswered, v_q);
    ELSIF NOT (v_answers->>v_q)::boolean THEN denied := array_append(denied, v_q); END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.store_halal_unmet_answers(uuid) FROM PUBLIC, anon, authenticated;

-- review_feedback text for a flag: German labels of the unmet questions, in question order.
CREATE OR REPLACE FUNCTION public.store_halal_unmet_feedback(p_unmet text[])
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  SELECT 'Halal-Attestierung unvollständig: ' || array_to_string(ARRAY(
    SELECT CASE u
         WHEN 'no_riba' THEN 'Keine Zinsfinanzierung'
         WHEN 'no_gambling_products' THEN 'Keine Glücksspielprodukte'
         WHEN 'no_adult_products' THEN 'Keine Erwachsenenprodukte'
         WHEN 'no_alcohol_tobacco' THEN 'Kein Alkohol, Tabak oder Vapes'
         WHEN 'halal_meat_only' THEN 'Nur Halal-Fleisch'
         WHEN 'no_pork_products' THEN 'Keine Schweinefleischprodukte'
         WHEN 'no_pork_alcohol_ingredients' THEN 'Keine Schwein- oder Alkoholbestandteile'
         WHEN 'modest_clothing' THEN 'Nur dezente Kleidung'
       END
    FROM unnest(p_unmet) WITH ORDINALITY AS t(u, n) ORDER BY n), ', ');
$$;

REVOKE ALL ON FUNCTION public.store_halal_unmet_feedback(text[]) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_review_provider(
  p_provider_id uuid,
  p_review_status public.review_status,
  p_review_feedback text,
  p_reviewer_id uuid,
  p_halal jsonb DEFAULT NULL,
  p_expected_updated_at timestamptz DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_listing_type public.listing_type_enum;
  v_no_alcohol boolean;
  v_no_pork boolean;
  v_no_gambling boolean;
  v_ext_found boolean;
  v_denied text[] := ARRAY[]::text[];
  v_unanswered text[] := ARRAY[]::text[];
  v_rows integer;
  v_result jsonb;
BEGIN
  SELECT p.listing_type INTO v_listing_type
  FROM public.providers p
  WHERE p.provider_id = p_provider_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Provider % does not exist', p_provider_id;
  END IF;

  IF p_reviewer_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.user_id = p_reviewer_id
      AND u.role IN ('admin', 'moderator')
  ) THEN
    RAISE EXCEPTION 'FORBIDDEN: reviewer % is not an admin or moderator', p_reviewer_id;
  END IF;

  -- 1) Persist the submitted halal answers (key-presence semantics).
  IF v_listing_type IN ('food', 'store') AND p_halal IS NOT NULL THEN
    IF v_listing_type = 'food' THEN
      INSERT INTO public.food_providers (
        provider_id, no_alcohol, no_pork, no_gambling,
        verification_method, has_certificate, certificate_url, updated_at
      ) VALUES (
        p_provider_id,
        CASE WHEN p_halal ? 'no_alcohol'  THEN (p_halal->>'no_alcohol')::boolean  ELSE NULL END,
        CASE WHEN p_halal ? 'no_pork'     THEN (p_halal->>'no_pork')::boolean     ELSE NULL END,
        CASE WHEN p_halal ? 'no_gambling' THEN (p_halal->>'no_gambling')::boolean ELSE NULL END,
        COALESCE(NULLIF(p_halal->>'verification_method', ''), 'online'),
        COALESCE((p_halal->>'has_certificate')::boolean, false),
        NULLIF(p_halal->>'certificate_url', ''),
        now()
      )
      ON CONFLICT (provider_id) DO UPDATE SET
        no_alcohol = CASE WHEN p_halal ? 'no_alcohol'
                       THEN (p_halal->>'no_alcohol')::boolean
                       ELSE food_providers.no_alcohol END,
        no_pork = CASE WHEN p_halal ? 'no_pork'
                       THEN (p_halal->>'no_pork')::boolean
                       ELSE food_providers.no_pork END,
        no_gambling = CASE WHEN p_halal ? 'no_gambling'
                       THEN (p_halal->>'no_gambling')::boolean
                       ELSE food_providers.no_gambling END,
        verification_method = CASE WHEN p_halal ? 'verification_method'
                                THEN NULLIF(p_halal->>'verification_method', '')
                                ELSE food_providers.verification_method END,
        has_certificate = CASE WHEN p_halal ? 'has_certificate'
                            THEN (p_halal->>'has_certificate')::boolean
                            ELSE food_providers.has_certificate END,
        certificate_url = CASE WHEN p_halal ? 'certificate_url'
                            THEN NULLIF(p_halal->>'certificate_url', '')
                            ELSE food_providers.certificate_url END,
        updated_at = now();
    ELSE
      INSERT INTO public.store_providers (
        provider_id, no_alcohol, no_pork, no_gambling,
        no_riba, no_gambling_products, no_adult_products, no_alcohol_tobacco,
        halal_meat_only, no_pork_products, no_pork_alcohol_ingredients, modest_clothing,
        verification_method, has_certificate, certificate_url, updated_at
      ) VALUES (
        p_provider_id,
        CASE WHEN p_halal ? 'no_alcohol'  THEN (p_halal->>'no_alcohol')::boolean  ELSE NULL END,
        CASE WHEN p_halal ? 'no_pork'     THEN (p_halal->>'no_pork')::boolean     ELSE NULL END,
        CASE WHEN p_halal ? 'no_gambling' THEN (p_halal->>'no_gambling')::boolean ELSE NULL END,
        CASE WHEN p_halal ? 'no_riba' THEN (p_halal->>'no_riba')::boolean ELSE NULL END,
        CASE WHEN p_halal ? 'no_gambling_products' THEN (p_halal->>'no_gambling_products')::boolean ELSE NULL END,
        CASE WHEN p_halal ? 'no_adult_products' THEN (p_halal->>'no_adult_products')::boolean ELSE NULL END,
        CASE WHEN p_halal ? 'no_alcohol_tobacco' THEN (p_halal->>'no_alcohol_tobacco')::boolean ELSE NULL END,
        CASE WHEN p_halal ? 'halal_meat_only' THEN (p_halal->>'halal_meat_only')::boolean ELSE NULL END,
        CASE WHEN p_halal ? 'no_pork_products' THEN (p_halal->>'no_pork_products')::boolean ELSE NULL END,
        CASE WHEN p_halal ? 'no_pork_alcohol_ingredients' THEN (p_halal->>'no_pork_alcohol_ingredients')::boolean ELSE NULL END,
        CASE WHEN p_halal ? 'modest_clothing' THEN (p_halal->>'modest_clothing')::boolean ELSE NULL END,
        COALESCE(NULLIF(p_halal->>'verification_method', ''), 'online'),
        COALESCE((p_halal->>'has_certificate')::boolean, false),
        NULLIF(p_halal->>'certificate_url', ''),
        now()
      )
      ON CONFLICT (provider_id) DO UPDATE SET
        no_alcohol = CASE WHEN p_halal ? 'no_alcohol'
                       THEN (p_halal->>'no_alcohol')::boolean
                       ELSE store_providers.no_alcohol END,
        no_pork = CASE WHEN p_halal ? 'no_pork'
                       THEN (p_halal->>'no_pork')::boolean
                       ELSE store_providers.no_pork END,
        no_gambling = CASE WHEN p_halal ? 'no_gambling'
                       THEN (p_halal->>'no_gambling')::boolean
                       ELSE store_providers.no_gambling END,
        no_riba = CASE WHEN p_halal ? 'no_riba' THEN (p_halal->>'no_riba')::boolean ELSE store_providers.no_riba END,
        no_gambling_products = CASE WHEN p_halal ? 'no_gambling_products' THEN (p_halal->>'no_gambling_products')::boolean ELSE store_providers.no_gambling_products END,
        no_adult_products = CASE WHEN p_halal ? 'no_adult_products' THEN (p_halal->>'no_adult_products')::boolean ELSE store_providers.no_adult_products END,
        no_alcohol_tobacco = CASE WHEN p_halal ? 'no_alcohol_tobacco' THEN (p_halal->>'no_alcohol_tobacco')::boolean ELSE store_providers.no_alcohol_tobacco END,
        halal_meat_only = CASE WHEN p_halal ? 'halal_meat_only' THEN (p_halal->>'halal_meat_only')::boolean ELSE store_providers.halal_meat_only END,
        no_pork_products = CASE WHEN p_halal ? 'no_pork_products' THEN (p_halal->>'no_pork_products')::boolean ELSE store_providers.no_pork_products END,
        no_pork_alcohol_ingredients = CASE WHEN p_halal ? 'no_pork_alcohol_ingredients' THEN (p_halal->>'no_pork_alcohol_ingredients')::boolean ELSE store_providers.no_pork_alcohol_ingredients END,
        modest_clothing = CASE WHEN p_halal ? 'modest_clothing' THEN (p_halal->>'modest_clothing')::boolean ELSE store_providers.modest_clothing END,
        verification_method = CASE WHEN p_halal ? 'verification_method'
                                THEN NULLIF(p_halal->>'verification_method', '')
                                ELSE store_providers.verification_method END,
        has_certificate = CASE WHEN p_halal ? 'has_certificate'
                            THEN (p_halal->>'has_certificate')::boolean
                            ELSE store_providers.has_certificate END,
        certificate_url = CASE WHEN p_halal ? 'certificate_url'
                            THEN NULLIF(p_halal->>'certificate_url', '')
                            ELSE store_providers.certificate_url END,
        updated_at = now();
    END IF;
  END IF;

  -- 2) Re-assert the halal gate on the post-write values for approvals.
  --    Food: the three food answers (unchanged). Store (#1316): the store questions of its main category.
  IF p_review_status = 'approved' AND v_listing_type IN ('food', 'store') THEN
    IF v_listing_type = 'food' THEN
      SELECT true, fp.no_alcohol, fp.no_pork, fp.no_gambling
        INTO v_ext_found, v_no_alcohol, v_no_pork, v_no_gambling
      FROM public.food_providers fp
      WHERE fp.provider_id = p_provider_id;

      IF v_ext_found IS DISTINCT FROM true THEN
        v_unanswered := ARRAY['no_alcohol', 'no_pork', 'no_gambling'];
      ELSE
        IF v_no_alcohol IS NULL THEN v_unanswered := array_append(v_unanswered, 'no_alcohol');
        ELSIF v_no_alcohol = false THEN v_denied := array_append(v_denied, 'no_alcohol'); END IF;
        IF v_no_pork IS NULL THEN v_unanswered := array_append(v_unanswered, 'no_pork');
        ELSIF v_no_pork = false THEN v_denied := array_append(v_denied, 'no_pork'); END IF;
        IF v_no_gambling IS NULL THEN v_unanswered := array_append(v_unanswered, 'no_gambling');
        ELSIF v_no_gambling = false THEN v_denied := array_append(v_denied, 'no_gambling'); END IF;
      END IF;
    ELSE
      SELECT u.denied, u.unanswered INTO v_denied, v_unanswered
      FROM public.store_halal_unmet_answers(p_provider_id) u;
    END IF;

    IF array_length(v_denied, 1) IS NOT NULL OR array_length(v_unanswered, 1) IS NOT NULL THEN
      RAISE EXCEPTION 'HALAL_GATE: denied=[%], unanswered=[%]',
        array_to_string(v_denied, ','),
        array_to_string(v_unanswered, ',');
    END IF;
  END IF;

  -- 2b) Food approvals always stamp the audit dates, with or without a payload.
  IF p_review_status = 'approved' AND v_listing_type = 'food' THEN
    UPDATE public.food_providers
      SET last_verified_at = now(),
          next_audit_due = now() + interval '6 months',
          updated_at = now()
      WHERE provider_id = p_provider_id;
  END IF;

  -- 2c) Store approvals mark the store as checked under the #1316 rules. Only this RPC sets the marker.
  --     The gate above passed, so the store_providers row exists.
  IF p_review_status = 'approved' AND v_listing_type = 'store' THEN
    UPDATE public.store_providers
      SET store_rules_checked_at = now()
      WHERE provider_id = p_provider_id;
  END IF;

  -- 3) Set the review status with optimistic concurrency.
  UPDATE public.providers SET
    review_status   = p_review_status,
    review_feedback = p_review_feedback,
    reviewed_by     = p_reviewer_id,
    reviewed_at     = now(),
    updated_at      = now()
  WHERE provider_id = p_provider_id
    AND (p_expected_updated_at IS NULL OR updated_at = p_expected_updated_at);

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    IF p_expected_updated_at IS NOT NULL THEN
      RAISE EXCEPTION 'CONFLICT: Provider was modified by another reviewer. Please refresh and try again.';
    ELSE
      RAISE EXCEPTION 'NOT_FOUND: Provider % does not exist', p_provider_id;
    END IF;
  END IF;

  SELECT to_jsonb(p.*) INTO v_result
  FROM public.providers p
  WHERE p.provider_id = p_provider_id;

  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION public.admin_review_provider(uuid, public.review_status, text, uuid, jsonb, timestamptz) IS
  'Issue #548/#886/#987/#1316: one atomic review decision — persists submitted halal answers (key-presence, NULL round-trips), stamps last_verified_at/next_audit_due on food_providers on every food approval, re-asserts the halal gate on post-write values (food: three answers; store: store_halal_unmet_answers), sets store_rules_checked_at on store approval, then sets review_status + reviewed_by/reviewed_at. Raises NOT_FOUND, FORBIDDEN, CONFLICT, or HALAL_GATE.';

REVOKE ALL ON FUNCTION public.admin_review_provider(uuid, public.review_status, text, uuid, jsonb, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_review_provider(uuid, public.review_status, text, uuid, jsonb, timestamptz)
  TO service_role;

CREATE OR REPLACE FUNCTION public.admin_update_provider(
  p_provider_id UUID,
  p_data JSONB
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_providers JSONB;
  v_food_providers JSONB;
  v_store_providers JSONB;
  v_menu_items JSONB;
  v_delivery_links JSONB;
  v_community_service_ids JSONB;
  v_secondary_category_ids JSONB;
  v_locations JSONB;
  v_listing_type TEXT;
  v_result JSONB;
  v_updated_at TIMESTAMPTZ := NOW();
  v_location JSONB;
  v_location_id UUID;
  v_existing_ids UUID[];
BEGIN
  SELECT p.listing_type INTO v_listing_type
  FROM public.providers p
  WHERE p.provider_id = p_provider_id;

  v_providers := p_data->'providers';
  v_food_providers := p_data->'food_providers';
  v_store_providers := p_data->'store_providers';
  v_menu_items := p_data->'menu_items';
  v_delivery_links := p_data->'delivery_links';
  v_community_service_ids := p_data->'community_service_ids';
  v_secondary_category_ids := p_data->'secondary_category_ids';
  v_locations := p_data->'locations';

  IF v_providers IS NOT NULL AND v_providers != 'null'::jsonb THEN
    UPDATE public.providers SET
      provider_name       = COALESCE(v_providers->>'provider_name', provider_name),
      provider_description = CASE WHEN v_providers ? 'provider_description'
                             THEN v_providers->>'provider_description'
                             ELSE provider_description END,
      category_id         = CASE WHEN v_providers ? 'category_id'
                            THEN NULLIF(v_providers->>'category_id', '')::uuid
                            ELSE category_id END,
      listing_type        = CASE WHEN v_providers ? 'listing_type'
                            THEN NULLIF(v_providers->>'listing_type', '')::listing_type_enum
                            ELSE listing_type END,
      address_street      = CASE WHEN v_providers ? 'address_street'
                            THEN v_providers->>'address_street'
                            ELSE address_street END,
      address_zip         = CASE WHEN v_providers ? 'address_zip'
                            THEN v_providers->>'address_zip'
                            ELSE address_zip END,
      address_city        = CASE WHEN v_providers ? 'address_city'
                            THEN v_providers->>'address_city'
                            ELSE address_city END,
      address_country     = CASE WHEN v_providers ? 'address_country'
                            THEN v_providers->>'address_country'
                            ELSE address_country END,
      contact_email       = CASE WHEN v_providers ? 'contact_email'
                            THEN v_providers->>'contact_email'
                            ELSE contact_email END,
      contact_phone       = CASE WHEN v_providers ? 'contact_phone'
                            THEN v_providers->>'contact_phone'
                            ELSE contact_phone END,
      social_website      = CASE WHEN v_providers ? 'social_website'
                            THEN v_providers->>'social_website'
                            ELSE social_website END,
      social_instagram    = CASE WHEN v_providers ? 'social_instagram'
                            THEN v_providers->>'social_instagram'
                            ELSE social_instagram END,
      provider_images     = CASE WHEN v_providers ? 'provider_images'
                            THEN v_providers->'provider_images'
                            ELSE provider_images END,
      review_status      = CASE WHEN v_providers ? 'review_status'
                            THEN NULLIF(v_providers->>'review_status', '')::review_status
                            ELSE review_status END,
      opening_hours       = CASE WHEN v_providers ? 'opening_hours'
                            THEN v_providers->'opening_hours'
                            ELSE opening_hours END,
      muslim_owned        = COALESCE((v_providers->>'muslim_owned')::boolean, muslim_owned),
      has_prayer_space    = COALESCE((v_providers->>'has_prayer_space')::boolean, has_prayer_space),
      family_friendly     = COALESCE((v_providers->>'family_friendly')::boolean, family_friendly),
      women_friendly      = COALESCE((v_providers->>'women_friendly')::boolean, women_friendly),
      children_friendly   = COALESCE((v_providers->>'children_friendly')::boolean, children_friendly),
      makes_donations     = COALESCE((v_providers->>'makes_donations')::boolean, makes_donations),
      has_parking         = COALESCE((v_providers->>'has_parking')::boolean, has_parking),
      economic_solidarity = COALESCE((v_providers->>'economic_solidarity')::boolean, economic_solidarity),
      updated_at          = v_updated_at
    WHERE provider_id = p_provider_id;
  END IF;

  -- Replace secondary categories (#254). Runs after the providers UPDATE on
  -- purpose: the sync trigger just reset the junction to the new primary,
  -- so "non-primary" must be measured against the CURRENT providers row.
  IF p_data ? 'secondary_category_ids' THEN
    DELETE FROM public.provider_categories
     WHERE provider_id = p_provider_id
       AND category_id <> (SELECT category_id FROM public.providers WHERE provider_id = p_provider_id);
    IF jsonb_array_length(v_secondary_category_ids) > 0 THEN
      INSERT INTO public.provider_categories (provider_id, category_id)
      SELECT p_provider_id, value::uuid
        FROM jsonb_array_elements_text(v_secondary_category_ids) AS value
      ON CONFLICT DO NOTHING;
    END IF;
  END IF;

  -- Upsert food_providers extension
  IF v_food_providers IS NOT NULL AND v_food_providers != 'null'::jsonb THEN
    INSERT INTO public.food_providers (
      provider_id, verification_method, has_certificate, certificate_url,
      no_alcohol, no_pork, no_gambling, updated_at
    ) VALUES (
      p_provider_id,
      COALESCE(NULLIF(v_food_providers->>'verification_method', ''), 'online'),
      COALESCE((v_food_providers->>'has_certificate')::boolean, false),
      NULLIF(v_food_providers->>'certificate_url', ''),
      CASE WHEN v_food_providers ? 'no_alcohol' THEN (v_food_providers->>'no_alcohol')::boolean ELSE NULL END,
      CASE WHEN v_food_providers ? 'no_pork' THEN (v_food_providers->>'no_pork')::boolean ELSE NULL END,
      CASE WHEN v_food_providers ? 'no_gambling' THEN (v_food_providers->>'no_gambling')::boolean ELSE NULL END,
      v_updated_at
    )
    ON CONFLICT (provider_id) DO UPDATE SET
      verification_method = COALESCE(NULLIF(EXCLUDED.verification_method, ''), food_providers.verification_method, 'online'),
      has_certificate     = COALESCE(EXCLUDED.has_certificate, food_providers.has_certificate),
      certificate_url     = COALESCE(NULLIF(EXCLUDED.certificate_url, ''), food_providers.certificate_url),
      no_alcohol          = CASE WHEN v_food_providers ? 'no_alcohol' THEN (v_food_providers->>'no_alcohol')::boolean ELSE food_providers.no_alcohol END,
      no_pork          = CASE WHEN v_food_providers ? 'no_pork' THEN (v_food_providers->>'no_pork')::boolean ELSE food_providers.no_pork END,
      no_gambling          = CASE WHEN v_food_providers ? 'no_gambling' THEN (v_food_providers->>'no_gambling')::boolean ELSE food_providers.no_gambling END,
      updated_at          = v_updated_at;
  END IF;

  -- Upsert store_providers extension. #1316: the eight store answers, absent key = keep, null = unanswered.
  -- store_rules_checked_at is never written here (only admin_review_provider sets it).
  IF v_store_providers IS NOT NULL AND v_store_providers != 'null'::jsonb THEN
    INSERT INTO public.store_providers (
      provider_id, verification_method, has_certificate, certificate_url,
      no_alcohol, no_pork, no_gambling,
      no_riba, no_gambling_products, no_adult_products, no_alcohol_tobacco,
      halal_meat_only, no_pork_products, no_pork_alcohol_ingredients, modest_clothing, updated_at
    ) VALUES (
      p_provider_id,
      COALESCE(NULLIF(v_store_providers->>'verification_method', ''), 'online'),
      COALESCE((v_store_providers->>'has_certificate')::boolean, false),
      NULLIF(v_store_providers->>'certificate_url', ''),
      CASE WHEN v_store_providers ? 'no_alcohol' THEN (v_store_providers->>'no_alcohol')::boolean ELSE NULL END,
      CASE WHEN v_store_providers ? 'no_pork' THEN (v_store_providers->>'no_pork')::boolean ELSE NULL END,
      CASE WHEN v_store_providers ? 'no_gambling' THEN (v_store_providers->>'no_gambling')::boolean ELSE NULL END,
      CASE WHEN v_store_providers ? 'no_riba' THEN (v_store_providers->>'no_riba')::boolean ELSE NULL END,
      CASE WHEN v_store_providers ? 'no_gambling_products' THEN (v_store_providers->>'no_gambling_products')::boolean ELSE NULL END,
      CASE WHEN v_store_providers ? 'no_adult_products' THEN (v_store_providers->>'no_adult_products')::boolean ELSE NULL END,
      CASE WHEN v_store_providers ? 'no_alcohol_tobacco' THEN (v_store_providers->>'no_alcohol_tobacco')::boolean ELSE NULL END,
      CASE WHEN v_store_providers ? 'halal_meat_only' THEN (v_store_providers->>'halal_meat_only')::boolean ELSE NULL END,
      CASE WHEN v_store_providers ? 'no_pork_products' THEN (v_store_providers->>'no_pork_products')::boolean ELSE NULL END,
      CASE WHEN v_store_providers ? 'no_pork_alcohol_ingredients' THEN (v_store_providers->>'no_pork_alcohol_ingredients')::boolean ELSE NULL END,
      CASE WHEN v_store_providers ? 'modest_clothing' THEN (v_store_providers->>'modest_clothing')::boolean ELSE NULL END,
      v_updated_at
    )
    ON CONFLICT (provider_id) DO UPDATE SET
      verification_method = COALESCE(NULLIF(EXCLUDED.verification_method, ''), store_providers.verification_method, 'online'),
      has_certificate     = COALESCE(EXCLUDED.has_certificate, store_providers.has_certificate),
      certificate_url     = COALESCE(NULLIF(EXCLUDED.certificate_url, ''), store_providers.certificate_url),
      no_alcohol          = CASE WHEN v_store_providers ? 'no_alcohol' THEN (v_store_providers->>'no_alcohol')::boolean ELSE store_providers.no_alcohol END,
      no_pork          = CASE WHEN v_store_providers ? 'no_pork' THEN (v_store_providers->>'no_pork')::boolean ELSE store_providers.no_pork END,
      no_gambling          = CASE WHEN v_store_providers ? 'no_gambling' THEN (v_store_providers->>'no_gambling')::boolean ELSE store_providers.no_gambling END,
      no_riba = CASE WHEN v_store_providers ? 'no_riba' THEN (v_store_providers->>'no_riba')::boolean ELSE store_providers.no_riba END,
      no_gambling_products = CASE WHEN v_store_providers ? 'no_gambling_products' THEN (v_store_providers->>'no_gambling_products')::boolean ELSE store_providers.no_gambling_products END,
      no_adult_products = CASE WHEN v_store_providers ? 'no_adult_products' THEN (v_store_providers->>'no_adult_products')::boolean ELSE store_providers.no_adult_products END,
      no_alcohol_tobacco = CASE WHEN v_store_providers ? 'no_alcohol_tobacco' THEN (v_store_providers->>'no_alcohol_tobacco')::boolean ELSE store_providers.no_alcohol_tobacco END,
      halal_meat_only = CASE WHEN v_store_providers ? 'halal_meat_only' THEN (v_store_providers->>'halal_meat_only')::boolean ELSE store_providers.halal_meat_only END,
      no_pork_products = CASE WHEN v_store_providers ? 'no_pork_products' THEN (v_store_providers->>'no_pork_products')::boolean ELSE store_providers.no_pork_products END,
      no_pork_alcohol_ingredients = CASE WHEN v_store_providers ? 'no_pork_alcohol_ingredients' THEN (v_store_providers->>'no_pork_alcohol_ingredients')::boolean ELSE store_providers.no_pork_alcohol_ingredients END,
      modest_clothing = CASE WHEN v_store_providers ? 'modest_clothing' THEN (v_store_providers->>'modest_clothing')::boolean ELSE store_providers.modest_clothing END,
      updated_at          = v_updated_at;
  END IF;

  -- Replace menu items
  IF p_data ? 'menu_items' THEN
    DELETE FROM public.food_menu WHERE provider_id = p_provider_id;
    IF jsonb_array_length(v_menu_items) > 0 THEN
      INSERT INTO public.food_menu (provider_id, name_de, name_en, description_de, price_cents, category, is_available, sort_order, updated_at)
      SELECT
        p_provider_id,
        item->>'name_de',
        item->>'name_en',
        item->>'description_de',
        NULLIF(item->>'price_cents', '')::int,
        NULLIF(item->>'category', ''),
        COALESCE((item->>'is_available')::boolean, true),
        COALESCE((item->>'sort_order')::int, 0),
        v_updated_at
      FROM jsonb_array_elements(v_menu_items) AS item;
    END IF;
  END IF;

  -- Replace delivery links
  IF p_data ? 'delivery_links' THEN
    DELETE FROM public.provider_delivery_links WHERE provider_id = p_provider_id;
    IF jsonb_array_length(v_delivery_links) > 0 THEN
      INSERT INTO public.provider_delivery_links (provider_id, platform, platform_url, platform_slug, is_active, updated_at)
      SELECT
        p_provider_id,
        item->>'platform',
        item->>'platform_url',
        NULLIF(item->>'platform_slug', ''),
        COALESCE((item->>'is_active')::boolean, true),
        v_updated_at
      FROM jsonb_array_elements(v_delivery_links) AS item;
    END IF;
  END IF;

  -- Replace community service engagements
  IF p_data ? 'community_service_ids' THEN
    DELETE FROM public.provider_engagements WHERE initiating_provider_id = p_provider_id;
    IF jsonb_array_length(v_community_service_ids) > 0 THEN
      INSERT INTO public.provider_engagements (initiating_provider_id, engaged_provider_id)
      SELECT p_provider_id, value::uuid
      FROM jsonb_array_elements_text(v_community_service_ids) AS value;
    END IF;
  END IF;

  -- Upsert locations
  IF p_data ? 'locations' THEN
    v_existing_ids := ARRAY[]::uuid[];
    IF jsonb_array_length(v_locations) > 0 THEN
      FOR v_location IN SELECT * FROM jsonb_array_elements(v_locations)
      LOOP
        v_location_id := NULLIF(v_location->>'location_id', '')::uuid;

        -- Update in place when the id already belongs to this provider.
        IF v_location_id IS NOT NULL THEN
          UPDATE public.locations SET
            location_name    = COALESCE(NULLIF(v_location->>'location_name', ''), location_name),
            address_street   = COALESCE(NULLIF(v_location->>'address_street', ''), address_street),
            address_zip      = COALESCE(NULLIF(v_location->>'address_zip', ''), address_zip),
            address_city     = COALESCE(NULLIF(v_location->>'address_city', ''), address_city),
            address_country  = COALESCE(NULLIF(v_location->>'address_country', ''), address_country),
            location_latitude = COALESCE(NULLIF(v_location->>'location_latitude', '')::numeric, location_latitude),
            location_longitude = COALESCE(NULLIF(v_location->>'location_longitude', '')::numeric, location_longitude),
            opening_hours    = CASE WHEN v_location ? 'opening_hours'
                               THEN v_location->'opening_hours'
                               ELSE opening_hours END,
            contact_phone    = COALESCE(NULLIF(v_location->>'contact_phone', ''), contact_phone),
            is_primary       = COALESCE(NULLIF(v_location->>'is_primary', '')::boolean, is_primary),
            updated_at       = v_updated_at
          WHERE location_id = v_location_id AND provider_id = p_provider_id;

          IF FOUND THEN
            v_existing_ids := array_append(v_existing_ids, v_location_id);
            CONTINUE;
          END IF;

          -- An id was supplied but matches no row for this provider. Never touch
          -- another provider's location, and never hit a bare PK unique violation.
          IF EXISTS (SELECT 1 FROM public.locations WHERE location_id = v_location_id) THEN
            RAISE EXCEPTION 'location % belongs to another provider', v_location_id
              USING ERRCODE = 'check_violation';
          END IF;
        END IF;

        -- Insert: either no id was supplied, or the client generated one for a
        -- brand-new location (the admin edit form does exactly this).
        INSERT INTO public.locations (
          location_id, provider_id, location_name, address_street, address_zip, address_city,
          address_country, location_latitude, location_longitude, opening_hours,
          contact_phone, is_primary, updated_at
        ) VALUES (
          COALESCE(v_location_id, gen_random_uuid()),
          p_provider_id,
          NULLIF(v_location->>'location_name', ''),
          NULLIF(v_location->>'address_street', ''),
          NULLIF(v_location->>'address_zip', ''),
          NULLIF(v_location->>'address_city', ''),
          COALESCE(NULLIF(v_location->>'address_country', ''), 'DE'),
          NULLIF(v_location->>'location_latitude', '')::numeric,
          NULLIF(v_location->>'location_longitude', '')::numeric,
          CASE WHEN v_location ? 'opening_hours' THEN v_location->'opening_hours' ELSE NULL END,
          NULLIF(v_location->>'contact_phone', ''),
          COALESCE(NULLIF(v_location->>'is_primary', '')::boolean, false),
          v_updated_at
        )
        RETURNING location_id INTO v_location_id;

        -- The inserted row must survive the delete-sweep below.
        v_existing_ids := array_append(v_existing_ids, v_location_id);
      END LOOP;

      -- Prune only when the caller actually sent a list. An empty or null
      -- locations payload must never wipe a provider's locations: with an
      -- empty v_existing_ids, `location_id <> ALL(...)` is true for every row.
      DELETE FROM public.locations
      WHERE provider_id = p_provider_id
        AND location_id <> ALL(v_existing_ids);
    END IF;
  END IF;

  SELECT to_jsonb(p.*)
  INTO v_result
  FROM public.providers p
  WHERE p.provider_id = p_provider_id;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_provider(UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_provider(UUID, JSONB) TO service_role;

-- 5. Commit-time gate. Re-reads the current rows at commit, not the row version that queued the event.
CREATE OR REPLACE FUNCTION public.guard_providers_store_approve()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_denied text[];
  v_unanswered text[];
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.providers
     WHERE provider_id = NEW.provider_id AND listing_type = 'store' AND review_status = 'approved'
  ) THEN
    SELECT u.denied, u.unanswered INTO v_denied, v_unanswered FROM public.store_halal_unmet_answers(NEW.provider_id) u;
    IF cardinality(v_denied) > 0 OR cardinality(v_unanswered) > 0 THEN
      RAISE EXCEPTION 'HALAL_GATE: denied=[%], unanswered=[%]',
        array_to_string(v_denied, ','), array_to_string(v_unanswered, ',');
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_providers_store_approve() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS providers_store_approve_gate ON public.providers;
DROP TRIGGER IF EXISTS providers_store_approve_gate_insert ON public.providers;

CREATE CONSTRAINT TRIGGER providers_store_approve_gate
  AFTER UPDATE OF review_status, listing_type ON public.providers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (
    NEW.review_status = 'approved' AND NEW.listing_type = 'store'
    AND OLD.review_status IS DISTINCT FROM 'approved'  -- re-saves and food -> store on approved rows are not gated
  )
  EXECUTE FUNCTION public.guard_providers_store_approve();

-- Insert as approved: the store_providers row may arrive later in the same transaction (checked at commit).
CREATE CONSTRAINT TRIGGER providers_store_approve_gate_insert
  AFTER INSERT ON public.providers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW.review_status = 'approved' AND NEW.listing_type = 'store')
  EXECUTE FUNCTION public.guard_providers_store_approve();

-- 6. Change-to-no flag. SECURITY DEFINER: the writer may not be allowed to update providers.review_status.
CREATE OR REPLACE FUNCTION public.guard_store_provider_answers()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_questions text[];
  v_new jsonb := to_jsonb(NEW);
  v_old jsonb;
  v_q text;
  v_fire boolean := false;
  v_unmet text[] := ARRAY[]::text[];
BEGIN
  SELECT public.store_halal_questions(p.category_id) INTO v_questions
    FROM public.providers p
   WHERE p.provider_id = NEW.provider_id AND p.listing_type = 'store' AND p.review_status = 'approved';
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD);
  END IF;
  FOREACH v_q IN ARRAY v_questions LOOP
    IF (v_new->>v_q)::boolean IS NOT TRUE THEN
      v_unmet := array_append(v_unmet, v_q);
      -- INSERT: only a false is a change (NULL was already unanswered). UPDATE: any change to a non-true value.
      IF (TG_OP = 'INSERT' AND (v_new->>v_q)::boolean = false)
         OR (TG_OP = 'UPDATE' AND (v_new->v_q) IS DISTINCT FROM (v_old->v_q)) THEN
        v_fire := true;
      END IF;
    END IF;
  END LOOP;
  IF v_fire THEN
    UPDATE public.providers
       SET review_status = 'needs_revision',
           review_feedback = public.store_halal_unmet_feedback(v_unmet),
           reviewed_at = now(),
           reviewed_by = NULL
     WHERE provider_id = NEW.provider_id;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_store_provider_answers() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS store_providers_answers_guard_insert ON public.store_providers;
DROP TRIGGER IF EXISTS store_providers_answers_guard_update ON public.store_providers;

CREATE TRIGGER store_providers_answers_guard_insert
  AFTER INSERT ON public.store_providers
  FOR EACH ROW
  WHEN (false = ANY (ARRAY[NEW.no_riba, NEW.no_gambling_products, NEW.no_adult_products, NEW.no_alcohol_tobacco, NEW.halal_meat_only, NEW.no_pork_products, NEW.no_pork_alcohol_ingredients, NEW.modest_clothing]))
  EXECUTE FUNCTION public.guard_store_provider_answers();

CREATE TRIGGER store_providers_answers_guard_update
  AFTER UPDATE OF no_riba, no_gambling_products, no_adult_products, no_alcohol_tobacco, halal_meat_only, no_pork_products, no_pork_alcohol_ingredients, modest_clothing ON public.store_providers
  FOR EACH ROW
  WHEN (
    (NEW.no_riba IS NOT TRUE AND NEW.no_riba IS DISTINCT FROM OLD.no_riba)
    OR (NEW.no_gambling_products IS NOT TRUE AND NEW.no_gambling_products IS DISTINCT FROM OLD.no_gambling_products)
    OR (NEW.no_adult_products IS NOT TRUE AND NEW.no_adult_products IS DISTINCT FROM OLD.no_adult_products)
    OR (NEW.no_alcohol_tobacco IS NOT TRUE AND NEW.no_alcohol_tobacco IS DISTINCT FROM OLD.no_alcohol_tobacco)
    OR (NEW.halal_meat_only IS NOT TRUE AND NEW.halal_meat_only IS DISTINCT FROM OLD.halal_meat_only)
    OR (NEW.no_pork_products IS NOT TRUE AND NEW.no_pork_products IS DISTINCT FROM OLD.no_pork_products)
    OR (NEW.no_pork_alcohol_ingredients IS NOT TRUE AND NEW.no_pork_alcohol_ingredients IS DISTINCT FROM OLD.no_pork_alcohol_ingredients)
    OR (NEW.modest_clothing IS NOT TRUE AND NEW.modest_clothing IS DISTINCT FROM OLD.modest_clothing)
  )
  EXECUTE FUNCTION public.guard_store_provider_answers();

-- 7. Main category or listing type change on a store clears the marker at once. SECURITY DEFINER: owners may change
--    category_id (RLS) but must not need write access to store_providers for this.
CREATE OR REPLACE FUNCTION public.clear_store_rules_checked_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.store_providers
     SET store_rules_checked_at = NULL
   WHERE provider_id = NEW.provider_id AND store_rules_checked_at IS NOT NULL;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.clear_store_rules_checked_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS providers_store_rules_recheck ON public.providers;

CREATE TRIGGER providers_store_rules_recheck
  AFTER UPDATE OF category_id, listing_type ON public.providers
  FOR EACH ROW
  WHEN (
    NEW.listing_type = 'store'
    AND (NEW.category_id IS DISTINCT FROM OLD.category_id OR NEW.listing_type IS DISTINCT FROM OLD.listing_type)
  )
  EXECUTE FUNCTION public.clear_store_rules_checked_at();

-- 7b. Re-check at commit (current rows, not the row version that queued the event), like 165's listing-type flag.
CREATE OR REPLACE FUNCTION public.guard_providers_store_category_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_denied text[];
  v_unanswered text[];
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.providers
     WHERE provider_id = NEW.provider_id AND listing_type = 'store' AND review_status = 'approved'
  ) THEN
    SELECT u.denied, u.unanswered INTO v_denied, v_unanswered FROM public.store_halal_unmet_answers(NEW.provider_id) u;
    IF cardinality(v_denied) > 0 OR cardinality(v_unanswered) > 0 THEN
      -- Question order, not denied-then-unanswered.
      UPDATE public.providers
         SET review_status = 'needs_revision',
             review_feedback = public.store_halal_unmet_feedback(ARRAY(
               SELECT q FROM unnest(public.store_halal_questions(category_id)) WITH ORDINALITY AS t(q, n)
                WHERE q = ANY (v_denied || v_unanswered) ORDER BY n)),
             reviewed_at = now(),
             reviewed_by = NULL
       WHERE provider_id = NEW.provider_id;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_providers_store_category_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS providers_store_category_flag ON public.providers;

CREATE CONSTRAINT TRIGGER providers_store_category_flag
  AFTER UPDATE OF category_id, listing_type ON public.providers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (
    NEW.listing_type = 'store'
    AND OLD.review_status = 'approved' AND NEW.review_status = 'approved'
    AND (NEW.category_id IS DISTINCT FROM OLD.category_id OR NEW.listing_type IS DISTINCT FROM OLD.listing_type)
  )
  EXECUTE FUNCTION public.guard_providers_store_category_change();

-- 8. No API-role write on the marker. A separate function: the 166/167 guard functions stay untouched.
CREATE OR REPLACE FUNCTION public.guard_store_rules_checked_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.guard_store_rules_checked_at() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_store_rules_checked_at_insert ON public.store_providers;
DROP TRIGGER IF EXISTS guard_store_rules_checked_at_update ON public.store_providers;

CREATE TRIGGER guard_store_rules_checked_at_insert
  BEFORE INSERT ON public.store_providers
  FOR EACH ROW
  WHEN (CURRENT_USER = ANY (ARRAY['anon'::name, 'authenticated'::name]) AND NEW.store_rules_checked_at IS NOT NULL)
  EXECUTE FUNCTION public.guard_store_rules_checked_at();

CREATE TRIGGER guard_store_rules_checked_at_update
  BEFORE UPDATE ON public.store_providers
  FOR EACH ROW
  WHEN (
    CURRENT_USER = ANY (ARRAY['anon'::name, 'authenticated'::name])
    AND NEW.store_rules_checked_at IS DISTINCT FROM OLD.store_rules_checked_at
  )
  EXECUTE FUNCTION public.guard_store_rules_checked_at();


-- 9. Question categories. SECURITY INVOKER: it only reads OLD/NEW and raises.
CREATE OR REPLACE FUNCTION public.guard_store_question_categories()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.slug IN ('groceries', 'clothing-fashion', 'cosmetics-care') THEN
      RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.slug IS DISTINCT FROM OLD.slug
     AND (OLD.slug IN ('groceries', 'clothing-fashion', 'cosmetics-care')
          OR NEW.slug IN ('groceries', 'clothing-fashion', 'cosmetics-care')) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_store_question_categories() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS categories_store_question_slug_guard ON public.categories;

-- WHEN cannot read NEW in a trigger that also fires on DELETE, so the slug checks live in the function.
CREATE TRIGGER categories_store_question_slug_guard
  BEFORE UPDATE OR DELETE ON public.categories
  FOR EACH ROW
  WHEN (CURRENT_USER = ANY (ARRAY['anon'::name, 'authenticated'::name]))
  EXECUTE FUNCTION public.guard_store_question_categories();

COMMIT;
