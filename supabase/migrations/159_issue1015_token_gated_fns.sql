-- #1015: hardening

DROP POLICY IF EXISTS "Users can update their own waitlist entry with token" ON public.waitlist;
REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON public.waitlist FROM anon, authenticated;

-- Skip, don't abort, where a function is missing or has another signature (see #1018).
DO $$
BEGIN
  IF to_regprocedure('public.validate_outreach_token(text)') IS NOT NULL THEN
    ALTER FUNCTION public.validate_outreach_token(text) SET search_path = public, pg_temp;
  END IF;
  IF to_regprocedure('public.update_waitlist_entry_with_token(text,text,text,boolean,boolean)') IS NOT NULL THEN
    ALTER FUNCTION public.update_waitlist_entry_with_token(text, text, text, boolean, boolean) SET search_path = public, pg_temp;
  END IF;
END $$;
