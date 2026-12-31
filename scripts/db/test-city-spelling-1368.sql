-- #1368: one city spelling (the city picker's) on every write of providers/locations.address_city.
-- LOCAL DB ONLY, always rolls back. Re-applies migration 181 inside the transaction.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-city-spelling-1368.sql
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
:m181
:m181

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
END $$;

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
  RAISE NOTICE '#1368 city spelling checks: all passed';
END $$;

ROLLBACK;
