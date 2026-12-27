-- #1255 / migration 178: prod speed test BEFORE applying 178. Read-only.
-- Creates temporary copies of 178's four functions in pg_temp (they vanish when the session ends; nothing in
-- public changes) and times them next to the live functions. Run the whole file in the SQL editor; the last
-- statement returns one table of timings in ms (second, warm run of each call).
-- Generated from supabase/migrations/178_issue1255_suggestion_city_counts.sql; regenerate if 178 changes.

CREATE OR REPLACE FUNCTION pg_temp.food_query_provider_count(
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

CREATE OR REPLACE FUNCTION pg_temp.search_food_menu_items(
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
  SELECT d.name_de, d.name_en, pg_temp.food_query_provider_count(d.name_de, city_filter) AS provider_count
  FROM dishes d
  ORDER BY d.is_exact DESC, d.is_prefix DESC, length(lower(d.name_de)), lower(d.name_de);
$$;

CREATE OR REPLACE FUNCTION pg_temp.search_food_concepts(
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
  SELECT r.offer_id, r.name_de, r.name_en, pg_temp.food_query_provider_count(r.name_de, city_filter) AS provider_count
  FROM ranked r
  ORDER BY r.rank DESC, r.linked DESC, r.name_de;
$$;

CREATE OR REPLACE FUNCTION pg_temp.search_food_categories(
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

CREATE OR REPLACE FUNCTION pg_temp.ms(q text) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE t timestamptz;
BEGIN
  EXECUTE 'SELECT count(*) FROM (' || q || ') x';  -- warm-up
  t := clock_timestamp();
  EXECUTE 'SELECT count(*) FROM (' || q || ') x';
  RETURN round((extract(epoch FROM clock_timestamp() - t) * 1000)::numeric, 1);
END $$;

SELECT label, pg_temp.ms(q) AS ms
FROM (VALUES
  ('live   menu items Dö',             $q$SELECT * FROM public.search_food_menu_items('Dö', 10)$q$),
  ('178    menu items Dö',             $q$SELECT * FROM pg_temp.search_food_menu_items('Dö', 10, NULL)$q$),
  ('178    menu items Dö Stuttgart',   $q$SELECT * FROM pg_temp.search_food_menu_items('Dö', 10, 'Stuttgart')$q$),
  ('live   menu items Türk',           $q$SELECT * FROM public.search_food_menu_items('Türk', 10)$q$),
  ('178    menu items Türk',           $q$SELECT * FROM pg_temp.search_food_menu_items('Türk', 10, NULL)$q$),
  ('178    menu items Türk Stuttgart', $q$SELECT * FROM pg_temp.search_food_menu_items('Türk', 10, 'Stuttgart')$q$),
  ('live   concepts Dö',               $q$SELECT * FROM public.search_food_concepts('Dö', 10)$q$),
  ('178    concepts Dö',               $q$SELECT * FROM pg_temp.search_food_concepts('Dö', 10, NULL)$q$),
  ('178    concepts Dö Stuttgart',     $q$SELECT * FROM pg_temp.search_food_concepts('Dö', 10, 'Stuttgart')$q$),
  ('live   concepts Türk',             $q$SELECT * FROM public.search_food_concepts('Türk', 10)$q$),
  ('178    concepts Türk',             $q$SELECT * FROM pg_temp.search_food_concepts('Türk', 10, NULL)$q$),
  ('178    concepts Türk Stuttgart',   $q$SELECT * FROM pg_temp.search_food_concepts('Türk', 10, 'Stuttgart')$q$),
  ('live   categories Türk',           $q$SELECT * FROM public.search_food_categories('Türk', 3)$q$),
  ('178    categories Türk',           $q$SELECT * FROM pg_temp.search_food_categories('Türk', 3, NULL)$q$),
  ('178    categories Türk Stuttgart', $q$SELECT * FROM pg_temp.search_food_categories('Türk', 3, 'Stuttgart')$q$),
  ('178    categories empty Stuttgart',$q$SELECT * FROM pg_temp.search_food_categories('', 3, 'Stuttgart')$q$)
) AS v(label, q);
