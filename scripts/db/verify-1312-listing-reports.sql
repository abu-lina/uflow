-- #1312 verification after applying migration 182. Read-only; safe on UAT and prod. One row per check; every row
-- must show ok = t. Checks the same things as the migration's self-check, plus pg_cron exposure. Shows names and
-- settings only, never report rows.
WITH fns(fn, definer) AS (VALUES
  ('public.report_listing(text,uuid,text,text)', true),
  ('public.staff_listing_reports()', true),
  ('public.listing_reports_guard_update()', false),
  ('public.listing_reports_guard_insert()', false)
)
SELECT 'pg_cron installed' AS check, EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') AS ok
UNION ALL
SELECT 'retention job: exactly one, active, 17 3 * * *, exact command',
       (SELECT count(*) FROM cron.job WHERE jobname = 'listing-reports-retention' AND active
          AND schedule = '17 3 * * *'
          AND command = $job$DELETE FROM public.listing_reports WHERE status <> 'open' AND closed_at < now() - interval '6 months'$job$)
       = 1
       AND (SELECT count(*) FROM cron.job WHERE jobname = 'listing-reports-retention') = 1
UNION ALL
-- Supabase's defaults grant PUBLIC SELECT on cron.job and SELECT, DELETE on cron.job_run_details (owned by
-- supabase_admin, so migrations cannot revoke them). They are unreachable without USAGE on schema cron.
SELECT 'anon, authenticated: no USAGE on schema cron',
       NOT has_schema_privilege('anon', 'cron', 'USAGE') AND NOT has_schema_privilege('authenticated', 'cron', 'USAGE')
UNION ALL
SELECT 'anon, authenticated: cannot reach cron.job or cron.job_run_details',
       NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) r,
                                 unnest(ARRAY['cron.job', 'cron.job_run_details']) t,
                                 unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
                    WHERE has_schema_privilege(r, 'cron', 'USAGE') AND has_table_privilege(r, t, p))
UNION ALL
SELECT 'table exists with RLS on',
       coalesce((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.listing_reports')), false)
UNION ALL
SELECT 'exactly two policies, both TO authenticated: own/staff SELECT, staff UPDATE',
       (SELECT array_agg(format('%s:%s:%s', policyname, cmd, roles) ORDER BY policyname) FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'listing_reports')
       = ARRAY['listing_reports_select_own_or_staff:SELECT:{authenticated}',
               'listing_reports_staff_close:UPDATE:{authenticated}']
UNION ALL
SELECT 'anon, authenticated: no table-level privileges',
       NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) r,
                                 unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES',
                                              'TRIGGER']) p
                    WHERE has_table_privilege(r, 'public.listing_reports', p))
UNION ALL
SELECT 'authenticated readable columns: all but closed_by',
       (SELECT array_agg(attname::text ORDER BY attnum) FROM pg_attribute
         WHERE attrelid = to_regclass('public.listing_reports') AND attnum > 0 AND NOT attisdropped
           AND has_column_privilege('authenticated', 'public.listing_reports', attname, 'SELECT'))
       = ARRAY['id', 'provider_id', 'reporter_user_id', 'reason', 'note', 'status', 'closed_at', 'created_at']
UNION ALL
SELECT 'column privileges: exactly authenticated SELECT (all but closed_by) + UPDATE (status)',
       NOT EXISTS (SELECT 1 FROM unnest(ARRAY['anon', 'authenticated']) r,
                                 unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) p,
                                 pg_attribute a
                    WHERE a.attrelid = to_regclass('public.listing_reports') AND a.attnum > 0 AND NOT a.attisdropped
                      AND has_column_privilege(r, 'public.listing_reports', a.attname, p)
                          <> (r = 'authenticated' AND ((p = 'SELECT' AND a.attname <> 'closed_by')
                                                       OR (p = 'UPDATE' AND a.attname = 'status'))))
UNION ALL
SELECT format('%s: %s, search_path pinned', f.fn, CASE WHEN f.definer THEN 'SECURITY DEFINER' ELSE 'invoker' END),
       coalesce((SELECT prosecdef = f.definer AND array_to_string(proconfig, ',') LIKE '%search_path=%'
                   FROM pg_proc WHERE oid = to_regprocedure(f.fn)), false)
  FROM fns f
UNION ALL
SELECT format('%s: EXECUTE for authenticated only (not PUBLIC, not anon)', f.fn),
       coalesce((SELECT NOT has_function_privilege('anon', p.oid, 'EXECUTE')
                        AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
                        AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                                         WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE')
                   FROM pg_proc p WHERE p.oid = to_regprocedure(f.fn)), false)
  FROM fns f WHERE f.definer
UNION ALL
SELECT format('trigger %s enabled', t),
       EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.listing_reports')
                AND tgname = t AND tgenabled = 'O')
  FROM unnest(ARRAY['listing_reports_guard_update', 'listing_reports_guard_insert']) t
UNION ALL
-- #1389 (migration 183): eligibility guard on every insert and in report_listing.
SELECT format('#1389 %s: SECURITY DEFINER, empty search_path, no EXECUTE for PUBLIC, anon, authenticated', f),
       coalesce((SELECT p.prosecdef AND p.proconfig @> ARRAY['search_path=""']
                        AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
                        AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
                        AND NOT has_function_privilege('public', p.oid, 'EXECUTE')
                   FROM pg_proc p WHERE p.oid = to_regprocedure(f)), false)
  FROM unnest(ARRAY['public.listing_report_reporter_check(uuid)', 'public.listing_reports_guard_reporter()']) f
UNION ALL
SELECT '#1389 trigger listing_reports_guard_reporter enabled',
       EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.listing_reports')
                AND tgname = 'listing_reports_guard_reporter' AND tgenabled = 'O')
UNION ALL
SELECT '#1389 report_listing checks the reporter before its first ''ok'' answer',
       coalesce((SELECT strpos(prosrc, E'\n  PERFORM public.listing_report_reporter_check(v_uid);')
                          BETWEEN 1 AND strpos(prosrc, 'RETURN ''ok''') FROM pg_proc
                  WHERE oid = to_regprocedure('public.report_listing(text,uuid,text,text)')), false);
