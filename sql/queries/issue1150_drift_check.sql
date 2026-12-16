-- #1150 drift check. READ ONLY, one row, one column: run on UAT, then prod, before migration 169.
-- The Supabase editor shows only the last result set, so everything is packed into a single jsonb value.
BEGIN READ ONLY;

SELECT jsonb_build_object(
  'functiondef', pg_get_functiondef('public.update_confirmation_count()'::regprocedure),
  'function', (SELECT jsonb_build_object(
                 'security_definer', p.prosecdef,
                 'proconfig', p.proconfig,
                 'owner', pg_get_userbyid(p.proowner),
                 'public_exec', has_function_privilege('public', p.oid, 'EXECUTE'),
                 'anon_exec', has_function_privilege('anon', p.oid, 'EXECUTE'),
                 'authenticated_exec', has_function_privilege('authenticated', p.oid, 'EXECUTE'),
                 'acl', p.proacl::text)
                 FROM pg_proc p WHERE p.oid = 'public.update_confirmation_count()'::regprocedure),
  'badge_confirmations_truncate', jsonb_build_object(
                 'anon', has_table_privilege('anon', 'public.badge_confirmations', 'TRUNCATE'),
                 'authenticated', has_table_privilege('authenticated', 'public.badge_confirmations', 'TRUNCATE')),
  'triggers', (SELECT jsonb_agg(jsonb_build_object('table', tgrelid::regclass::text, 'enabled', tgenabled,
                                                   'def', pg_get_triggerdef(oid)) ORDER BY tgrelid::regclass::text, tgname)
                 FROM pg_trigger
                WHERE tgrelid IN ('public.badge_confirmations'::regclass, 'public.provider_badges'::regclass)
                  AND NOT tgisinternal),
  'policies', (SELECT jsonb_agg(jsonb_build_object('table', tablename, 'policy', policyname, 'cmd', cmd,
                                                   'roles', roles, 'using', qual, 'with_check', with_check)
                                ORDER BY tablename, policyname)
                 FROM pg_policies
                WHERE schemaname = 'public' AND tablename IN ('badge_confirmations', 'provider_badges')),
  'provider_owner_columns', (SELECT jsonb_agg(jsonb_build_object('column', column_name, 'type', data_type)
                                              ORDER BY column_name)
                               FROM information_schema.columns
                              WHERE table_schema = 'public' AND table_name = 'providers'
                                AND column_name IN ('provider_owner_id', 'user_created_id'))
) AS drift_check;

ROLLBACK;
