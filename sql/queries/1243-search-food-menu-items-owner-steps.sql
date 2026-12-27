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
-- Blocks 4a-5b: timing of the real functions, as the app calls them. The plan shows only a
-- "Function Scan" (the functions are not inlined); the number that matters is "Execution Time".
-- Run each block on its own and paste the "Execution Time" lines back on the PR.
-- ---------------------------------------------------------------------------

-- Block 4a: phone list, "Dö"
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.search_food_menu_items('Dö', 10);

-- Block 4b: phone list, "Döner"
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.search_food_menu_items('Döner', 10);

-- Block 5a: /food dropdown, "Dö"
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.search_scoped_suggestions('Dö', 'food', NULL, 10);

-- Block 5b: /food dropdown, "Döner"
EXPLAIN (ANALYZE, BUFFERS) SELECT * FROM public.search_scoped_suggestions('Döner', 'food', NULL, 10);
