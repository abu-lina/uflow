-- #1116: provider_badges writes. Owner decisions 2026-12-16.
-- Insert: no browser session. Provider creation inserts SELF_DECLARED badges through the service role.
--   Drops "Authenticated users can insert provider badges" (any signed-in user could badge any listing).
-- Update: admins only, role read from public.users.role. Replaces "Entity owners can update their badges",
--   which let owners set their own trust_level and trusted auth.users.raw_user_meta_data->>'role' (user-editable).
--   Moderators are not admins here (as in 167). The admin verify/unverify routes run as the admin and pass.
-- Delete: still no policy.
-- badge_verifications insert (the verify route's second write): same admin check, in the admin's own name. The old
--   policy read auth.users metadata, which authenticated cannot read, so verify failed after updating the badge.
-- TRUNCATE skips RLS: revoked from anon and authenticated on both tables (as 161 did for users). DELETE stays granted;
--   no DELETE policy means no rows.
-- Side effect, fixed in #1150: update_confirmation_count is SECURITY INVOKER, so a non-admin endorsement is stored but
--   no longer bumps provider_badges.confirmation_count (before 168 the owner's own endorsement did).
-- service_role, postgres and SECURITY DEFINER writers bypass RLS and are unchanged.
-- Safe to re-run. Run as one transaction (SET LOCAL needs one).
SET LOCAL lock_timeout = '5s';

DROP POLICY IF EXISTS "Authenticated users can insert provider badges" ON public.provider_badges;
DROP POLICY IF EXISTS "Entity owners can update their badges" ON public.provider_badges;
DROP POLICY IF EXISTS "Admins can update provider badges" ON public.provider_badges;
DROP POLICY IF EXISTS "Admins can insert badge verifications" ON public.badge_verifications;

-- Inline admin check like 139/160; "Users can view their own profile" lets a user read their own row.
CREATE POLICY "Admins can update provider badges"
  ON public.provider_badges
  FOR UPDATE
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.user_id = (SELECT auth.uid()) AND u.role = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.user_id = (SELECT auth.uid()) AND u.role = 'admin'));

CREATE POLICY "Admins can insert badge verifications"
  ON public.badge_verifications
  FOR INSERT
  TO authenticated
  WITH CHECK (
    verified_by_user_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.user_id = (SELECT auth.uid()) AND u.role = 'admin')
  );

REVOKE TRUNCATE ON public.provider_badges, public.badge_verifications FROM anon, authenticated;

-- Hand-applied on UAT and prod: stop if a write policy not named here exists (permissive policies are OR'd).
DO $$
DECLARE
  extra text;
BEGIN
  SELECT string_agg(format('%s.%s (%s)', tablename, policyname, cmd), ', ') INTO extra FROM pg_policies
   WHERE schemaname = 'public'
     AND ((tablename = 'provider_badges'
           AND policyname NOT IN ('Provider badges are viewable by everyone', 'Admins can update provider badges'))
       OR (tablename = 'badge_verifications'
           AND policyname NOT IN ('Badge verifications are viewable by everyone', 'Admins can insert badge verifications')));
  IF extra IS NOT NULL THEN
    RAISE EXCEPTION '#1116: unexpected policies: %; review and drop them first', extra;
  END IF;
  -- The REVOKE above does not remove a grant that reaches these roles another way (e.g. through PUBLIC).
  IF has_table_privilege('anon', 'public.provider_badges', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.provider_badges', 'TRUNCATE')
     OR has_table_privilege('anon', 'public.badge_verifications', 'TRUNCATE')
     OR has_table_privilege('authenticated', 'public.badge_verifications', 'TRUNCATE') THEN
    RAISE EXCEPTION '#1116: anon or authenticated can still TRUNCATE provider_badges or badge_verifications';
  END IF;
END $$;
