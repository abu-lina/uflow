-- #1072: guard the remaining owner-writable trust columns. Owner decisions 2026-12-15 (admin-only), foreman rulings.
-- providers: muslim_owned, recommender_email may be set at insert; any later change is admin only.
--   (halal_level was in the issue but no longer exists on providers: 083 moved it, 091 replaced it.)
-- food_providers: verification_method, last_verified_at, next_audit_due, halal_screened_at.
-- store_providers: verification_method.
-- ummah_providers: is_verified, verified_at, verified_by, donation_count, community_service_view_count.
--   Extension-table columns: a non-admin insert with a non-default value, or any non-admin change, is rejected.
--   No owner write policy exists on these tables today (#1069); this is defence in depth.
-- Only current_user anon/authenticated is guarded. Admins (public.users.role = 'admin'), service_role, postgres and
-- SECURITY DEFINER writers pass. Unlike 164/166, moderators do NOT pass (owner decision 2026-12-15).
-- Unchanged re-sent values pass (IS DISTINCT FROM).
-- Own function and triggers: 166's guard_providers_protected_columns_update is not touched, so 164/166 can be
-- re-run without reopening these columns. Safe to re-run. Run as one transaction (SET LOCAL needs one).
SET LOCAL lock_timeout = '5s';

-- One function for all four tables; the insert check depends on the table (providers has no insert trigger).
CREATE OR REPLACE FUNCTION public.guard_provider_trust_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.users
     WHERE user_id = auth.uid() AND role = 'admin'
  ) THEN
    RETURN NEW;
  END IF;
  -- UPDATE only reaches here when a trust column changed (trigger WHEN).
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  -- Insert: reject non-default values. One branch per table; plpgsql only plans the branch it runs.
  IF TG_TABLE_NAME = 'food_providers' THEN
    IF NEW.verification_method IS DISTINCT FROM 'online' OR NEW.last_verified_at IS NOT NULL
       OR NEW.next_audit_due IS NOT NULL OR NEW.halal_screened_at IS NOT NULL THEN
      RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_TABLE_NAME = 'store_providers' THEN
    IF NEW.verification_method IS DISTINCT FROM 'online' THEN
      RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
  ELSIF TG_TABLE_NAME = 'ummah_providers' THEN
    IF NEW.is_verified IS DISTINCT FROM false OR NEW.verified_at IS NOT NULL OR NEW.verified_by IS NOT NULL
       OR NEW.donation_count IS DISTINCT FROM 0 OR NEW.community_service_view_count IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
  ELSE
    RAISE EXCEPTION 'guard_provider_trust_columns: unexpected table %', TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_provider_trust_columns() FROM PUBLIC, anon, authenticated;

-- providers: owners may set both at insert; any later change by a non-admin is rejected.
CREATE OR REPLACE TRIGGER guard_providers_trust_update
  BEFORE UPDATE ON public.providers
  FOR EACH ROW
  WHEN (
    current_user IN ('anon', 'authenticated')
    AND (NEW.muslim_owned IS DISTINCT FROM OLD.muslim_owned
         OR NEW.recommender_email IS DISTINCT FROM OLD.recommender_email)
  )
  EXECUTE FUNCTION public.guard_provider_trust_columns();

CREATE OR REPLACE TRIGGER guard_food_providers_trust_insert
  BEFORE INSERT ON public.food_providers
  FOR EACH ROW
  WHEN (current_user IN ('anon', 'authenticated'))
  EXECUTE FUNCTION public.guard_provider_trust_columns();

CREATE OR REPLACE TRIGGER guard_food_providers_trust_update
  BEFORE UPDATE ON public.food_providers
  FOR EACH ROW
  WHEN (
    current_user IN ('anon', 'authenticated')
    AND (NEW.verification_method IS DISTINCT FROM OLD.verification_method
         OR NEW.last_verified_at IS DISTINCT FROM OLD.last_verified_at
         OR NEW.next_audit_due IS DISTINCT FROM OLD.next_audit_due
         OR NEW.halal_screened_at IS DISTINCT FROM OLD.halal_screened_at)
  )
  EXECUTE FUNCTION public.guard_provider_trust_columns();

CREATE OR REPLACE TRIGGER guard_store_providers_trust_insert
  BEFORE INSERT ON public.store_providers
  FOR EACH ROW
  WHEN (current_user IN ('anon', 'authenticated'))
  EXECUTE FUNCTION public.guard_provider_trust_columns();

CREATE OR REPLACE TRIGGER guard_store_providers_trust_update
  BEFORE UPDATE ON public.store_providers
  FOR EACH ROW
  WHEN (
    current_user IN ('anon', 'authenticated')
    AND NEW.verification_method IS DISTINCT FROM OLD.verification_method
  )
  EXECUTE FUNCTION public.guard_provider_trust_columns();

CREATE OR REPLACE TRIGGER guard_ummah_providers_trust_insert
  BEFORE INSERT ON public.ummah_providers
  FOR EACH ROW
  WHEN (current_user IN ('anon', 'authenticated'))
  EXECUTE FUNCTION public.guard_provider_trust_columns();

CREATE OR REPLACE TRIGGER guard_ummah_providers_trust_update
  BEFORE UPDATE ON public.ummah_providers
  FOR EACH ROW
  WHEN (
    current_user IN ('anon', 'authenticated')
    AND (NEW.is_verified IS DISTINCT FROM OLD.is_verified
         OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
         OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
         OR NEW.donation_count IS DISTINCT FROM OLD.donation_count
         OR NEW.community_service_view_count IS DISTINCT FROM OLD.community_service_view_count)
  )
  EXECUTE FUNCTION public.guard_provider_trust_columns();
