-- #1045: API callers (anon, authenticated) may not change protected providers columns, and may not insert a
-- provider_id equal to an auth user id (the certificate route matches files by owner/provider id), or a row that
-- is not a plain pending submission (backs up the 130 insert policy, which leaves reviewed_by/reviewed_at open).
-- Exempt: admins and moderators (public.users.role, never JWT metadata), service_role, postgres and
-- SECURITY DEFINER writers such as the halal guard (162): the trigger WHEN runs in the caller's context, so
-- current_user is the definer there. Unchanged re-sent values pass (IS DISTINCT FROM). Safe to re-run.
-- SECURITY DEFINER: authenticated and anon cannot read auth.users. Trigger function: no EXECUTE grant needed.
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
     OR (NEW.provider_owner_id IS NOT NULL AND NEW.provider_owner_id IS DISTINCT FROM auth.uid())
     OR EXISTS (SELECT 1 FROM auth.users WHERE id = NEW.provider_id) THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_providers_protected_columns() FROM PUBLIC, anon, authenticated;

-- Denylist: only current_user IN ('anon', 'authenticated') is guarded; every other role passes.
-- SECURITY DEFINER writers (e.g. guard_food_provider_halal) are exempt on purpose; a new definer function granted
-- to API roles that writes protected columns would bypass this guard, so it must check the caller itself.

CREATE OR REPLACE TRIGGER guard_providers_protected_columns_insert
  BEFORE INSERT ON public.providers
  FOR EACH ROW
  WHEN (current_user IN ('anon', 'authenticated'))
  EXECUTE FUNCTION public.guard_providers_protected_columns();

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
    )
  )
  EXECUTE FUNCTION public.guard_providers_protected_columns();
