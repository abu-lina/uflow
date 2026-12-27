-- #1255: the phone "Was?" suggestion counts ignored the chosen city ("Türkisch, 34 Restaurants" with Stuttgart
-- chosen, 10 in the result list). All three suggestion functions get a city_filter, matched like the result list
-- (address_city equal, empty or NULL = everywhere), and each count now equals the list that picking it opens:
--   * dishes (search_food_menu_items) and offers (search_food_concepts) open a text search for the name, so both
--     count with food_query_provider_count, 177's indexed count plus the city. Offers used to count only providers
--     linked to that offer, which was lower than the list even without a city.
--   * categories open the category filter, which matches primary and secondary categories (provider_categories,
--     #254), so the count reads the junction instead of providers.category_id.
-- With a city, dishes come only from that city's menus and offers only from its linked providers.
-- Without a city, dish counts are unchanged; offer and category counts change to the nationwide result list.
-- The old (text, integer) signatures are dropped: city_filter defaults to NULL, so the current app keeps working
-- once this is applied. UAT deploys on every merge to main, so apply this by hand on UAT, then prod, BEFORE the
-- PR is merged (the app change sends city_filter). If a call then fails with PGRST202: NOTIFY pgrst, 'reload schema';
-- Safe to re-run, one transaction, no table changes. Capped like 177: queries at 100 characters, at most 20 offer
-- or dish rows (each row runs food_query_provider_count).
--
-- Rollback: roll back the APP first (the new app sends city_filter, which the old functions reject). Before applying,
-- save the deployed bodies with
--   SELECT pg_get_functiondef(p.oid) FROM pg_proc p
--    WHERE p.proname IN ('search_food_concepts', 'search_food_categories', 'search_food_menu_items');
-- then DROP the three (text, integer, text) functions and food_query_provider_count(text, text), re-run the saved
-- output, then for each restored (text, integer) function REVOKE ALL ... FROM PUBLIC before
-- GRANT EXECUTE ... TO anon, authenticated. Fallback bodies: 134 (concepts, categories), 177 (menu items).

BEGIN;

-- The restaurants the result list shows for a text search (search_providers_for_query in 139, section 'food',
-- approved, capped at 500), counted from five index-driven parts. Moved here unchanged from 177, plus the city.
CREATE OR REPLACE FUNCTION public.food_query_provider_count(
  search_query TEXT,
  city_filter  TEXT DEFAULT NULL
)
RETURNS BIGINT
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH input AS (
    -- same 100-char cap as 177's suggestion box; ~20k words overflow the stack in search_prefix_query
    SELECT left(btrim(coalesce(search_query, '')), 100) AS normalized
  ),
  dq AS (
    -- the two queries search_providers_for_query builds from its search_query
    SELECT plainto_tsquery('simple', normalized) AS plain, public.search_prefix_query(normalized) AS prefix
    FROM input
  )
  SELECT count(*)
  FROM (
    SELECT p.provider_id
    FROM (
      SELECT p.provider_id
      FROM public.providers p CROSS JOIN dq
      WHERE to_tsvector('simple', coalesce(p.provider_name, '')) @@ dq.plain
         OR (dq.prefix IS NOT NULL AND to_tsvector('simple', coalesce(p.provider_name, '')) @@ dq.prefix)
      UNION
      SELECT po.provider_id
      FROM public.offers o
      JOIN public.provider_offers po ON po.offer_id = o.offer_id
      CROSS JOIN dq
      WHERE to_tsvector('simple', coalesce(o.name_de, '') || ' ' || coalesce(o.name_en, '')) @@ dq.plain
         OR (dq.prefix IS NOT NULL AND to_tsvector('simple', coalesce(o.name_de, '') || ' ' || coalesce(o.name_en, '')) @@ dq.prefix)
      UNION
      SELECT pn.provider_id
      FROM public.needs n
      JOIN public.provider_needs pn ON pn.need_id = n.need_id
      CROSS JOIN dq
      WHERE to_tsvector('simple', coalesce(n.name_de, '') || ' ' || coalesce(n.name_en, '')) @@ dq.plain
         OR (dq.prefix IS NOT NULL AND to_tsvector('simple', coalesce(n.name_de, '') || ' ' || coalesce(n.name_en, '')) @@ dq.prefix)
      UNION
      SELECT pc.provider_id
      FROM public.categories c
      JOIN public.provider_categories pc ON pc.category_id = c.category_id
      CROSS JOIN dq
      WHERE to_tsvector('simple', coalesce(c.name_de, '') || ' ' || coalesce(c.name_en, '')) @@ dq.plain
         OR (dq.prefix IS NOT NULL AND to_tsvector('simple', coalesce(c.name_de, '') || ' ' || coalesce(c.name_en, '')) @@ dq.prefix)
      UNION
      SELECT mi.provider_id
      FROM public.food_menu mi CROSS JOIN dq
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
     AND (nullif(city_filter, '') IS NULL OR p.address_city = city_filter)
    -- the result list stops at 500 rows
    LIMIT 500
  ) counted;
$$;

COMMENT ON FUNCTION public.food_query_provider_count(text, text) IS
  '#1255: restaurants the food result list shows for a text search in a city (NULL = everywhere), capped at 500.';

DROP FUNCTION IF EXISTS public.search_food_menu_items(text, integer);

CREATE OR REPLACE FUNCTION public.search_food_menu_items(
  search_query TEXT DEFAULT '',
  limit_count  INTEGER DEFAULT 10,
  city_filter  TEXT DEFAULT NULL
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
     AND (nullif(city_filter, '') IS NULL OR p.address_city = city_filter)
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
  SELECT d.name_de, d.name_en, public.food_query_provider_count(d.name_de, city_filter) AS provider_count
  FROM dishes d
  ORDER BY d.is_exact DESC, d.is_prefix DESC, length(lower(d.name_de)), lower(d.name_de);
$$;

COMMENT ON FUNCTION public.search_food_menu_items(text, integer, text) IS
  '#1255: dish suggestions, one per dish name without menu number, from the city''s menus, counted like the result list.';

DROP FUNCTION IF EXISTS public.search_food_concepts(text, integer);

CREATE OR REPLACE FUNCTION public.search_food_concepts(
  search_query TEXT DEFAULT '',
  limit_count  INTEGER DEFAULT 10,
  city_filter  TEXT DEFAULT NULL
)
RETURNS TABLE(offer_id UUID, name_de TEXT, name_en TEXT, provider_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH input AS (
    -- same 100-char cap as 177; ~20k words overflow the stack in search_prefix_query
    SELECT left(btrim(coalesce(search_query, '')), 100) AS normalized
  ),
  q AS (
    SELECT normalized, public.search_prefix_query(normalized) AS prefix_query
    FROM input
  ),
  matched AS (
    SELECT o.offer_id, o.name_de, o.name_en,
           CASE WHEN q.normalized = '' THEN 0::real ELSE greatest(
             ts_rank(to_tsvector('simple', coalesce(o.name_de, '') || ' ' || coalesce(o.name_en, '')), plainto_tsquery('simple', q.normalized)),
             coalesce(ts_rank(to_tsvector('simple', coalesce(o.name_de, '') || ' ' || coalesce(o.name_en, '')), q.prefix_query), 0)
           ) END AS rank
    FROM public.offers o
    CROSS JOIN q
    WHERE q.normalized = ''
      OR to_tsvector('simple', coalesce(o.name_de, '') || ' ' || coalesce(o.name_en, '')) @@ plainto_tsquery('simple', q.normalized)
      OR (q.prefix_query IS NOT NULL AND to_tsvector('simple', coalesce(o.name_de, '') || ' ' || coalesce(o.name_en, '')) @@ q.prefix_query)
  ),
  -- 134's choice and order (offers linked to a provider), now within the city; the shown count is computed after the limit
  ranked AS (
    SELECT m.offer_id, m.name_de, m.name_en, m.rank, count(DISTINCT p.provider_id) AS linked
    FROM matched m
    JOIN public.provider_offers po ON po.offer_id = m.offer_id
    JOIN public.providers p
      ON p.provider_id = po.provider_id
     AND p.listing_type = 'food'
     AND p.review_status = 'approved'
     AND (nullif(city_filter, '') IS NULL OR p.address_city = city_filter)
    GROUP BY m.offer_id, m.name_de, m.name_en, m.rank
    ORDER BY m.rank DESC, linked DESC, m.name_de
    -- same cap as menu items: each row runs food_query_provider_count
    LIMIT least(greatest(limit_count, 0), 20)
  )
  SELECT r.offer_id, r.name_de, r.name_en, public.food_query_provider_count(r.name_de, city_filter) AS provider_count
  FROM ranked r
  ORDER BY r.rank DESC, r.linked DESC, r.name_de;
$$;

COMMENT ON FUNCTION public.search_food_concepts(text, integer, text) IS
  '#1255: offer suggestions with providers in the city, counted like the result list for the offer name.';

DROP FUNCTION IF EXISTS public.search_food_categories(text, integer);

CREATE OR REPLACE FUNCTION public.search_food_categories(
  search_query TEXT DEFAULT '',
  limit_count  INTEGER DEFAULT 8,
  city_filter  TEXT DEFAULT NULL
)
RETURNS TABLE(category_id UUID, name_de TEXT, name_en TEXT, description_de TEXT, description_en TEXT, category_images TEXT, provider_count BIGINT)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH input AS (
    -- same 100-char cap as 177; ~20k words overflow the stack in search_prefix_query
    SELECT left(btrim(coalesce(search_query, '')), 100) AS normalized
  ),
  q AS (
    SELECT normalized, public.search_prefix_query(normalized) AS prefix_query
    FROM input
  ),
  matched AS (
    SELECT c.*,
           CASE WHEN q.normalized = '' THEN 0::real ELSE greatest(
             ts_rank(to_tsvector('simple', coalesce(c.name_de, '') || ' ' || coalesce(c.name_en, '') || ' ' || coalesce(c.description_de, '') || ' ' || coalesce(c.description_en, '')), plainto_tsquery('simple', q.normalized)),
             coalesce(ts_rank(to_tsvector('simple', coalesce(c.name_de, '') || ' ' || coalesce(c.name_en, '') || ' ' || coalesce(c.description_de, '') || ' ' || coalesce(c.description_en, '')), q.prefix_query), 0)
           ) END AS rank
    FROM public.categories c
    CROSS JOIN q
    WHERE c.applicable_section = 'food'
      AND (
        q.normalized = ''
        OR to_tsvector('simple', coalesce(c.name_de, '') || ' ' || coalesce(c.name_en, '') || ' ' || coalesce(c.description_de, '') || ' ' || coalesce(c.description_en, '')) @@ plainto_tsquery('simple', q.normalized)
        OR (q.prefix_query IS NOT NULL AND to_tsvector('simple', coalesce(c.name_de, '') || ' ' || coalesce(c.name_en, '') || ' ' || coalesce(c.description_de, '') || ' ' || coalesce(c.description_en, '')) @@ q.prefix_query)
      )
  )
  SELECT m.category_id, m.name_de, m.name_en, m.description_de, m.description_en, m.category_images::text,
         count(DISTINCT p.provider_id)
  FROM matched m
  -- the category filter matches primary and secondary categories (#254)
  LEFT JOIN public.provider_categories pc ON pc.category_id = m.category_id
  LEFT JOIN public.providers p
    ON p.provider_id = pc.provider_id
   AND p.listing_type = 'food'
   AND p.review_status = 'approved'
   AND (nullif(city_filter, '') IS NULL OR p.address_city = city_filter)
  GROUP BY m.category_id, m.name_de, m.name_en, m.description_de, m.description_en, m.category_images::text, m.rank
  ORDER BY m.rank DESC, count(DISTINCT p.provider_id) DESC, m.name_de
  LIMIT greatest(limit_count, 0);
$$;

COMMENT ON FUNCTION public.search_food_categories(text, integer, text) IS
  '#1255: food category suggestions, counted like the category result list (primary and secondary) in the city.';

REVOKE ALL ON FUNCTION public.food_query_provider_count(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_food_menu_items(text, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_food_concepts(text, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.search_food_categories(text, integer, text) FROM PUBLIC;
-- SECURITY INVOKER: the suggestion functions call food_query_provider_count as the caller, so it needs the grant too
GRANT EXECUTE ON FUNCTION public.food_query_provider_count(text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_food_menu_items(text, integer, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_food_concepts(text, integer, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.search_food_categories(text, integer, text) TO anon, authenticated;

COMMIT;
