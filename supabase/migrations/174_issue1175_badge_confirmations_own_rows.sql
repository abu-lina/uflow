-- #1175: "Badge confirmations are viewable by everyone" (SELECT USING (true)) let anyone with the public key list who
-- confirmed which badge. Replace it with: a signed-in user selects only their own rows; anon selects nothing.
-- Counts stay public on provider_badges.confirmation_count. INSERT and DELETE policies are unchanged; there is no
-- UPDATE policy. The count trigger (169) and the eligibility and recount triggers (171) are SECURITY DEFINER with a
-- BYPASSRLS owner and keep reading every row. No app path reads other users' rows (see PR #1175).
--
-- Rollback:
--   DROP POLICY IF EXISTS "Users can view their own confirmations" ON public.badge_confirmations;
--   CREATE POLICY "Badge confirmations are viewable by everyone" ON public.badge_confirmations FOR SELECT USING (true);
--
-- Safe to re-run. scripts/db/test-badge-confirmations-own-rows-1175.sql fails CI if SELECT is opened again.
-- No BEGIN/COMMIT, like 169 and 171: the db test re-runs this inside its own rolled-back transaction. The SQL
-- editor runs the whole script as one transaction, so the drop and create land together.
-- Policy DDL takes ACCESS EXCLUSIVE on the table; do not queue behind a long endorse transaction.
SET LOCAL lock_timeout = '5s';

-- Stop on an unexpected policy: permissive policies are OR'd, so an unknown SELECT policy would keep rows open.
DO $$
DECLARE
  extra text;
BEGIN
  SELECT string_agg(format('%s (%s)', policyname, cmd), ', ') INTO extra FROM pg_policies
   WHERE schemaname = 'public' AND tablename = 'badge_confirmations'
     AND policyname NOT IN ('Authenticated users can insert their own confirmations',
                            'Badge confirmations are viewable by everyone', 'Users can delete their own confirmations',
                            'Users can view their own confirmations');
  IF extra IS NOT NULL THEN
    RAISE EXCEPTION '#1175: unexpected badge_confirmations policies: %; review and drop them first', extra;
  END IF;
END $$;

DROP POLICY IF EXISTS "Badge confirmations are viewable by everyone" ON public.badge_confirmations;
DROP POLICY IF EXISTS "Users can view their own confirmations" ON public.badge_confirmations;
CREATE POLICY "Users can view their own confirmations" ON public.badge_confirmations
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

