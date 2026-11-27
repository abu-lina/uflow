-- #1041: close the gaps migration 162 left open (stores stay out of scope, #998).
--   1. providers.review_status becoming 'approved' on a food provider below the bar is REJECTED with a
--      HALAL_GATE: error (same text as admin_review_provider, 155). Every caller: admin, moderator, service_role,
--      postgres. It is an integrity rule, not an access rule.
--   2. providers.listing_type becoming 'food' on an APPROVED provider with no food_providers row, or below the
--      bar, is FLAGGED: review_status = 'needs_revision', same feedback/reviewed_* handling as 162.
-- INSERT on providers is not guarded: the food_providers row does not exist yet, and 162's insert trigger on
-- food_providers covers it (the JoinHalal import inserts the provider first).
-- The bar: no_alcohol, no_pork and no_gambling all exactly TRUE; a missing row means all three unanswered.
-- halal_unmet_answers is not SECURITY DEFINER: both callers are definers. It is used only here; 162 and admin_review_provider keep their own copies (follow-up).
-- The reject check is a DEFERRED constraint trigger: admin_update_provider writes providers before food_providers,
-- so the answers of the same call are only visible at commit. It re-reads the current rows then. An error at
-- commit rolls back the whole transaction, including the status write.
-- ACCEPTED GAPS (decision 5, follow-ups): INSERT on providers is not guarded, so admin, moderator or
-- service_role can insert an approved food provider with no food_providers row; 162's insert trigger handles it
-- only once the row arrives below the bar. Deleting or re-keying the food_providers row of an approved food
-- provider after approval is not caught either (pre-existing).
-- DEADLOCK WINDOW (accepted, fails closed): the commit-time check takes FOR SHARE on the food_providers row.
-- admin_update_provider writes providers then food_providers; admin_review_provider, trigger 162 and owner writes
-- go food_providers then providers. An approve-only save can therefore deadlock (SQLSTATE 40P01) against a
-- writer of the food row. One side is aborted and no bad approval commits; the app maps 40P01/40001 to a
-- retryable 409.
-- Both checks run at commit. Trigger functions run SECURITY DEFINER (owner writes may not read food_providers); no EXECUTE for API roles.

CREATE OR REPLACE FUNCTION public.halal_unmet_answers(p_provider_id uuid, OUT denied text[], OUT unanswered text[])
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row public.food_providers;
BEGIN
  denied := ARRAY[]::text[];
  unanswered := ARRAY[]::text[];
  -- FOR SHARE: a concurrent writer setting an answer false must wait for this commit-time check (and its
  -- 162 trigger then runs after it), or an approval could commit beside a false answer. FOR SHARE is not
  -- allowed in a STABLE function, so this one is VOLATILE.
  SELECT * INTO v_row FROM public.food_providers WHERE provider_id = p_provider_id FOR SHARE;
  IF NOT FOUND THEN
    unanswered := ARRAY['no_alcohol', 'no_pork', 'no_gambling'];
    RETURN;
  END IF;
  IF v_row.no_alcohol IS NULL THEN unanswered := array_append(unanswered, 'no_alcohol');
  ELSIF v_row.no_alcohol = false THEN denied := array_append(denied, 'no_alcohol'); END IF;
  IF v_row.no_pork IS NULL THEN unanswered := array_append(unanswered, 'no_pork');
  ELSIF v_row.no_pork = false THEN denied := array_append(denied, 'no_pork'); END IF;
  IF v_row.no_gambling IS NULL THEN unanswered := array_append(unanswered, 'no_gambling');
  ELSIF v_row.no_gambling = false THEN denied := array_append(denied, 'no_gambling'); END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.halal_unmet_answers(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_providers_halal_approve()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_denied text[];
  v_unanswered text[];
BEGIN
  -- Current state at commit, not the row version that queued the event.
  IF EXISTS (
    SELECT 1 FROM public.providers
     WHERE provider_id = NEW.provider_id AND listing_type = 'food' AND review_status = 'approved'
  ) THEN
    SELECT u.denied, u.unanswered INTO v_denied, v_unanswered FROM public.halal_unmet_answers(NEW.provider_id) u;
    IF cardinality(v_denied) > 0 OR cardinality(v_unanswered) > 0 THEN
      RAISE EXCEPTION 'HALAL_GATE: denied=[%], unanswered=[%]',
        array_to_string(v_denied, ','), array_to_string(v_unanswered, ',');
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_providers_halal_approve() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.guard_providers_halal_listing_type()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_denied text[];
  v_unanswered text[];
  v_unmet text[];
BEGIN
  -- Current state at commit: a payload that also brings the answers to the bar must not be flagged.
  IF EXISTS (
    SELECT 1 FROM public.providers
     WHERE provider_id = NEW.provider_id AND listing_type = 'food' AND review_status = 'approved'
  ) THEN
    SELECT u.denied, u.unanswered INTO v_denied, v_unanswered FROM public.halal_unmet_answers(NEW.provider_id) u;
    v_unmet := v_denied || v_unanswered;
    IF cardinality(v_unmet) > 0 THEN
      UPDATE public.providers
         SET review_status = 'needs_revision',
             review_feedback = 'Halal-Attestierung unvollständig: ' || concat_ws(', ',
               CASE WHEN 'no_alcohol' = ANY (v_unmet) THEN 'Kein Alkohol' END,
               CASE WHEN 'no_pork' = ANY (v_unmet) THEN 'Kein verbotenes Fleisch' END,
               CASE WHEN 'no_gambling' = ANY (v_unmet) THEN 'Kein Glücksspiel' END),
             reviewed_at = now(),
             reviewed_by = NULL
       WHERE provider_id = NEW.provider_id;
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_providers_halal_listing_type() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS providers_halal_approve_gate ON public.providers;
DROP TRIGGER IF EXISTS providers_halal_listing_type_flag ON public.providers;

CREATE CONSTRAINT TRIGGER providers_halal_approve_gate
  AFTER UPDATE OF review_status, listing_type ON public.providers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (
    NEW.review_status = 'approved' AND NEW.listing_type = 'food'
    AND OLD.review_status IS DISTINCT FROM 'approved'  -- type-only changes on approved rows belong to the flag below
  )
  EXECUTE FUNCTION public.guard_providers_halal_approve();

-- Deferred like the reject trigger. Known limit: the row an RPC returns inside the same call still shows
-- 'approved' (the flag runs at commit). updated_at does not move after the return: the updated_at trigger uses
-- NOW(), the transaction start, which is also the value the RPC returned.
CREATE CONSTRAINT TRIGGER providers_halal_listing_type_flag
  AFTER UPDATE OF listing_type ON public.providers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (
    NEW.listing_type = 'food' AND OLD.listing_type IS DISTINCT FROM 'food'
    AND OLD.review_status = 'approved' AND NEW.review_status = 'approved'
  )
  EXECUTE FUNCTION public.guard_providers_halal_listing_type();
