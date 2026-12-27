-- #1243 owner steps for migration 176 (food_dish_name, search_food_menu_items, search_scoped_suggestions).
-- All blocks are read-only. Copy this file from disk, paste into the SQL editor, then select ONE block and
-- run only that. Order per database (UAT first, then prod): blocks 1a and 1b, apply migration 176, blocks 2-5.

-- ---------------------------------------------------------------------------
-- Block 1a (BEFORE applying 176): save the phone list's deployed body. Keep the output; it is the rollback.
-- ---------------------------------------------------------------------------
SELECT pg_get_functiondef('public.search_food_menu_items(text,integer)'::regprocedure);

-- ---------------------------------------------------------------------------
-- Block 1b (BEFORE applying 176): save the /food dropdown's deployed body. Keep this output too.
-- Rollback = run both saved outputs, then: DROP FUNCTION public.food_dish_name(text);
-- ---------------------------------------------------------------------------
SELECT pg_get_functiondef('public.search_scoped_suggestions(text,text,text,integer,text)'::regprocedure);

-- ---------------------------------------------------------------------------
-- Block 2a: phone list for "Dö". Expect no "Double Cheese Combo", no names starting with "140." etc.
-- ---------------------------------------------------------------------------
SELECT * FROM public.search_food_menu_items('Dö', 10);

-- ---------------------------------------------------------------------------
-- Block 2b: /food dropdown for "Dö". Expect each dish once in the menuItem rows, no "140." etc.
-- ---------------------------------------------------------------------------
SELECT * FROM public.search_scoped_suggestions('Dö', 'food', NULL, 10);

-- ---------------------------------------------------------------------------
-- Block 3: the count runs once per returned row. Expect calls = 2 or less.
-- ---------------------------------------------------------------------------
BEGIN;
SET LOCAL track_functions = 'all';
SELECT * FROM public.search_food_menu_items('Dö', 2);
SELECT calls FROM pg_stat_xact_user_functions WHERE funcname = 'search_providers_for_query';
ROLLBACK;

-- ---------------------------------------------------------------------------
-- Block 4: timing for "Dö". The function body from 176 with literals ('Dö', limit 10).
-- Paste the last lines ("Execution Time") back on the PR.
-- ---------------------------------------------------------------------------
EXPLAIN (ANALYZE, BUFFERS)
WITH input AS (
  SELECT left(btrim('Dö'), 100) AS normalized
),
q AS (
  SELECT normalized, public.search_prefix_query(normalized) AS prefix_query FROM input
),
matches AS (
  SELECT
    btrim(regexp_replace(mi.name_de, '^\s*\d+[[:alpha:]]?\s*(?:[.):]+|-(?=\s))\s*(?!\d)', '')) AS dish,
    mi.name_en
  FROM public.food_menu mi
  JOIN public.providers p
    ON p.provider_id = mi.provider_id AND p.listing_type = 'food' AND p.review_status = 'approved'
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
  FROM matches m CROSS JOIN q
  WHERE m.dish <> ''
  GROUP BY lower(m.dish), q.normalized
  ORDER BY is_exact DESC, is_prefix DESC, length(lower(m.dish)), lower(m.dish)
  LIMIT 10
)
SELECT d.name_de, d.name_en,
  (SELECT count(*) FROM public.search_providers_for_query(d.name_de, 'food', NULL, 'approved', 500)) AS provider_count
FROM dishes d
ORDER BY d.is_exact DESC, d.is_prefix DESC, length(lower(d.name_de)), lower(d.name_de);

-- ---------------------------------------------------------------------------
-- Block 5: timing for "Döner". Same as block 4 with 'Döner'.
-- ---------------------------------------------------------------------------
EXPLAIN (ANALYZE, BUFFERS)
WITH input AS (
  SELECT left(btrim('Döner'), 100) AS normalized
),
q AS (
  SELECT normalized, public.search_prefix_query(normalized) AS prefix_query FROM input
),
matches AS (
  SELECT
    btrim(regexp_replace(mi.name_de, '^\s*\d+[[:alpha:]]?\s*(?:[.):]+|-(?=\s))\s*(?!\d)', '')) AS dish,
    mi.name_en
  FROM public.food_menu mi
  JOIN public.providers p
    ON p.provider_id = mi.provider_id AND p.listing_type = 'food' AND p.review_status = 'approved'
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
  FROM matches m CROSS JOIN q
  WHERE m.dish <> ''
  GROUP BY lower(m.dish), q.normalized
  ORDER BY is_exact DESC, is_prefix DESC, length(lower(m.dish)), lower(m.dish)
  LIMIT 10
)
SELECT d.name_de, d.name_en,
  (SELECT count(*) FROM public.search_providers_for_query(d.name_de, 'food', NULL, 'approved', 500)) AS provider_count
FROM dishes d
ORDER BY d.is_exact DESC, d.is_prefix DESC, length(lower(d.name_de)), lower(d.name_de);
