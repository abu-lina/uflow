-- #1368: one city spelling (the city picker's) on every write of providers/locations.address_city.
-- LOCAL DB ONLY, always rolls back. Re-applies migration 181 inside the transaction.
-- Run only through `npm run db:test` (scripts/db/run-all.sh): it anchors DB_URL to a local host, rejects any query
-- string and unsets PGHOSTADDR/PGHOST/PGSERVICE. The SQL guard below cannot see a hostaddr= override on its own.
\set ON_ERROR_STOP on

-- Refuse anything but the local stack (same check as the 1276 test).
SELECT (:'HOST' IN ('127.0.0.1', 'localhost', '::1') OR :'HOST' LIKE '/%')
       AND coalesce(inet_server_addr() <<= ANY (ARRAY['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12',
                                                     '192.168.0.0/16', '::1/128']::inet[]), true)
       AS is_local_db \gset
\if :is_local_db
\else
  DO $$ BEGIN RAISE EXCEPTION '#1368 test refused: not a local DB (loopback host required)'; END $$;
\endif

BEGIN;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-000000001368', 'owner-1368@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email) VALUES ('00000000-0000-0000-0000-000000001368', 'owner-1368@example.com')
ON CONFLICT (user_id) DO NOTHING;

-- Pre-migration rows: an approved listing saved as 'Munich' (it gets its /p/ address now) and a location on
-- 'Cologne'. On a DB where 181 is already applied (CI), its triggers are off for these inserts.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.providers'::regclass
                                        AND tgname = 'normalize_address_city') THEN
    ALTER TABLE public.providers DISABLE TRIGGER normalize_address_city;
    ALTER TABLE public.locations DISABLE TRIGGER normalize_address_city;
  END IF;
END $$;
INSERT INTO public.providers (provider_id, provider_name, address_city, listing_type, review_status)
VALUES ('20000000-0000-0000-0000-000000001368', 'Chicken 1368', 'Munich', 'food', 'approved'),
       ('20000000-0000-0000-0000-000000002368', 'Old Location 1368', 'Hannover', 'ummah', 'pending');
INSERT INTO public.locations (provider_id, address_city, is_primary)
VALUES ('20000000-0000-0000-0000-000000002368', 'Cologne', false);
CREATE TEMP TABLE before_1368 AS
  SELECT provider_id, listing_address FROM public.providers WHERE provider_id = '20000000-0000-0000-0000-000000001368';
-- Flush deferred trigger events from the fixtures; ALTER TABLE refuses to run with events pending.
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.providers'::regclass
                                        AND tgname = 'normalize_address_city') THEN
    ALTER TABLE public.providers ENABLE TRIGGER normalize_address_city;
    ALTER TABLE public.locations ENABLE TRIGGER normalize_address_city;
  END IF;
END $$;

-- Load migration 181 twice without its BEGIN/COMMIT lines (it is hand-applied on UAT and prod; a rerun must work).
\set m181 `f=supabase/migrations/181_issue1368_city_spelling.sql; [ -f "$f" ] || f=../../$f; grep -c '^BEGIN;$' "$f" | grep -qx 1 && grep -c '^COMMIT;$' "$f" | grep -qx 1 && sed -e '/^BEGIN;$/d' -e '/^COMMIT;$/d' "$f"`
SELECT length(:'m181') > 500 AS m181_loaded \gset
\if :m181_loaded
\else
  DO $$ BEGIN RAISE EXCEPTION '#1368 test: could not load migration 181 (needs exactly one BEGIN; and one COMMIT; line)'; END $$;
\endif
-- An early one-argument copy of canonical_city (review round 1) with a grant: 181 must drop it.
CREATE FUNCTION public.canonical_city(p_city text) RETURNS text LANGUAGE sql IMMUTABLE AS 'SELECT p_city';
GRANT EXECUTE ON FUNCTION public.canonical_city(text) TO anon;
:m181
DO $$
BEGIN
  IF to_regprocedure('public.canonical_city(text)') IS NOT NULL THEN
    RAISE EXCEPTION '#1368 check failed: one-argument canonical_city survived 181';
  END IF;
END $$;
-- When 181 runs a second time, it renames 0 rows: nothing left on a variant, no updated_at moves.
SELECT (SELECT count(*) FROM public.providers
         WHERE address_city IS DISTINCT FROM public.canonical_city(address_city, address_country))
     + (SELECT count(*) FROM public.locations
         WHERE address_city IS DISTINCT FROM public.canonical_city(address_city, address_country)) = 0
       AS nothing_left \gset
\if :nothing_left
\else
  DO $$ BEGIN RAISE EXCEPTION '#1368 check failed: rows still on a variant after the first run of 181'; END $$;
\endif
CREATE TEMP TABLE after_first_1368 AS SELECT provider_id, updated_at FROM public.providers;
CREATE TEMP TABLE after_first_loc_1368 AS SELECT location_id, updated_at FROM public.locations;
:m181
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.providers p JOIN after_first_1368 a USING (provider_id)
              WHERE p.updated_at IS DISTINCT FROM a.updated_at)
     OR EXISTS (SELECT 1 FROM public.locations l JOIN after_first_loc_1368 a USING (location_id)
                 WHERE l.updated_at IS DISTINCT FROM a.updated_at) THEN
    RAISE EXCEPTION '#1368 check failed: second run of 181 touched rows';
  END IF;
END $$;

-- Grants (157): writers that run the trigger can execute canonical_city; anon and PUBLIC cannot.
DO $$
BEGIN
  IF NOT has_function_privilege('authenticated', 'public.canonical_city(text, text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.canonical_city(text, text)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.canonical_city(text, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.normalize_address_city()', 'EXECUTE') THEN
    RAISE EXCEPTION '#1368 check failed: canonical_city / normalize_address_city grants wrong';
  END IF;
  -- The value import and discovery code resolves for its name + city duplicate check.
  IF public.canonical_city('Frankfurt am Main', 'DE') IS DISTINCT FROM 'Frankfurt'
     OR public.canonical_city('Frankfurt am Main', NULL) IS DISTINCT FROM 'Frankfurt' THEN
    RAISE EXCEPTION '#1368 check failed: canonical_city(Frankfurt am Main) is not Frankfurt';
  END IF;
END $$;

CREATE FUNCTION pg_temp.city(p_pid uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT address_city FROM public.providers WHERE provider_id = p_pid
$f$;

CREATE FUNCTION pg_temp.expect_city(p_pid uuid, p_expected text, p_label text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text := pg_temp.city(p_pid);
BEGIN
  IF v IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION '#1368 check failed (%): expected city %, got %', p_label, p_expected, v;
  END IF;
END $f$;

CREATE FUNCTION pg_temp.import(p_id text, p_city text) RETURNS void LANGUAGE sql AS $f$
  SELECT FROM public.upsert_joinhalal_providers(jsonb_build_array(jsonb_build_object(
    'provider_name', 'Import ' || p_id, 'address_city', p_city, 'review_status', 'approved',
    'import_source', 'joinhalal-1368', 'import_source_id', p_id,
    -- all three answers TRUE, else the halal gate (162) moves the row to needs_revision
    'no_alcohol', true, 'no_pork', true, 'no_gambling', true)))
$f$;

CREATE FUNCTION pg_temp.imported(p_id text) RETURNS uuid LANGUAGE sql AS $f$
  SELECT provider_id FROM public.providers WHERE import_source = 'joinhalal-1368' AND import_source_id = p_id
$f$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO anon, authenticated, service_role;

-- The migration renames rows still on a variant; the /p/ address of an existing listing stays the same.
DO $$
BEGIN
  PERFORM pg_temp.expect_city('20000000-0000-0000-0000-000000001368', 'München', 'migration rename');
  IF (SELECT listing_address FROM before_1368) IS DISTINCT FROM 'chicken-1368-munich' THEN
    RAISE EXCEPTION '#1368 fixture: approved listing did not get its address before the rename';
  END IF;
  IF (SELECT listing_address FROM public.providers WHERE provider_id = '20000000-0000-0000-0000-000000001368')
       IS DISTINCT FROM (SELECT listing_address FROM before_1368) THEN
    RAISE EXCEPTION '#1368 check failed: listing_address changed when the city was normalised';
  END IF;
  IF (SELECT address_city FROM public.locations WHERE provider_id = '20000000-0000-0000-0000-000000002368')
       IS DISTINCT FROM 'Köln' THEN
    RAISE EXCEPTION '#1368 check failed (migration rename): location still on a variant';
  END IF;
END $$;

-- When the JoinHalal import upserts 'Munich', the stored city is München (new row and re-import).
-- Runs as service_role, the role the import script uses.
SET LOCAL ROLE service_role;
DO $$
BEGIN
  PERFORM pg_temp.import('a', 'Munich');
  PERFORM pg_temp.expect_city(pg_temp.imported('a'), 'München', 'import new row');
  UPDATE public.providers SET address_city = 'München' WHERE provider_id = pg_temp.imported('a');
  PERFORM pg_temp.import('a', 'Munich');
  PERFORM pg_temp.expect_city(pg_temp.imported('a'), 'München', 'import re-import');
  PERFORM pg_temp.import('b', 'Frankfurt am Main');
  PERFORM pg_temp.expect_city(pg_temp.imported('b'), 'Frankfurt', 'import Frankfurt am Main');
  PERFORM pg_temp.import('c', ' Nuremberg ');
  PERFORM pg_temp.expect_city(pg_temp.imported('c'), 'Nürnberg', 'import with spaces');
  PERFORM pg_temp.import('d', 'HANOVER');
  PERFORM pg_temp.expect_city(pg_temp.imported('d'), 'Hannover', 'import upper case');
  PERFORM pg_temp.import('g', 'KÖLN');
  PERFORM pg_temp.expect_city(pg_temp.imported('g'), 'Köln', 'import upper case umlaut');
  IF current_user <> 'service_role' THEN RAISE EXCEPTION '#1368 test: import block not run as service_role'; END IF;
END $$;
RESET ROLE;

-- When I pick München on /food, the listing imported as 'Munich' is in the list (the list's query, as anon).
SELECT set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
SET LOCAL ROLE anon;
SELECT count(*) = 1 AS in_list FROM public.providers
 WHERE review_status = 'approved' AND listing_type = 'food' AND address_city = 'München'
   AND import_source = 'joinhalal-1368' AND import_source_id = 'a' \gset
RESET ROLE;
\if :in_list
\else
  DO $$ BEGIN RAISE EXCEPTION '#1368 check failed: listing imported as Munich is not in the München list'; END $$;
\endif

-- When an admin saves a listing with 'Frankfurt am Main', it is stored as Frankfurt; a location upsert too.
-- admin_update_provider is service_role only (157); the admin API route calls it with the service key.
SET LOCAL ROLE service_role;
DO $$
DECLARE v_pid constant uuid := '20000000-0000-0000-0000-000000002368';
BEGIN
  PERFORM public.admin_update_provider(v_pid, '{"providers": {"address_city": "Frankfurt am Main"}}');
  PERFORM pg_temp.expect_city(v_pid, 'Frankfurt', 'admin save');
  PERFORM public.admin_update_provider(v_pid, '{"providers": {"address_city": "Frankfurt a.M."}}');
  PERFORM pg_temp.expect_city(v_pid, 'Frankfurt', 'admin save a.M.');
  PERFORM public.admin_update_provider(v_pid,
    '{"locations": [{"address_city": "Muenchen", "is_primary": true}]}');
  IF (SELECT address_city FROM public.locations WHERE provider_id = v_pid) IS DISTINCT FROM 'München' THEN
    RAISE EXCEPTION '#1368 check failed (admin location upsert): location city not München';
  END IF;
  PERFORM pg_temp.expect_city(v_pid, 'München', 'primary location sync');
  PERFORM public.admin_update_provider(v_pid, format(
    '{"locations": [{"location_id": "%s", "address_city": "Koeln", "is_primary": true}]}',
    (SELECT location_id FROM public.locations WHERE provider_id = v_pid))::jsonb);
  PERFORM pg_temp.expect_city(v_pid, 'Köln', 'admin location update + sync');
  IF current_user <> 'service_role' THEN RAISE EXCEPTION '#1368 test: admin block not run as service_role'; END IF;
END $$;
RESET ROLE;

-- An admin user editing a listing directly from the browser (authenticated, RLS in force).
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-000000002368', 'admin-1368@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email) VALUES ('00000000-0000-0000-0000-000000002368', 'admin-1368@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000002368';
SELECT set_config('request.jwt.claims',
                  json_build_object('sub', '00000000-0000-0000-0000-000000002368', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
UPDATE public.providers SET address_city = 'Nuremberg' WHERE provider_id = '20000000-0000-0000-0000-000000001368';
RESET ROLE;
SELECT pg_temp.expect_city('20000000-0000-0000-0000-000000001368', 'Nürnberg', 'admin user direct update');

-- Trigger order: normalize runs before the /p/ address is built, on INSERT (approved import) and on an UPDATE
-- that approves and changes the city in one statement.
SET LOCAL ROLE service_role;
INSERT INTO public.providers (provider_id, provider_name, address_city, listing_type, review_status)
VALUES ('20000000-0000-0000-0000-000000006368', 'Order 1368', 'Munich', 'ummah', 'approved'),
       ('20000000-0000-0000-0000-000000007368', 'Order Two 1368', 'Ulm', 'ummah', 'pending');
UPDATE public.providers SET review_status = 'approved', address_city = 'Cologne'
 WHERE provider_id = '20000000-0000-0000-0000-000000007368';
RESET ROLE;
DO $$
BEGIN
  IF (SELECT listing_address FROM public.providers WHERE provider_id = '20000000-0000-0000-0000-000000006368')
       IS DISTINCT FROM 'order-1368-muenchen'
     OR (SELECT listing_address FROM public.providers WHERE provider_id = '20000000-0000-0000-0000-000000007368')
       IS DISTINCT FROM 'order-two-1368-koeln' THEN
    RAISE EXCEPTION '#1368 check failed (trigger order): /p/ address built from the variant spelling';
  END IF;
END $$;

-- Owner insert and update (browser role, RLS and column guards in force).
SELECT set_config('request.jwt.claims',
                  json_build_object('sub', '00000000-0000-0000-0000-000000001368', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
INSERT INTO public.providers (provider_name, address_city, listing_type, user_created_id, provider_owner_id)
VALUES ('Owner 1368', 'Frankfurt am Main', 'ummah', '00000000-0000-0000-0000-000000001368',
        '00000000-0000-0000-0000-000000001368');
RESET ROLE;
DO $$
DECLARE v_pid uuid := (SELECT provider_id FROM public.providers WHERE provider_name = 'Owner 1368');
BEGIN
  PERFORM pg_temp.expect_city(v_pid, 'Frankfurt', 'owner insert');
  PERFORM set_config('test1368.owner_pid', v_pid::text, true);
END $$;
SELECT set_config('request.jwt.claims',
                  json_build_object('sub', '00000000-0000-0000-0000-000000001368', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
UPDATE public.providers SET address_city = 'Cologne' WHERE provider_id = current_setting('test1368.owner_pid')::uuid;
INSERT INTO public.locations (provider_id, address_city, is_primary)
VALUES (current_setting('test1368.owner_pid')::uuid, 'Nuernberg', false);
RESET ROLE;
DO $$
DECLARE v_pid uuid := current_setting('test1368.owner_pid')::uuid;
BEGIN
  PERFORM pg_temp.expect_city(v_pid, 'Köln', 'owner update');
  IF (SELECT address_city FROM public.locations WHERE provider_id = v_pid) IS DISTINCT FROM 'Nürnberg' THEN
    RAISE EXCEPTION '#1368 check failed (owner location insert): city not Nürnberg';
  END IF;
END $$;
SELECT set_config('request.jwt.claims',
                  json_build_object('sub', '00000000-0000-0000-0000-000000001368', 'role', 'authenticated')::text, true);
SET LOCAL ROLE authenticated;
UPDATE public.locations SET address_city = 'Munich' WHERE provider_id = current_setting('test1368.owner_pid')::uuid;
RESET ROLE;
DO $$
BEGIN
  IF (SELECT address_city FROM public.locations WHERE provider_id = current_setting('test1368.owner_pid')::uuid)
       IS DISTINCT FROM 'München' THEN
    RAISE EXCEPTION '#1368 check failed (owner location update): city not München';
  END IF;
END $$;

-- service_role scripts (discovery/import).
SET LOCAL ROLE service_role;
INSERT INTO public.providers (provider_id, provider_name, address_city, listing_type)
VALUES ('20000000-0000-0000-0000-000000003368', 'Script 1368', 'Hanover', 'ummah'),
       ('20000000-0000-0000-0000-000000004368', 'Unknown 1368', 'Ulm', 'ummah'),
       ('20000000-0000-0000-0000-000000005368', 'Unknown 1368', 'Schwäbisch Gmünd', 'ummah');
RESET ROLE;

-- When a city is not in the mapping, it is stored unchanged.
DO $$
BEGIN
  PERFORM pg_temp.expect_city('20000000-0000-0000-0000-000000003368', 'Hannover', 'service_role insert');
  PERFORM pg_temp.expect_city('20000000-0000-0000-0000-000000004368', 'Ulm', 'unknown city');
  PERFORM pg_temp.expect_city('20000000-0000-0000-0000-000000005368', 'Schwäbisch Gmünd', 'unknown city');
  PERFORM pg_temp.import('e', 'Frankfurt (Oder)');
  PERFORM pg_temp.expect_city(pg_temp.imported('e'), 'Frankfurt (Oder)', 'other Frankfurt untouched');
  PERFORM pg_temp.import('f', NULL);
  PERFORM pg_temp.expect_city(pg_temp.imported('f'), NULL, 'null city');
END $$;

-- Owner rule: only Germany (or no country) is renamed; a US 'Hanover' or 'Munich' stays. Whitespace other than
-- plain spaces (tab, line break, non-breaking space) is trimmed for every country.
SET LOCAL ROLE service_role;
INSERT INTO public.providers (provider_id, provider_name, address_city, address_country, listing_type)
VALUES ('20000000-0000-0000-0000-000000008368', 'US 1368', 'Hanover', 'US', 'ummah'),
       ('20000000-0000-0000-0000-000000009368', 'US Two 1368', E'\tMunich ', 'US', 'ummah'),
       ('20000000-0000-0000-0000-000000010368', 'DE Word 1368', 'Munich', 'Deutschland', 'ummah'),
       ('20000000-0000-0000-0000-000000011368', 'DE Space 1368', E'\u00A0Cologne\n', 'DE', 'ummah'),
       ('20000000-0000-0000-0000-000000012368', 'Germany 1368', E'Nuremberg\r\n', ' Germany ', 'ummah'),
       ('20000000-0000-0000-0000-000000013368', 'BOM 1368', E'\uFEFFMunich\u200B', 'DE', 'ummah');
INSERT INTO public.locations (provider_id, address_city, address_country, is_primary)
VALUES ('20000000-0000-0000-0000-000000008368', 'Cologne', 'US', false);
-- A US listing moving to Germany gets the German spelling.
UPDATE public.providers SET address_country = 'DE' WHERE provider_id = '20000000-0000-0000-0000-000000008368';
RESET ROLE;
DO $$
BEGIN
  PERFORM pg_temp.expect_city('20000000-0000-0000-0000-000000009368', 'Munich', 'US city trimmed, not renamed');
  PERFORM pg_temp.expect_city('20000000-0000-0000-0000-000000010368', 'München', 'country Deutschland');
  PERFORM pg_temp.expect_city('20000000-0000-0000-0000-000000011368', 'Köln', 'non-breaking space + newline');
  PERFORM pg_temp.expect_city('20000000-0000-0000-0000-000000012368', 'Nürnberg', 'country Germany with spaces');
  PERFORM pg_temp.expect_city('20000000-0000-0000-0000-000000008368', 'Hannover', 'country changed US -> DE');
  PERFORM pg_temp.expect_city('20000000-0000-0000-0000-000000013368', 'München', 'BOM + zero-width space');
  IF (SELECT address_city FROM public.locations WHERE provider_id = '20000000-0000-0000-0000-000000008368')
       IS DISTINCT FROM 'Cologne' THEN
    RAISE EXCEPTION '#1368 check failed: US location city renamed';
  END IF;
  IF public.canonical_city('Hanover', 'US') IS DISTINCT FROM 'Hanover' THEN
    RAISE EXCEPTION '#1368 check failed: US Hanover renamed';
  END IF;
  RAISE NOTICE '#1368 city spelling checks: all passed';
END $$;

ROLLBACK;
