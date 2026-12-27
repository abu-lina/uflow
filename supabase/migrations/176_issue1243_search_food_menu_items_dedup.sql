-- #1243: one suggestion per dish, without menu numbers, on both dish suggestion lists.
-- food_dish_name(): the one place the menu-number rule lives.
-- search_food_menu_items (phone "Was?" list on /search):
--   * match names with the 'simple' config the result list uses, so "Dö" no longer finds "Double" (german strips umlauts)
--   * drop leading menu numbers ("140. Döner", "12a) Döner", "7 - Döner") and show each dish once
--   * count each suggestion with search_providers_for_query, the result list's own function, so the numbers agree
--   * order: exact match, then names starting with what was typed, then shorter names
--   * at most 20 rows (each row runs one count) and the query is cut to 100 characters
-- search_scoped_suggestions (/food header dropdown): the 135 body, with MENU rows run through food_dish_name()
-- and merged when they differ only in case, and the same 100-character query cap.
-- Same signatures and return types; the app calls are unchanged.
-- To be applied by hand on UAT, then prod, after merge (see the PR's owner steps); safe to re-run.
--
-- Rollback: before applying, save both deployed bodies with
--   SELECT pg_get_functiondef('public.search_food_menu_items(text,integer)'::regprocedure);
--   SELECT pg_get_functiondef('public.search_scoped_suggestions(text,text,text,integer,text)'::regprocedure);
-- To roll back, re-run both outputs, then: DROP FUNCTION public.food_dish_name(text);
-- Fallbacks: the search_food_menu_items block in 086_m8_domain_prefix_renames.sql and the
-- search_scoped_suggestions block in 135_plan_267_admin_all_status_scope.sql.

-- A menu number needs ".", ")" or ":" after it, or a hyphen followed by a space ("7 - Döner"), so
-- "4 Käse Pizza", "7Up", "1001 Nacht", "4-Käse-Pizza" and "3-Gänge-Menü" stay whole;
-- no digit after the punctuation, so "0.5 L Ayran" and "1:1 Burger" stay whole too.
CREATE OR REPLACE FUNCTION public.food_dish_name(name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT btrim(regexp_replace(name, '^\s*\d+[[:alpha:]]?\s*(?:[.):]+|-(?=\s))\s*(?!\d)', ''));
$$;

COMMENT ON FUNCTION public.food_dish_name(text) IS
  '#1243: dish name without a leading menu number ("140. Döner" -> "Döner").';

REVOKE ALL ON FUNCTION public.food_dish_name(text) FROM PUBLIC;
-- service_role explicitly: the dropdown must not depend on a default privilege of whoever applies 176
GRANT EXECUTE ON FUNCTION public.food_dish_name(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.search_food_menu_items(
  search_query TEXT DEFAULT '',
  limit_count  INTEGER DEFAULT 10
)
RETURNS TABLE(name_de TEXT, name_en TEXT, provider_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH input AS (
    -- a suggestion box needs no more; ~20k words overflow the stack in search_prefix_query
    SELECT left(btrim(coalesce(search_query, '')), 100) AS normalized
  ),
  q AS (
    SELECT normalized, public.search_prefix_query(normalized) AS prefix_query
    FROM input
  ),
  matches AS (
    SELECT
      public.food_dish_name(mi.name_de) AS dish,
      mi.name_en
    FROM public.food_menu mi
    JOIN public.providers p
      ON p.provider_id = mi.provider_id
     AND p.listing_type = 'food'
     AND p.review_status = 'approved'
    CROSS JOIN q
    WHERE q.normalized <> ''
      AND mi.is_available = true
      AND (
        to_tsvector('simple', coalesce(mi.name_de, '') || ' ' || coalesce(mi.name_en, '')) @@ plainto_tsquery('simple', q.normalized)
        OR (q.prefix_query IS NOT NULL
            AND to_tsvector('simple', coalesce(mi.name_de, '') || ' ' || coalesce(mi.name_en, '')) @@ q.prefix_query)
      )
  ),
  dishes AS (
    SELECT
      mode() WITHIN GROUP (ORDER BY m.dish) AS name_de,
      max(m.name_en) AS name_en,
      lower(m.dish) = lower(q.normalized) AS is_exact,
      starts_with(lower(m.dish), lower(q.normalized)) AS is_prefix
    FROM matches m
    CROSS JOIN q
    WHERE m.dish <> ''
    GROUP BY lower(m.dish), q.normalized
    ORDER BY is_exact DESC, is_prefix DESC, length(lower(m.dish)), lower(m.dish)
    LIMIT least(greatest(limit_count, 0), 20)
  )
  -- count in the outer query, over the limited rows only: at most 20 result-list calls
  SELECT
    d.name_de,
    d.name_en,
    (SELECT count(*) FROM public.search_providers_for_query(d.name_de, 'food', NULL, 'approved', 500)) AS provider_count
  FROM dishes d
  ORDER BY d.is_exact DESC, d.is_prefix DESC, length(lower(d.name_de)), lower(d.name_de);
$$;

COMMENT ON FUNCTION public.search_food_menu_items(text, integer) IS
  '#1243: dish suggestions, one per dish name without menu number, counted with search_providers_for_query.';

REVOKE ALL ON FUNCTION public.search_food_menu_items(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_food_menu_items(text, integer) TO anon, authenticated;

-- /food header dropdown. The 135 body; changes are marked #1243. Same signature, so its grants stay.
CREATE OR REPLACE FUNCTION public.search_scoped_suggestions(
  search_query text DEFAULT '',
  section_filter text DEFAULT NULL,
  city_filter text DEFAULT NULL,
  result_limit integer DEFAULT 10,
  review_status_scope text DEFAULT 'approved'
)
RETURNS TABLE(label text, type text)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH query_terms AS (
    SELECT
      -- #1243: cut to 100 characters, as in search_food_menu_items
      left(btrim(coalesce(search_query, '')), 100) AS normalized,
      public.search_prefix_query(left(btrim(coalesce(search_query, '')), 100)) AS prefix_query
  ),
  -- Reuse the results matcher so a suggestion can never be shown without results.
  scoped_providers AS (
    SELECT p.provider_id, p.provider_name, p.category_id
    FROM public.search_providers_for_query(
      left(btrim(coalesce(search_query, '')), 100), section_filter, city_filter, review_status_scope, 500
    ) m
    JOIN public.providers p ON p.provider_id = m.provider_id
  ),
  candidates AS (
    SELECT sp.provider_name AS label, 'provider'::text AS type
    FROM scoped_providers sp
    CROSS JOIN query_terms q
    WHERE sp.provider_name IS NOT NULL AND sp.provider_name <> ''
      AND (
        to_tsvector('simple', coalesce(sp.provider_name, '')) @@ plainto_tsquery('simple', q.normalized)
        OR (q.prefix_query IS NOT NULL AND to_tsvector('simple', coalesce(sp.provider_name, '')) @@ q.prefix_query)
      )
    UNION
    -- #1243: one row per dish, menu number stripped, case-only variants merged
    SELECT min(public.food_dish_name(mi.name_de)), 'menuItem'::text
    FROM public.food_menu mi
    JOIN scoped_providers sp ON sp.provider_id = mi.provider_id
    CROSS JOIN query_terms q
    WHERE mi.is_available = true
      AND public.food_dish_name(mi.name_de) <> ''
      AND (
        to_tsvector('simple', coalesce(mi.name_de, '') || ' ' || coalesce(mi.name_en, '')) @@ plainto_tsquery('simple', q.normalized)
        OR (q.prefix_query IS NOT NULL AND to_tsvector('simple', coalesce(mi.name_de, '') || ' ' || coalesce(mi.name_en, '')) @@ q.prefix_query)
      )
    GROUP BY lower(public.food_dish_name(mi.name_de))
    UNION
    SELECT c.name_de, 'cuisine'::text
    FROM public.categories c
    JOIN scoped_providers sp ON sp.category_id = c.category_id
    CROSS JOIN query_terms q
    WHERE c.name_de IS NOT NULL
      AND c.name_de <> ''
      AND (
        to_tsvector('simple', coalesce(c.name_de, '') || ' ' || coalesce(c.name_en, '')) @@ plainto_tsquery('simple', q.normalized)
        OR (q.prefix_query IS NOT NULL AND to_tsvector('simple', coalesce(c.name_de, '') || ' ' || coalesce(c.name_en, '')) @@ q.prefix_query)
      )
  )
  SELECT c.label, c.type
  FROM candidates c
  ORDER BY CASE WHEN lower(c.label) = lower((SELECT normalized FROM query_terms)) THEN 0 ELSE 1 END, c.label
  LIMIT greatest(result_limit, 0);
$$;
