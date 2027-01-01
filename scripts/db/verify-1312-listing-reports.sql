-- #1312 verification after applying migration 182. Read-only; safe on UAT and prod. One row per check, every
-- row must show ok = true. Shows names and settings only, never report rows.
SELECT 'pg_cron installed' AS check, EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') AS ok
UNION ALL
SELECT 'retention job: one, active, daily 03:17',
       (SELECT count(*) FROM cron.job WHERE jobname = 'listing-reports-retention' AND active
          AND schedule = '17 3 * * *') = 1
UNION ALL
SELECT 'table exists with RLS on',
       coalesce((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.listing_reports')), false)
UNION ALL
SELECT 'exactly two policies: own/staff SELECT, staff UPDATE',
       (SELECT array_agg(policyname || ':' || cmd ORDER BY policyname) FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'listing_reports')
       = ARRAY['listing_reports_select_own_or_staff:SELECT', 'listing_reports_staff_close:UPDATE']
UNION ALL
SELECT 'anon: no table privileges',
       NOT (has_table_privilege('anon', 'public.listing_reports', 'SELECT')
            OR has_table_privilege('anon', 'public.listing_reports', 'INSERT')
            OR has_table_privilege('anon', 'public.listing_reports', 'UPDATE')
            OR has_table_privilege('anon', 'public.listing_reports', 'DELETE')
            OR has_table_privilege('anon', 'public.listing_reports', 'TRUNCATE')
            OR has_table_privilege('anon', 'public.listing_reports', 'REFERENCES')
            OR has_table_privilege('anon', 'public.listing_reports', 'TRIGGER'))
UNION ALL
SELECT 'authenticated: SELECT columns except closed_by, UPDATE(status) only',
       NOT has_table_privilege('authenticated', 'public.listing_reports', 'SELECT')
       AND has_column_privilege('authenticated', 'public.listing_reports', 'status', 'SELECT')
       AND NOT has_column_privilege('authenticated', 'public.listing_reports', 'closed_by', 'SELECT')
       AND has_column_privilege('authenticated', 'public.listing_reports', 'status', 'UPDATE')
       AND NOT has_column_privilege('authenticated', 'public.listing_reports', 'reason', 'UPDATE')
       AND NOT (has_table_privilege('authenticated', 'public.listing_reports', 'UPDATE')
                OR has_table_privilege('authenticated', 'public.listing_reports', 'INSERT')
                OR has_table_privilege('authenticated', 'public.listing_reports', 'DELETE')
                OR has_table_privilege('authenticated', 'public.listing_reports', 'TRUNCATE')
                OR has_table_privilege('authenticated', 'public.listing_reports', 'REFERENCES')
                OR has_table_privilege('authenticated', 'public.listing_reports', 'TRIGGER'))
UNION ALL
SELECT 'report_listing: SECURITY DEFINER, search_path pinned',
       coalesce((SELECT prosecdef AND array_to_string(proconfig, ',') LIKE '%search_path=%' FROM pg_proc
                  WHERE oid = to_regprocedure('public.report_listing(text,uuid,text,text)')), false)
UNION ALL
SELECT 'report_listing: EXECUTE for authenticated, not anon',
       has_function_privilege('authenticated', 'public.report_listing(text,uuid,text,text)', 'EXECUTE')
       AND NOT has_function_privilege('anon', 'public.report_listing(text,uuid,text,text)', 'EXECUTE')
UNION ALL
SELECT 'staff_listing_reports: SECURITY DEFINER, search_path pinned, authenticated not anon',
       coalesce((SELECT prosecdef AND array_to_string(proconfig, ',') LIKE '%search_path=%' FROM pg_proc
                  WHERE oid = to_regprocedure('public.staff_listing_reports()')), false)
       AND has_function_privilege('authenticated', 'public.staff_listing_reports()', 'EXECUTE')
       AND NOT has_function_privilege('anon', 'public.staff_listing_reports()', 'EXECUTE')
UNION ALL
SELECT 'guard trigger enabled',
       EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = to_regclass('public.listing_reports')
                AND tgname = 'listing_reports_guard_update' AND tgenabled = 'O');
