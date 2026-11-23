-- #1001: keep approved food providers above the halal bar when a halal answer is written.
-- Scope: writes to the three answers on food_providers, for providers with listing_type = 'food' only
-- (RPCs, import, scripts, direct SQL). Stale food_providers rows on stores are ignored: store answers live in
-- store_providers and stores are out of scope (#998); prod has approved stores with all-false stale rows.
-- NOT covered (follow-up issue): store_providers (#998), direct providers.review_status = 'approved' writes,
-- and listing_type changing to food without an extension row.
-- Fires only when an answer actually changes to a value other than true, so unrelated saves
-- (admin_update_provider re-sets all three columns on every save) never flip a provider.
-- Effect: an approved provider becomes needs_revision in the same transaction, with the reason in review_feedback.
-- reviewed_at = now() and reviewed_by = NULL: this is a system decision, and the old approver must not look like
-- the author of it. Callers that know the acting admin (edit-provider route) stamp reviewed_by afterwards.
-- JoinHalal re-import (migration 132) can write NULL over a true answer; that now flips the row. Accepted.
-- SECURITY DEFINER: the writer (owner edit, RPC, import) may not be allowed to update providers.review_status.
-- Trigger function: no EXECUTE grant needed, and none for API roles.
CREATE OR REPLACE FUNCTION public.guard_food_provider_halal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.providers
     SET review_status = 'needs_revision',
         review_feedback = 'Halal-Attestierung unvollständig: ' || concat_ws(', ',
           CASE WHEN NEW.no_alcohol IS NOT TRUE THEN 'Kein Alkohol' END,
           CASE WHEN NEW.no_pork IS NOT TRUE THEN 'Kein verbotenes Fleisch' END,
           CASE WHEN NEW.no_gambling IS NOT TRUE THEN 'Kein Glücksspiel' END),
         reviewed_at = now(),
         reviewed_by = NULL
   WHERE provider_id = NEW.provider_id
     AND listing_type = 'food'
     AND review_status = 'approved';
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_food_provider_halal() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS food_providers_halal_guard ON public.food_providers;
DROP TRIGGER IF EXISTS food_providers_halal_guard_insert ON public.food_providers;
DROP TRIGGER IF EXISTS food_providers_halal_guard_update ON public.food_providers;

-- OLD does not exist on INSERT, so INSERT gets its own trigger.
CREATE TRIGGER food_providers_halal_guard_insert
  AFTER INSERT ON public.food_providers
  FOR EACH ROW
  WHEN (NEW.no_alcohol IS NOT TRUE OR NEW.no_pork IS NOT TRUE OR NEW.no_gambling IS NOT TRUE)
  EXECUTE FUNCTION public.guard_food_provider_halal();

CREATE TRIGGER food_providers_halal_guard_update
  AFTER UPDATE OF no_alcohol, no_pork, no_gambling ON public.food_providers
  FOR EACH ROW
  WHEN (
    (NEW.no_alcohol IS NOT TRUE AND NEW.no_alcohol IS DISTINCT FROM OLD.no_alcohol)
    OR (NEW.no_pork IS NOT TRUE AND NEW.no_pork IS DISTINCT FROM OLD.no_pork)
    OR (NEW.no_gambling IS NOT TRUE AND NEW.no_gambling IS DISTINCT FROM OLD.no_gambling)
  )
  EXECUTE FUNCTION public.guard_food_provider_halal();
