-- #1150 preflight. READ ONLY: run on UAT, then prod, before migration 169. Changes nothing.
-- Owner = providers.provider_owner_id or providers.user_created_id (same rule as the old owner policy in 083).
BEGIN READ ONLY;

-- 1. Current trigger function, its grants, and the write policies on badge_confirmations (drift check).
SELECT pg_get_functiondef('public.update_confirmation_count'::regproc) AS functiondef;
SELECT p.prosecdef AS security_definer, p.proconfig,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec
  FROM pg_proc p WHERE p.oid = 'public.update_confirmation_count'::regproc;
SELECT tgrelid::regclass AS tbl, pg_get_triggerdef(oid) AS triggerdef FROM pg_trigger
 WHERE tgrelid IN ('public.badge_confirmations'::regclass, 'public.provider_badges'::regclass) AND NOT tgisinternal;
SELECT tablename, policyname, cmd, roles, qual, with_check FROM pg_policies
 WHERE schemaname = 'public' AND tablename IN ('badge_confirmations', 'provider_badges') ORDER BY 1, 2;

-- 2. Endorsement rows, owner rows, and what the recount would do to each badge.
WITH counted AS (
  SELECT pb.id, pb.trust_level, pb.confirmation_count AS stored,
         count(bc.id) FILTER (WHERE bc.user_id IS DISTINCT FROM p.provider_owner_id
                                AND bc.user_id IS DISTINCT FROM p.user_created_id) AS recounted,
         count(bc.id) FILTER (WHERE bc.user_id = p.provider_owner_id OR bc.user_id = p.user_created_id) AS owner_rows
    FROM public.provider_badges pb
    JOIN public.providers p ON p.provider_id = pb.provider_id
    LEFT JOIN public.badge_confirmations bc ON bc.provider_badge_id = pb.id
   GROUP BY pb.id, pb.trust_level, pb.confirmation_count
)
SELECT (SELECT count(*) FROM public.badge_confirmations) AS endorsement_rows,
       coalesce(sum(owner_rows), 0) AS owner_rows,
       count(*) FILTER (WHERE stored <> recounted) AS badges_count_changes,
       count(*) FILTER (WHERE trust_level = 'SELF_DECLARED'
                          AND recounted >= coalesce((SELECT (config_value->>'confirmation_threshold')::int
                                                       FROM public.badge_system_config
                                                      WHERE config_key = 'confirmation_threshold'), 5)) AS would_promote,
       count(*) FILTER (WHERE trust_level = 'COMMUNITY_CONFIRMED'
                          AND recounted < coalesce((SELECT (config_value->>'confirmation_threshold')::int
                                                      FROM public.badge_system_config
                                                     WHERE config_key = 'confirmation_threshold'), 5)) AS would_demote
  FROM counted;

ROLLBACK;
