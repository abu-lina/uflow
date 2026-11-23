-- #1035: users access guard and table privileges. Safe to re-run; replaces any earlier copy.

-- A column REVOKE does nothing while the table-level grant stands, so guard with a trigger.
-- SECURITY INVOKER on purpose: current_user is the API caller (anon/authenticated).
-- service_role, postgres and SECURITY DEFINER paths (signup) pass.
CREATE OR REPLACE FUNCTION public.guard_users_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' AND NEW.role::text <> 'user' THEN
      RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_users_role() FROM PUBLIC, anon, authenticated;

-- One statement, so there is no window without the guard when applied by hand.
CREATE OR REPLACE TRIGGER guard_users_role
  BEFORE INSERT OR UPDATE OF role ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_users_role();

-- Keep SELECT, INSERT, UPDATE (RLS-scoped); clients never delete or truncate users.
REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.users FROM anon, authenticated;
