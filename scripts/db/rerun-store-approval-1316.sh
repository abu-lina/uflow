#!/usr/bin/env bash
# #1316: migration 180 on prod-like data, run twice, and with a missing category slug. LOCAL DB ONLY, rolls back.
# Called by run-all.sh (needs the file applied inside a transaction, so it cannot be a test-*.sql file).
#   1. Simulates the pre-180 state (drops the 180 triggers and columns), seeds legacy approved stores (old answers
#      false, no row, each extra-question category), applies 180: every store stays approved, old answers unchanged,
#      the new columns and store_rules_checked_at are NULL.
#   2. Applies 180 again: catalog fingerprint and data unchanged, no error.
#   3. With the cosmetics-care slug renamed, 180 raises and names the slug.
set -euo pipefail
DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
if ! [[ "$DB_URL" =~ ^postgres(ql)?://[^@/?#]*@(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?/[A-Za-z0-9_]+$ ]]; then
  echo "FAIL: DB_URL must be a local database" >&2
  exit 1
fi
unset PGHOST PGHOSTADDR PGSERVICE PGSERVICEFILE PGPASSFILE PGOPTIONS
cd "$(dirname "$0")"
MIG=../../supabase/migrations/180_issue1316_store_approval_rule.sql
[[ -f "$MIG" ]] || { echo "FAIL: $MIG not found" >&2; exit 1; }
# The file wraps itself in BEGIN/COMMIT; strip those two lines so it runs inside this test's transaction.
body=$(grep -vxE 'BEGIN;|COMMIT;' "$MIG")

fingerprint="SELECT md5(concat_ws('|',
  (SELECT string_agg(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, ''), '' ORDER BY p.proname)
     FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname IN ('admin_review_provider',
       'admin_update_provider', 'store_halal_questions', 'store_halal_unmet_answers', 'guard_providers_store_approve',
       'guard_store_provider_answers', 'clear_store_rules_checked_at', 'guard_store_rules_checked_at',
       'store_halal_unmet_feedback', 'guard_providers_store_category_change',
       'guard_store_question_categories')),
  (SELECT string_agg(pg_get_triggerdef(t.oid), '' ORDER BY t.tgname) FROM pg_trigger t
     WHERE t.tgrelid IN ('public.providers'::regclass, 'public.store_providers'::regclass, 'public.categories'::regclass) AND NOT t.tgisinternal),
  (SELECT string_agg(column_name || data_type || is_nullable || coalesce(column_default, ''), '' ORDER BY column_name)
     FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'store_providers'),
  (SELECT string_agg(to_jsonb(sp)::text, '' ORDER BY provider_id) FROM public.store_providers sp),
  (SELECT string_agg(concat_ws(',', provider_id, review_status, review_feedback, category_id, updated_at), '' ORDER BY provider_id)
     FROM public.providers)))"

out=$(psql -X -q -At "$DB_URL" -v ON_ERROR_STOP=1 2>&1 <<SQL
BEGIN;
DO \$\$ BEGIN
  IF (SELECT count(*) FROM public.providers) > 150 THEN RAISE EXCEPTION 'refusing to run: this does not look like a local DB'; END IF;
END \$\$;
-- Pre-180 state.
DROP TRIGGER IF EXISTS providers_store_approve_gate ON public.providers;
DROP TRIGGER IF EXISTS providers_store_approve_gate_insert ON public.providers;
DROP TRIGGER IF EXISTS providers_store_rules_recheck ON public.providers;
DROP TRIGGER IF EXISTS providers_store_category_flag ON public.providers;
DROP TRIGGER IF EXISTS categories_store_question_slug_guard ON public.categories;
DROP TRIGGER IF EXISTS store_providers_answers_guard_insert ON public.store_providers;
DROP TRIGGER IF EXISTS store_providers_answers_guard_update ON public.store_providers;
DROP TRIGGER IF EXISTS guard_store_rules_checked_at_insert ON public.store_providers;
DROP TRIGGER IF EXISTS guard_store_rules_checked_at_update ON public.store_providers;
ALTER TABLE public.store_providers DROP COLUMN IF EXISTS no_riba, DROP COLUMN IF EXISTS no_gambling_products,
  DROP COLUMN IF EXISTS no_adult_products, DROP COLUMN IF EXISTS no_alcohol_tobacco, DROP COLUMN IF EXISTS halal_meat_only,
  DROP COLUMN IF EXISTS no_pork_products, DROP COLUMN IF EXISTS no_pork_alcohol_ingredients,
  DROP COLUMN IF EXISTS modest_clothing, DROP COLUMN IF EXISTS store_rules_checked_at;
-- Legacy approved stores, like prod: stale false answers, a missing row, each extra-question category.
INSERT INTO public.providers (provider_id, provider_name, listing_type, review_status, category_id) VALUES
  ('10000000-0000-0000-0000-00000000a316', 'Legacy 1316 grocery', 'store', 'approved', (SELECT category_id FROM public.categories WHERE slug = 'groceries')),
  ('10000000-0000-0000-0000-00000000b316', 'Legacy 1316 clothing', 'store', 'approved', (SELECT category_id FROM public.categories WHERE slug = 'clothing-fashion')),
  ('10000000-0000-0000-0000-00000000c316', 'Legacy 1316 cosmetics', 'store', 'approved', (SELECT category_id FROM public.categories WHERE slug = 'cosmetics-care')),
  ('10000000-0000-0000-0000-00000000d316', 'Legacy 1316 no row', 'store', 'approved', NULL);
INSERT INTO public.store_providers (provider_id, no_alcohol, no_pork, no_gambling) VALUES
  ('10000000-0000-0000-0000-00000000a316', false, false, false),
  ('10000000-0000-0000-0000-00000000b316', true, false, NULL),
  ('10000000-0000-0000-0000-00000000c316', NULL, NULL, NULL);
CREATE TEMP TABLE before_1316 AS
  SELECT p.provider_id, p.review_status, p.review_feedback, sp.no_alcohol, sp.no_pork, sp.no_gambling
    FROM public.providers p LEFT JOIN public.store_providers sp USING (provider_id) WHERE p.listing_type = 'store';
SET CONSTRAINTS ALL IMMEDIATE;
$body
SET CONSTRAINTS ALL IMMEDIATE;
DO \$\$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(b.provider_id::text, ', ') INTO v_bad
    FROM before_1316 b JOIN public.providers p USING (provider_id) LEFT JOIN public.store_providers sp USING (provider_id)
   WHERE p.review_status IS DISTINCT FROM b.review_status OR p.review_feedback IS DISTINCT FROM b.review_feedback
      OR sp.no_alcohol IS DISTINCT FROM b.no_alcohol OR sp.no_pork IS DISTINCT FROM b.no_pork OR sp.no_gambling IS DISTINCT FROM b.no_gambling
      OR num_nonnulls(sp.no_riba, sp.no_gambling_products, sp.no_adult_products, sp.no_alcohol_tobacco, sp.halal_meat_only,
                      sp.no_pork_products, sp.no_pork_alcohol_ingredients, sp.modest_clothing, sp.store_rules_checked_at) > 0;
  IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'AC1: 180 changed existing stores: %', v_bad; END IF;
  IF (SELECT count(*) FROM before_1316 WHERE review_status = 'approved') < 4 THEN RAISE EXCEPTION 'AC1: fixtures missing'; END IF;
  IF EXISTS (SELECT 1 FROM public.store_providers WHERE provider_id = '10000000-0000-0000-0000-00000000d316') THEN
    RAISE EXCEPTION 'AC1: 180 created a store_providers row';
  END IF;
END \$\$;
CREATE TEMP TABLE fp_1316 AS $fingerprint AS v;
$body
SET CONSTRAINTS ALL IMMEDIATE;
DO \$\$ BEGIN
  IF (SELECT v FROM fp_1316) IS DISTINCT FROM ($fingerprint) THEN RAISE EXCEPTION 'AC11: second run of 180 changed something'; END IF;
END \$\$;
SELECT 'ok';
ROLLBACK;
SQL
) || { echo "$out" >&2; echo "FAIL rerun-store-approval-1316.sh: AC1/AC11" >&2; exit 1; }
[[ "$out" == *ok* ]] || { echo "$out" >&2; echo "FAIL rerun-store-approval-1316.sh: no ok" >&2; exit 1; }

# Missing slug: 180 must raise and name it.
if out=$(psql -X -q -At "$DB_URL" -v ON_ERROR_STOP=1 2>&1 <<SQL
BEGIN;
UPDATE public.categories SET slug = 'cosmetics-care-renamed-1316' WHERE slug = 'cosmetics-care';
$body
ROLLBACK;
SQL
); then
  echo "FAIL rerun-store-approval-1316.sh: 180 ran with the cosmetics-care slug missing" >&2
  exit 1
fi
[[ "$out" == *cosmetics-care* ]] || { echo "$out" >&2; echo "FAIL rerun-store-approval-1316.sh: wrong error for a missing slug" >&2; exit 1; }
echo "#1316 migration rerun checks: all passed"
