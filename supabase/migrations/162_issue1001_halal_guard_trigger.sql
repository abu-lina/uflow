-- #1001: keep approved food providers above the halal bar on every write path.
-- Any INSERT/UPDATE of the three answers on food_providers that leaves one false or NULL flips an approved
-- provider to needs_revision in the same transaction and records the reason in review_feedback.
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
           CASE WHEN NEW.no_gambling IS NOT TRUE THEN 'Kein Glücksspiel' END)
   WHERE provider_id = NEW.provider_id
     AND review_status = 'approved';
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_food_provider_halal() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS food_providers_halal_guard ON public.food_providers;
CREATE TRIGGER food_providers_halal_guard
  AFTER INSERT OR UPDATE OF no_alcohol, no_pork, no_gambling ON public.food_providers
  FOR EACH ROW
  WHEN (NEW.no_alcohol IS NOT TRUE OR NEW.no_pork IS NOT TRUE OR NEW.no_gambling IS NOT TRUE)
  EXECUTE FUNCTION public.guard_food_provider_halal();
