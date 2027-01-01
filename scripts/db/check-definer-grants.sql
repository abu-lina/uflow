-- #1000: fail if anon or authenticated can EXECUTE a SECURITY DEFINER function in public
-- that is not on the allow-list below. Read-only; safe on local, UAT and prod.
--   psql -X "$DB_URL" -v ON_ERROR_STOP=1 -f scripts/db/check-definer-grants.sql
-- Also run by src/__tests__/migrations/157-issue1000-definer-grants.test.ts.
-- To expose a new SECURITY DEFINER function, add it here with the reason, in the same PR.

DO $$
DECLARE
  v_bad text;
BEGIN
  WITH allow(sig, roles) AS (VALUES
    -- public city list with approved-provider and waitlist counts (city selection, /api/cities)
    ('public.get_cities_with_counts()', ARRAY['anon', 'authenticated']),
    -- approved-provider count for one city (app stage hook, city page)
    ('public.get_provider_count_by_city(text)', ARRAY['anon', 'authenticated']),
    -- /p/[id] route guard (#547); answers per caller through provider_is_visible
    ('public.provider_route_visibility(uuid)', ARRAY['anon', 'authenticated']),
    -- updates only the waitlist row matching email and waitlist token
    ('public.update_waitlist_entry_with_token(text,text,text,boolean,boolean)', ARRAY['anon', 'authenticated']),
    -- needs the outreach token hash; owner decision page
    ('public.validate_outreach_token(text)', ARRAY['anon', 'authenticated']),
    -- listing address or ID to the current address (#1276); approved listings only, reads the private history
    ('public.resolve_listing_address(text)', ARRAY['anon', 'authenticated']),
    -- checks provider ownership against auth.uid()
    ('public.owner_update_provider_categories(uuid,uuid[])', ARRAY['authenticated']),
    -- the only create path for listing_reports (#1312); reporter is auth.uid(), limits enforced inside
    ('public.report_listing(text,uuid,text,text)', ARRAY['authenticated']),
    -- listing_reports with closed_by for admin/moderator (public.users.role) only; no rows for anyone else (#1312)
    ('public.staff_listing_reports()', ARRAY['authenticated'])
  )
  SELECT string_agg(format('%s to %s', p.oid::regprocedure, r.rolname), ', ' ORDER BY p.oid::regprocedure::text, r.rolname)
    INTO v_bad
    FROM pg_proc p
    CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(rolname)
   WHERE p.prosecdef
     AND p.pronamespace = 'public'::regnamespace
     AND has_function_privilege(r.rolname, p.oid, 'EXECUTE')
     AND NOT EXISTS (
       SELECT 1 FROM allow a WHERE to_regprocedure(a.sig) = p.oid AND r.rolname = ANY (a.roles)
     );

  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'SECURITY DEFINER functions executable outside the allow-list: %', v_bad;
  END IF;

  RAISE NOTICE 'definer grants: only allow-listed functions are executable by anon/authenticated';
END $$;
