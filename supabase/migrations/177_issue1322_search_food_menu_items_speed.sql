-- #1322: the phone "Was?" dish suggestions (search_food_menu_items) took 1.46 s on prod for 'Dö'.
-- 176 counted each suggestion by calling search_providers_for_query once per dish; that function's
-- one big OR (name, offers, needs, categories, menu) cannot use an index, so every call scanned all providers.
-- This counts the same restaurants from five index-driven parts instead, each matching exactly like the
-- result list does (simple config, plainto_tsquery OR search_prefix_query), unioned, kept to approved food
-- listings, and capped at 500 like the result list. Suggestions, order and dedup are unchanged from 176.
-- Uses the GIN indexes from 134 (idx_providers_name_simple_search, idx_offers_simple_search,
-- idx_needs_simple_search, idx_categories_simple_search, idx_food_menu_simple_search). No table changes.
-- Same signature and return type; the app call is unchanged.
-- To be applied by hand on UAT, then prod, after merge (see the PR's owner steps); safe to re-run.
--
-- Rollback: before applying, save the deployed body with
--   SELECT pg_get_functiondef('public.search_food_menu_items(text,integer)'::regprocedure);
-- and re-run that output. Fallback: the search_food_menu_items block in 176_issue1243_search_food_menu_items_dedup.sql.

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
  -- #1322: count over the limited rows only, with the result list's own match rules for the dish name.
  -- Each part below can use its GIN index; search_providers_for_query's single OR over all of them cannot.
  SELECT
    d.name_de,
    d.name_en,
    (
      SELECT count(*)
      FROM (
        SELECT p.provider_id
        FROM (
          SELECT p.provider_id
          FROM public.providers p
          WHERE to_tsvector('simple', coalesce(p.provider_name, '')) @@ dq.plain
             OR (dq.prefix IS NOT NULL AND to_tsvector('simple', coalesce(p.provider_name, '')) @@ dq.prefix)
          UNION
          SELECT po.provider_id
          FROM public.offers o
          JOIN public.provider_offers po ON po.offer_id = o.offer_id
          WHERE to_tsvector('simple', coalesce(o.name_de, '') || ' ' || coalesce(o.name_en, '')) @@ dq.plain
             OR (dq.prefix IS NOT NULL AND to_tsvector('simple', coalesce(o.name_de, '') || ' ' || coalesce(o.name_en, '')) @@ dq.prefix)
          UNION
          SELECT pn.provider_id
          FROM public.needs n
          JOIN public.provider_needs pn ON pn.need_id = n.need_id
          WHERE to_tsvector('simple', coalesce(n.name_de, '') || ' ' || coalesce(n.name_en, '')) @@ dq.plain
             OR (dq.prefix IS NOT NULL AND to_tsvector('simple', coalesce(n.name_de, '') || ' ' || coalesce(n.name_en, '')) @@ dq.prefix)
          UNION
          SELECT pc.provider_id
          FROM public.categories c
          JOIN public.provider_categories pc ON pc.category_id = c.category_id
          WHERE to_tsvector('simple', coalesce(c.name_de, '') || ' ' || coalesce(c.name_en, '')) @@ dq.plain
             OR (dq.prefix IS NOT NULL AND to_tsvector('simple', coalesce(c.name_de, '') || ' ' || coalesce(c.name_en, '')) @@ dq.prefix)
          UNION
          SELECT mi.provider_id
          FROM public.food_menu mi
          WHERE mi.is_available = true
            AND (
              to_tsvector('simple', coalesce(mi.name_de, '') || ' ' || coalesce(mi.name_en, '')) @@ dq.plain
              OR (dq.prefix IS NOT NULL AND to_tsvector('simple', coalesce(mi.name_de, '') || ' ' || coalesce(mi.name_en, '')) @@ dq.prefix)
            )
        ) hit
        JOIN public.providers p
          ON p.provider_id = hit.provider_id
         AND p.listing_type = 'food'
         AND p.review_status = 'approved'
        -- the result list stops at 500 rows
        LIMIT 500
      ) counted
    ) AS provider_count
  FROM dishes d
  -- the two queries search_providers_for_query(d.name_de, ...) builds from its search_query
  CROSS JOIN LATERAL (
    SELECT plainto_tsquery('simple', btrim(d.name_de)) AS plain, public.search_prefix_query(d.name_de) AS prefix
  ) dq
  ORDER BY d.is_exact DESC, d.is_prefix DESC, length(lower(d.name_de)), lower(d.name_de);
$$;

COMMENT ON FUNCTION public.search_food_menu_items(text, integer) IS
  '#1322: dish suggestions, one per dish name without menu number, counted like search_providers_for_query from indexed parts.';

REVOKE ALL ON FUNCTION public.search_food_menu_items(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_food_menu_items(text, integer) TO anon, authenticated;
