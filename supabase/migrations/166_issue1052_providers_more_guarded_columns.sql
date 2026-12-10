-- #1052: extend the 164 guard to more admin/system-only columns. Owner decision 2026-12-10.
-- providers: review_feedback, listing_type, import_source, import_source_id, import_source_url, last_enriched_at,
-- enrichment_eligible. food_providers/store_providers: has_certificate, certificate_url. created_at stays writable.
-- Same rules as 164: only current_user anon/authenticated is guarded; admins and moderators (public.users.role),
-- service_role, postgres and SECURITY DEFINER writers pass. Unchanged re-sent values pass (IS DISTINCT FROM).
-- Insert: listing_type is NOT NULL with no default, so the submitter must set it; it is not an insert check.
-- Safe to re-run.
-- CREATE TRIGGER takes SHARE ROW EXCLUSIVE on providers, food_providers and store_providers: fail fast, don't queue.
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.guard_providers_protected_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.users
     WHERE user_id = auth.uid() AND role IN ('admin', 'moderator')
  ) THEN
    RETURN NEW;
  END IF;
  -- UPDATE only reaches here when a protected column changed (trigger WHEN).
  IF TG_OP = 'UPDATE'
     OR NEW.review_status IS DISTINCT FROM 'pending'
     OR NEW.reviewed_by IS NOT NULL
     OR NEW.reviewed_at IS NOT NULL
     OR NEW.review_feedback IS NOT NULL
     OR NEW.import_source IS NOT NULL
     OR NEW.import_source_id IS NOT NULL
     OR NEW.import_source_url IS NOT NULL
     OR NEW.last_enriched_at IS NOT NULL
     OR NEW.enrichment_eligible IS DISTINCT FROM true
     OR (NEW.provider_owner_id IS NOT NULL AND NEW.provider_owner_id IS DISTINCT FROM auth.uid())
     OR EXISTS (SELECT 1 FROM auth.users WHERE id = NEW.provider_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_providers_protected_columns() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER guard_providers_protected_columns_update
  BEFORE UPDATE ON public.providers
  FOR EACH ROW
  WHEN (
    current_user IN ('anon', 'authenticated')
    AND (
      NEW.provider_id IS DISTINCT FROM OLD.provider_id
      OR NEW.user_created_id IS DISTINCT FROM OLD.user_created_id
      OR NEW.provider_owner_id IS DISTINCT FROM OLD.provider_owner_id
      OR NEW.review_status IS DISTINCT FROM OLD.review_status
      OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
      OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
      OR NEW.review_feedback IS DISTINCT FROM OLD.review_feedback
      OR NEW.listing_type IS DISTINCT FROM OLD.listing_type
      OR NEW.import_source IS DISTINCT FROM OLD.import_source
      OR NEW.import_source_id IS DISTINCT FROM OLD.import_source_id
      OR NEW.import_source_url IS DISTINCT FROM OLD.import_source_url
      OR NEW.last_enriched_at IS DISTINCT FROM OLD.last_enriched_at
      OR NEW.enrichment_eligible IS DISTINCT FROM OLD.enrichment_eligible
    )
  )
  EXECUTE FUNCTION public.guard_providers_protected_columns();

-- Extension tables: certificate columns. Same exemptions; a submitter's certificate is written by the
-- service-role create route. Validation of certificate_url stays in #1044.
-- No owner INSERT/UPDATE policy exists on food_providers/store_providers in the repo today (follow-up #1069).
CREATE OR REPLACE FUNCTION public.guard_provider_certificate_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.users
     WHERE user_id = auth.uid() AND role IN ('admin', 'moderator')
  ) THEN
    RETURN NEW;
  END IF;
  -- UPDATE only reaches here when a certificate column changed (trigger WHEN).
  IF TG_OP = 'UPDATE' OR NEW.has_certificate IS TRUE OR NEW.certificate_url IS NOT NULL THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_provider_certificate_columns() FROM PUBLIC, anon, authenticated;

-- Insert checks the row as sent: an owner upsert re-sending an unchanged stored certificate is rejected here.
CREATE OR REPLACE TRIGGER guard_food_providers_certificate_insert
  BEFORE INSERT ON public.food_providers
  FOR EACH ROW
  WHEN (current_user IN ('anon', 'authenticated'))
  EXECUTE FUNCTION public.guard_provider_certificate_columns();

CREATE OR REPLACE TRIGGER guard_food_providers_certificate_update
  BEFORE UPDATE ON public.food_providers
  FOR EACH ROW
  WHEN (
    current_user IN ('anon', 'authenticated')
    AND (NEW.has_certificate IS DISTINCT FROM OLD.has_certificate
         OR NEW.certificate_url IS DISTINCT FROM OLD.certificate_url)
  )
  EXECUTE FUNCTION public.guard_provider_certificate_columns();

CREATE OR REPLACE TRIGGER guard_store_providers_certificate_insert
  BEFORE INSERT ON public.store_providers
  FOR EACH ROW
  WHEN (current_user IN ('anon', 'authenticated'))
  EXECUTE FUNCTION public.guard_provider_certificate_columns();

CREATE OR REPLACE TRIGGER guard_store_providers_certificate_update
  BEFORE UPDATE ON public.store_providers
  FOR EACH ROW
  WHEN (
    current_user IN ('anon', 'authenticated')
    AND (NEW.has_certificate IS DISTINCT FROM OLD.has_certificate
         OR NEW.certificate_url IS DISTINCT FROM OLD.certificate_url)
  )
  EXECUTE FUNCTION public.guard_provider_certificate_columns();
