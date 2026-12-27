-- #1243: phone "Was?" dish suggestions (search_food_menu_items).
--   * match names with the 'simple' config the result list uses, so "Dö" no longer finds "Double" (german strips umlauts)
--   * drop leading menu numbers ("140. Döner", "12a) Döner", "7 - Döner") and show each dish once
--   * count each suggestion with search_providers_for_query, the result list's own function, so the numbers agree
--   * order: exact match, then names starting with what was typed, then shorter names
-- Same signature and return type; the app call in src/services/offers.ts is unchanged.
-- To be applied by hand on UAT, then prod, after merge (see the PR's owner steps); safe to re-run.
--
-- Rollback: re-run the CREATE OR REPLACE FUNCTION public.search_food_menu_items block from
-- supabase/migrations/086_m8_domain_prefix_renames.sql (Step 2, lines 35-100). The GRANT below can stay.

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
  WITH q AS (
    SELECT btrim(coalesce(search_query, '')) AS normalized,
           public.search_prefix_query(search_query) AS prefix_query
  ),
  matches AS (
    SELECT
      -- a menu number needs punctuation after it, so "4 Käse Pizza", "7Up" and "1001 Nacht" stay whole;
      -- no digit after the punctuation, so sizes like "0.5 L Ayran" stay whole too
      btrim(regexp_replace(mi.name_de, '^\s*\d+[[:alpha:]]?\s*[.):\-]+\s*(?!\d)', '')) AS dish,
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
    LIMIT greatest(limit_count, 0)
  )
  -- count in the outer query, over the limited rows only: at most limit_count result-list calls
  SELECT
    d.name_de,
    d.name_en,
    (SELECT count(*) FROM public.search_providers_for_query(d.name_de, 'food', NULL, 'approved', 500)) AS provider_count
  FROM dishes d
  ORDER BY d.is_exact DESC, d.is_prefix DESC, length(lower(d.name_de)), lower(d.name_de);
$$;

COMMENT ON FUNCTION public.search_food_menu_items(text, integer) IS
  '#1243: dish suggestions, one per dish name without menu number, counted with search_providers_for_query.';

GRANT EXECUTE ON FUNCTION public.search_food_menu_items(text, integer) TO anon, authenticated;
