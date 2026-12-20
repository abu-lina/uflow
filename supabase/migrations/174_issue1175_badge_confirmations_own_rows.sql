-- RUN AS ONE TRANSACTION: paste `BEGIN;` + this file + `COMMIT;` (SET LOCAL needs it, and the drop and create must land
-- together). The file does not wrap itself: scripts/db/test-badge-confirmations-own-rows-1175.sql includes it inside
-- its own rolled-back transaction.
-- #1175: "Badge confirmations are viewable by everyone" (SELECT USING (true)) let anyone with the public key list who
-- confirmed which badge. Replace it with: a signed-in user selects only their own rows; anon selects nothing.
-- Counts stay public on provider_badges.confirmation_count. INSERT and DELETE policies are unchanged; there is no
-- UPDATE policy. The count trigger (169) and the eligibility and recount triggers (171) are SECURITY DEFINER with a
-- BYPASSRLS owner and keep reading every row. No app path reads other users' rows (reader list in the #1175 PR).
--
-- Rollback:
--   DROP POLICY IF EXISTS "Users can view their own confirmations" ON public.badge_confirmations;
--   CREATE POLICY "Badge confirmations are viewable by everyone" ON public.badge_confirmations FOR SELECT USING (true);
--
-- Safe to re-run. scripts/db/test-badge-confirmations-own-rows-1175.sql fails CI if SELECT is opened again.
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
  -- With RLS off, policies do nothing and the baseline GRANT ALL leaves every row open.
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.badge_confirmations'::regclass) THEN
    RAISE EXCEPTION '#1175: row level security is off on public.badge_confirmations; stop and report';
  END IF;
END $$;

DROP POLICY IF EXISTS "Badge confirmations are viewable by everyone" ON public.badge_confirmations;
DROP POLICY IF EXISTS "Users can view their own confirmations" ON public.badge_confirmations;
CREATE POLICY "Users can view their own confirmations" ON public.badge_confirmations
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));

-- Final state: exactly three own-row policies. A hand-patched DELETE USING (true) would expose other users' rows
-- through DELETE ... RETURNING. Structural checks, not exact deparsed text, so a deparse difference cannot abort.
DO $$
DECLARE
  p record;
  v_expr text;
BEGIN
  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'badge_confirmations') <> 3
     OR (SELECT array_agg(cmd ORDER BY cmd) FROM pg_policies
          WHERE schemaname = 'public' AND tablename = 'badge_confirmations') <> ARRAY['DELETE', 'INSERT', 'SELECT'] THEN
    RAISE EXCEPTION '#1175: expected exactly the INSERT, DELETE and own-row SELECT policies on badge_confirmations';
  END IF;
  FOR p IN SELECT policyname, cmd, roles, qual, with_check FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'badge_confirmations' LOOP
    v_expr := CASE p.cmd WHEN 'INSERT' THEN p.with_check ELSE p.qual END;
    IF v_expr IS NULL OR btrim(v_expr) IN ('true', '(true)') OR v_expr NOT LIKE '%user_id%'
       OR v_expr NOT LIKE '%auth.uid()%' OR (p.cmd = 'SELECT' AND p.roles <> '{authenticated}') THEN
      RAISE EXCEPTION '#1175: policy "%" (%) is not limited to the caller''s own rows: roles %, %',
        p.policyname, p.cmd, p.roles, coalesce(v_expr, 'no expression');
    END IF;
  END LOOP;
END $$;
