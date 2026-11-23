-- #1015: token-gated functions callable without signing in.
-- Waitlist writes go through update_waitlist_entry_with_token or service-role routes.

DROP POLICY IF EXISTS "Users can update their own waitlist entry with token" ON public.waitlist;
REVOKE UPDATE, DELETE, TRUNCATE ON public.waitlist FROM anon, authenticated;

-- The body casts to the unqualified type token_action_scope, so public stays on the path.
ALTER FUNCTION public.validate_outreach_token(text) SET search_path = public, pg_temp;
