-- #1035: guard on protected columns of public.users (role, email); applies to API roles. Safe to re-run.

-- SECURITY INVOKER on purpose: current_user is the API caller (anon/authenticated).
CREATE OR REPLACE FUNCTION public.guard_users_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' AND (
         NEW.role::text <> 'user'
         OR lower(NEW.email) IS DISTINCT FROM lower(auth.jwt() ->> 'email')
       ) THEN
      RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    ELSIF TG_OP = 'UPDATE' AND (
         NEW.role IS DISTINCT FROM OLD.role
         OR NEW.email IS DISTINCT FROM OLD.email
       ) THEN
      RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_users_role() FROM PUBLIC, anon, authenticated;

-- One statement, so the guard is never absent while this runs.
CREATE OR REPLACE TRIGGER guard_users_role
  BEFORE INSERT OR UPDATE OF role, email ON public.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_users_role();

-- Least privilege for API roles: authenticated keeps SELECT, INSERT, UPDATE (RLS-scoped); anon keeps SELECT.
REVOKE DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.users FROM anon, authenticated;
REVOKE INSERT, UPDATE ON public.users FROM anon;
