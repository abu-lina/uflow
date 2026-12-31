-- #1276: readable listing addresses (part 1 of #921). LOCAL DB ONLY, always rolls back.
-- Re-applies migration 175 and runs the backfill inside the transaction.
-- Run only through `npm run db:test` (scripts/db/run-all.sh): it anchors DB_URL to a local host, rejects any query
-- string and unsets PGHOSTADDR/PGHOST/PGSERVICE. The SQL guard below cannot see a hostaddr= override on its own.
-- Concurrent approvals need two sessions: scripts/db/race-listing-address-1276.sh.
\set ON_ERROR_STOP on

-- Refuse anything but the local stack (same check as the 1072 test).
SELECT (:'HOST' IN ('127.0.0.1', 'localhost', '::1') OR :'HOST' LIKE '/%')
       AND coalesce(inet_server_addr() <<= ANY (ARRAY['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12',
                                                     '192.168.0.0/16', '::1/128']::inet[]), true)
       AS is_local_db \gset
\if :is_local_db
\else
  DO $$ BEGIN RAISE EXCEPTION '#1276 test refused: not a local DB (loopback host required)'; END $$;
\endif

BEGIN;

-- Backfill fixtures: approved rows that exist before the migration (no address yet). On a DB where 175 is already
-- applied (CI), the assign triggers are disabled for these inserts so they look like pre-migration rows.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.providers'::regclass
                                        AND tgname = 'providers_listing_address_insert') THEN
    ALTER TABLE public.providers DISABLE TRIGGER providers_listing_address_insert;
    ALTER TABLE public.providers DISABLE TRIGGER providers_listing_address;
  END IF;
END $$;
INSERT INTO public.providers (provider_id, provider_name, address_city, listing_type, review_status, created_at,
                              updated_at)
VALUES ('20000000-0000-0000-0000-000000001276', 'Backfill Döner', 'Köln', 'food', 'approved',
        '2020-01-01', '2021-01-01'),
       ('20000000-0000-0000-0000-000000002276', 'Backfill Döner', 'Köln', 'food', 'approved',
        '2020-01-02', '2021-01-02'),
       ('20000000-0000-0000-0000-000000003276', 'Backfill Pending', 'Köln', 'food', 'pending',
        '2020-01-03', '2021-01-03');
-- Flush deferred trigger events from the fixtures; ALTER TABLE refuses to run with events pending.
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.providers'::regclass
                                        AND tgname = 'providers_listing_address_insert') THEN
    ALTER TABLE public.providers ENABLE TRIGGER providers_listing_address_insert;
    ALTER TABLE public.providers ENABLE TRIGGER providers_listing_address;
  END IF;
END $$;
CREATE TEMP TABLE before_backfill AS SELECT provider_id, updated_at FROM public.providers;

-- Re-running migration 175 on a migrated DB must not error (it is hand-applied on UAT and prod).
-- 175 has its own BEGIN/COMMIT; it is loaded without those two lines so it stays inside this rolled-back
-- transaction (the shared local stack must not be migrated by a test). Works from the repo root or scripts/db.
\set m175 `f=supabase/migrations/175_issue1276_listing_address.sql; [ -f "$f" ] || f=../../$f; grep -c '^BEGIN;$' "$f" | grep -qx 1 && grep -c '^COMMIT;$' "$f" | grep -qx 1 && sed -e '/^BEGIN;$/d' -e '/^COMMIT;$/d' "$f"`
SELECT length(:'m175') > 1000 AS m175_loaded \gset
\if :m175_loaded
\else
  DO $$ BEGIN RAISE EXCEPTION '#1276 test: could not load migration 175 (needs exactly one BEGIN; and one COMMIT; line)'; END $$;
\endif
:m175
:m175

-- When the backfill runs, every approved listing has an address, updated_at is unchanged, a rerun changes 0 rows.
\ir backfill-1276-listing-address.sql
DO $$
DECLARE v_hist int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.providers WHERE review_status = 'approved' AND listing_address IS NULL) THEN
    RAISE EXCEPTION '#1276 backfill: an approved listing has no address';
  END IF;
  IF (SELECT listing_address FROM public.providers WHERE provider_id = '20000000-0000-0000-0000-000000001276')
       IS DISTINCT FROM 'backfill-doener-koeln'
     OR (SELECT listing_address FROM public.providers WHERE provider_id = '20000000-0000-0000-0000-000000002276')
       IS DISTINCT FROM 'backfill-doener-koeln-2' THEN
    RAISE EXCEPTION '#1276 backfill: creation order suffixes wrong';
  END IF;
  IF (SELECT listing_address FROM public.providers WHERE provider_id = '20000000-0000-0000-0000-000000003276')
       IS NOT NULL THEN
    RAISE EXCEPTION '#1276 backfill: a pending listing got an address';
  END IF;
  IF EXISTS (SELECT 1 FROM public.providers p JOIN before_backfill b USING (provider_id)
              WHERE p.updated_at IS DISTINCT FROM b.updated_at) THEN
    RAISE EXCEPTION '#1276 backfill: updated_at changed';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.providers'::regclass AND tgenabled = 'D') THEN
    RAISE EXCEPTION '#1276 backfill: updated_at triggers left disabled';
  END IF;
  SELECT count(*) INTO v_hist FROM public.listing_address_history;
  CREATE TEMP TABLE after_first AS SELECT provider_id, listing_address, updated_at FROM public.providers;
  PERFORM set_config('test1276.hist', v_hist::text, true);
END $$;
\ir backfill-1276-listing-address.sql
DO $$
BEGIN
  IF (SELECT count(*) FROM public.listing_address_history) <> current_setting('test1276.hist')::int
     OR EXISTS (SELECT 1 FROM public.providers p JOIN after_first a USING (provider_id)
                 WHERE (p.listing_address, p.updated_at) IS DISTINCT FROM (a.listing_address, a.updated_at)) THEN
    RAISE EXCEPTION '#1276 backfill: second run changed rows';
  END IF;
  RAISE NOTICE '#1276 backfill checks: all passed';
END $$;

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-0000-0000-000000001276', 'owner-1276@example.com'),
  ('00000000-0000-0000-0000-000000002276', 'other-1276@example.com'),
  ('00000000-0000-0000-0000-000000003276', 'admin-1276@example.com'),
  ('00000000-0000-0000-0000-000000004276', 'mod-1276@example.com')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.users (user_id, email)
VALUES ('00000000-0000-0000-0000-000000001276', 'owner-1276@example.com'),
       ('00000000-0000-0000-0000-000000002276', 'other-1276@example.com'),
       ('00000000-0000-0000-0000-000000003276', 'admin-1276@example.com'),
       ('00000000-0000-0000-0000-000000004276', 'mod-1276@example.com')
ON CONFLICT (user_id) DO NOTHING;
UPDATE public.users SET role = 'admin' WHERE user_id = '00000000-0000-0000-0000-000000003276';
UPDATE public.users SET role = 'moderator' WHERE user_id = '00000000-0000-0000-0000-000000004276';

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  PERFORM set_config('role', 'authenticated', true);
END $f$;

CREATE FUNCTION pg_temp.as_anon() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  PERFORM set_config('role', 'anon', true);
END $f$;

CREATE FUNCTION pg_temp.as_postgres() RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  PERFORM set_config('request.jwt.claims', '', true);
  PERFORM set_config('role', 'postgres', true);
END $f$;

-- Expect the statement to fail with this SQLSTATE.
CREATE FUNCTION pg_temp.expect_error(p_sql text, p_state text) RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> p_state THEN
      RAISE EXCEPTION '#1276 check failed: expected %, got % (%): %', p_state, SQLSTATE, SQLERRM, p_sql;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION '#1276 check failed: not refused (expected %): %', p_state, p_sql;
END $f$;

CREATE FUNCTION pg_temp.expect_rows(p_sql text, p_rows int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_rows int;
BEGIN
  EXECUTE p_sql;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> p_rows THEN
    RAISE EXCEPTION '#1276 check failed: expected % row(s), got %: %', p_rows, v_rows, p_sql;
  END IF;
END $f$;

-- Current address of a listing, read as postgres.
CREATE FUNCTION pg_temp.addr(p_pid uuid) RETURNS text LANGUAGE sql AS $f$
  SELECT listing_address FROM public.providers WHERE provider_id = p_pid
$f$;

CREATE FUNCTION pg_temp.expect_addr(p_pid uuid, p_expected text, p_label text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text := pg_temp.addr(p_pid);
BEGIN
  IF v IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION '#1276 check failed (%): expected address %, got %', p_label, p_expected, v;
  END IF;
END $f$;

-- A pending listing owned by the owner fixture.
CREATE FUNCTION pg_temp.pending(p_pid uuid, p_name text, p_city text, p_type text DEFAULT 'ummah')
RETURNS void LANGUAGE sql AS $f$
  INSERT INTO public.providers (provider_id, provider_name, address_city, listing_type, user_created_id,
                                provider_owner_id)
  VALUES (p_pid, p_name, p_city, p_type::public.listing_type_enum, '00000000-0000-0000-0000-000000001276',
          '00000000-0000-0000-0000-000000001276')
$f$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO anon, authenticated, service_role;

-- When an admin or moderator approves a listing, it gets <name>-<city>, and -2, -3 for repeats.
DO $$
DECLARE
  v_admin constant uuid := '00000000-0000-0000-0000-000000003276';
  v_mod constant uuid := '00000000-0000-0000-0000-000000004276';
BEGIN
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000001', 'Antep Sofrası', 'Stuttgart');
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000002', 'Antep Sofrası', 'Stuttgart');
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000003', 'Antep Sofrası', 'Stuttgart');
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000004', 'Tafel Stuttgart', 'Stuttgart');
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000005', 'Bäckerei Größe', 'München');
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000006', 'Çiğ Köfte Şahin', 'Köln');
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000007', 'Café Élysée', 'Berlin');
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000008', 'Stuttgarter Grill', 'Stuttgart');
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000009', 'Döner', NULL);
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000010', 'Stuttgart', 'Stuttgart');
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000011', 'Imbiss', '  ');

  -- Admin via the review RPC (service role, as every app caller does).
  PERFORM set_config('role', 'service_role', true);
  PERFORM public.admin_review_provider('30000000-0000-0000-0000-000000000001', 'approved', NULL, v_admin);
  -- Moderator via the review RPC.
  PERFORM public.admin_review_provider('30000000-0000-0000-0000-000000000002', 'approved', NULL, v_mod);
  -- Moderator in a browser session, direct UPDATE (RLS lets moderators update; 166 lets them set review_status).
  PERFORM pg_temp.as_user(v_mod);
  PERFORM pg_temp.expect_rows('UPDATE public.providers SET review_status = ''approved'' '
                              'WHERE provider_id = ''30000000-0000-0000-0000-000000000003''', 1);
  -- Admin in a browser session, direct UPDATE.
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_rows('UPDATE public.providers SET review_status = ''approved'' '
                              'WHERE provider_id::text LIKE ''30000000-0000-0000-0000-0000000000%'' '
                              'AND review_status = ''pending''', 8);
  PERFORM pg_temp.as_postgres();

  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000001', 'antep-sofrasi-stuttgart', 'admin RPC');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000002', 'antep-sofrasi-stuttgart-2', 'mod RPC');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000003', 'antep-sofrasi-stuttgart-3', 'mod UPDATE');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000004', 'tafel-stuttgart', 'name ends with city');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000005', 'baeckerei-groesse-muenchen', 'German letters');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000006', 'cig-koefte-sahin-koeln', 'Turkish letters');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000007', 'cafe-elysee-berlin', 'accents');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000008', 'stuttgarter-grill-stuttgart',
                              'city only as a whole word');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000009', 'doener', 'no city');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000010', 'stuttgart', 'name equals city');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000011', 'imbiss', 'blank city');

  -- Admin edit RPC setting review_status (service role) assigns too.
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000014', 'Edit Approve', 'Berlin');
  PERFORM set_config('role', 'service_role', true);
  PERFORM public.admin_update_provider('30000000-0000-0000-0000-000000000014',
                                       '{"providers": {"review_status": "approved"}}'::jsonb);
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000014', 'edit-approve-berlin', 'admin_update_provider');

  -- Re-approval after needs_revision keeps the address.
  UPDATE public.providers SET review_status = 'needs_revision' WHERE provider_id = '30000000-0000-0000-0000-000000000004';
  UPDATE public.providers SET review_status = 'approved' WHERE provider_id = '30000000-0000-0000-0000-000000000004';
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000004', 'tafel-stuttgart', 're-approval');

  -- An import inserting an approved row directly gets an address too.
  INSERT INTO public.providers (provider_id, provider_name, address_city, listing_type, review_status)
  VALUES ('30000000-0000-0000-0000-000000000012', 'Antep Sofrası', 'Stuttgart', 'food', 'approved');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000012', 'antep-sofrasi-stuttgart-4', 'approved insert');

  -- Pending listings get no address.
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000013', 'Still Pending', 'Berlin');
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000013', NULL, 'pending');
  RAISE NOTICE '#1276 approval checks: all passed';
END $$;

-- When a name has no Latin letters, punctuation only or emoji, the address is never empty and never ID-shaped.
DO $$
DECLARE
  v_pid uuid;
  v_case record;
  v text;
BEGIN
  FOR v_case IN SELECT * FROM (VALUES
    ('40000000-0000-0000-0000-00000000a001'::uuid, 'مطعم الشام', 'Berlin', '40000000-berlin'),
    ('41000000-0000-0000-0000-00000000a002'::uuid, '!!! ??? ...', 'Berlin', '41000000-berlin'),
    ('42000000-0000-0000-0000-00000000a003'::uuid, '🍕🍕🥙', 'Berlin', '42000000-berlin'),
    ('43000000-0000-0000-0000-00000000a004'::uuid, 'Ресторан', NULL, '43000000'),
    ('44000000-0000-0000-0000-00000000a005'::uuid, '3f2a1b4c-0000-4000-8000-1234567890ab', NULL, '44000000'),
    ('45000000-0000-0000-0000-00000000a006'::uuid, repeat('Sehr Langer Name ', 20), 'Berlin', NULL),
    -- Decomposed (NFD) letters, as macOS/iOS input often arrives, fold the same as composed ones.
    ('47000000-0000-0000-0000-00000000a008'::uuid, normalize('Döner Größe', NFD), normalize('Köln', NFD),
     'doener-groesse-koeln'),
    -- Name and city that together look like an ID.
    ('48000000-0000-0000-0000-00000000a009'::uuid, '3f2a1b4c 0000 4000 8000', '1234567890ab', NULL),
    -- Digits alone do not count as letters: short ID + city.
    ('49000000-0000-0000-0000-00000000a010'::uuid, 'مطعم 24', 'Berlin', '49000000-berlin'),
    -- Short ID + city would be ID-shaped: the city is dropped.
    ('4a000000-0000-0000-0000-00000000a011'::uuid, 'مطعم', 'cafe babe dead beefcafebabe', '4a000000'),
    -- City anywhere in the name as a whole word is not repeated (owner decision 2026-12-26).
    ('4b000000-0000-0000-0000-00000000a012'::uuid, 'Stuttgart Kebab', 'Stuttgart', 'stuttgart-kebab'),
    ('4c000000-0000-0000-0000-00000000a013'::uuid, 'Kebab Bad Cannstatt Mitte', 'Bad Cannstatt',
     'kebab-bad-cannstatt-mitte'),
    -- Upper-case and compatibility letters are mapped explicitly, not left to lower() and the locale.
    ('4d000000-0000-0000-0000-00000000a014'::uuid, 'Œuvre', 'Paris', 'oeuvre-paris'),
    ('4e000000-0000-0000-0000-00000000a015'::uuid, 'ﬁsch', 'Kiel', 'fisch-kiel'),
    ('4f000000-0000-0000-0000-00000000a016'::uuid, 'Ðakovo Grill', 'Đakovo', 'dakovo-grill'),
    ('50000000-0000-0000-0000-00000000a017'::uuid, 'ÆBLE ØL ẞTRASSE', 'Århus', 'aeble-ol-sstrasse-arhus'),
    ('51000000-0000-0000-0000-00000000a018'::uuid, 'Ｔａｆｅｌ　Ｄöner', 'Ｂｅｒｌｉｎ', 'tafel-doener-berlin')
  ) AS t(pid, name, city, expected) LOOP
    PERFORM pg_temp.pending(v_case.pid, v_case.name, v_case.city);
    UPDATE public.providers SET review_status = 'approved' WHERE provider_id = v_case.pid;
    v := pg_temp.addr(v_case.pid);
    IF v IS NULL OR v = '' OR v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR v !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(v) > 100 THEN
      RAISE EXCEPTION '#1276 check failed: name % gave address %', v_case.name, v;
    END IF;
    IF v_case.expected IS NOT NULL AND v <> v_case.expected THEN
      RAISE EXCEPTION '#1276 check failed: name % gave %, expected %', v_case.name, v, v_case.expected;
    END IF;
  END LOOP;
  -- The long name, approved twice, still fits with its suffix.
  PERFORM pg_temp.pending('46000000-0000-0000-0000-00000000a007', repeat('Sehr Langer Name ', 20), 'Berlin');
  UPDATE public.providers SET review_status = 'approved' WHERE provider_id = '46000000-0000-0000-0000-00000000a007';
  v := pg_temp.addr('46000000-0000-0000-0000-00000000a007');
  IF v !~ '-2$' OR length(v) > 100 OR v !~ '^[a-z0-9]+(-[a-z0-9]+)*$' THEN
    RAISE EXCEPTION '#1276 check failed: long repeat gave %', v;
  END IF;
  RAISE NOTICE '#1276 hostile name checks: all passed';
END $$;

-- Fixture: an approved listing without an address yet, as before the backfill.
-- Replica mode skips ordinary triggers for this one insert (ALTER TABLE is refused with trigger events pending).
SET LOCAL session_replication_role = replica;
INSERT INTO public.providers (provider_id, provider_name, address_city, listing_type, review_status,
                              user_created_id, provider_owner_id)
VALUES ('30000000-0000-0000-0000-000000000030', 'Vor Backfill', 'Berlin', 'ummah', 'approved',
        '00000000-0000-0000-0000-000000001276', '00000000-0000-0000-0000-000000001276');
SET LOCAL session_replication_role = origin;

-- When the owner renames the listing, the address stays the same.
DO $$
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-000000001276');
  PERFORM pg_temp.expect_rows('UPDATE public.providers SET provider_name = ''Antep Sofrası Neu'', '
                              'address_city = ''Esslingen'' '
                              'WHERE provider_id = ''30000000-0000-0000-0000-000000000001''', 1);
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000001', 'antep-sofrasi-stuttgart', 'owner rename');

  -- An approved listing without an address yet (before the backfill): an owner edit must not pick the address.
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-000000001276');
  PERFORM pg_temp.expect_rows('UPDATE public.providers SET provider_name = ''Official Mecca Store'' '
                              'WHERE provider_id = ''30000000-0000-0000-0000-000000000030''', 1);
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000030', NULL, 'owner edit before backfill');
  IF EXISTS (SELECT 1 FROM public.listing_address_history WHERE address LIKE 'official-mecca-store%') THEN
    RAISE EXCEPTION '#1276 check failed: owner edit reserved an address';
  END IF;
  RAISE NOTICE '#1276 rename checks: all passed';
END $$;

-- When an admin changes the address, the old one is kept in the history and still resolves to this listing.
-- When an admin tries an address any listing has ever used (including this one before), it is refused.
DO $$
DECLARE
  v_admin constant uuid := '00000000-0000-0000-0000-000000003276';
  v_pid constant uuid := '30000000-0000-0000-0000-000000000005';
  r record;
BEGIN
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET listing_address = ''baeckerei-groesse'' WHERE provider_id = %L', v_pid), 1);
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect_addr(v_pid, 'baeckerei-groesse', 'admin change');
  IF NOT EXISTS (SELECT 1 FROM public.listing_address_history
                  WHERE address = 'baeckerei-groesse-muenchen' AND provider_id = v_pid) THEN
    RAISE EXCEPTION '#1276 check failed: old address not in history';
  END IF;
  PERFORM pg_temp.as_anon();
  SELECT * INTO r FROM public.resolve_listing_address('baeckerei-groesse-muenchen');
  IF r.provider_id IS DISTINCT FROM v_pid OR r.listing_address IS DISTINCT FROM 'baeckerei-groesse' THEN
    RAISE EXCEPTION '#1276 check failed: old address resolves to % / %', r.provider_id, r.listing_address;
  END IF;

  PERFORM pg_temp.as_user(v_admin);
  -- Back to this listing's own earlier address.
  PERFORM pg_temp.expect_error(format(
    'UPDATE public.providers SET listing_address = ''baeckerei-groesse-muenchen'' WHERE provider_id = %L', v_pid),
    '23505');
  -- Another listing's current and old addresses.
  PERFORM pg_temp.expect_error(format(
    'UPDATE public.providers SET listing_address = ''tafel-stuttgart'' WHERE provider_id = %L', v_pid), '23505');
  PERFORM pg_temp.expect_error(format(
    'UPDATE public.providers SET listing_address = ''backfill-doener-koeln'' WHERE provider_id = %L', v_pid), '23505');
  -- Bad shapes: empty, NULL once set, upper case, spaces, UUID-shaped, too long.
  PERFORM pg_temp.expect_error(format(
    'UPDATE public.providers SET listing_address = '''' WHERE provider_id = %L', v_pid), '23514');
  PERFORM pg_temp.expect_error(format(
    'UPDATE public.providers SET listing_address = NULL WHERE provider_id = %L', v_pid), '23514');
  PERFORM pg_temp.expect_error(format(
    'UPDATE public.providers SET listing_address = ''Baeckerei'' WHERE provider_id = %L', v_pid), '23514');
  PERFORM pg_temp.expect_error(format(
    'UPDATE public.providers SET listing_address = ''a b'' WHERE provider_id = %L', v_pid), '23514');
  PERFORM pg_temp.expect_error(format(
    'UPDATE public.providers SET listing_address = %L WHERE provider_id = %L', v_pid::text, v_pid), '23514');
  PERFORM pg_temp.expect_error(format(
    'UPDATE public.providers SET listing_address = %L WHERE provider_id = %L', repeat('a', 101), v_pid), '23514');

  -- Admin may set an address before approval; approval keeps it.
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000020', 'Vorab', 'Berlin');
  PERFORM pg_temp.as_user(v_admin);
  PERFORM pg_temp.expect_rows(
    'UPDATE public.providers SET listing_address = ''vorab-gewaehlt'' '
    'WHERE provider_id = ''30000000-0000-0000-0000-000000000020''', 1);
  PERFORM pg_temp.expect_rows(
    'UPDATE public.providers SET review_status = ''approved'' '
    'WHERE provider_id = ''30000000-0000-0000-0000-000000000020''', 1);
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000020', 'vorab-gewaehlt', 'admin set before approval');
  RAISE NOTICE '#1276 admin change checks: all passed';
END $$;

-- When an owner, another user or a moderator tries to set or change the address (direct API, UPDATE or INSERT),
-- it is refused (42501). Re-sending the unchanged value in an owner's normal edit still works.
DO $$
DECLARE
  v_owner constant uuid := '00000000-0000-0000-0000-000000001276';
  v_other constant uuid := '00000000-0000-0000-0000-000000002276';
  v_mod constant uuid := '00000000-0000-0000-0000-000000004276';
  v_pid constant uuid := '30000000-0000-0000-0000-000000000004';  -- owned, approved, 'tafel-stuttgart'
  v_pending constant uuid := '30000000-0000-0000-0000-000000000013';  -- owned, pending, no address
  v_uid uuid;
  v_sql text;
BEGIN
  FOREACH v_uid IN ARRAY ARRAY[v_owner, v_mod] LOOP
    PERFORM pg_temp.as_user(v_uid);
    FOREACH v_sql IN ARRAY ARRAY[
      format('UPDATE public.providers SET listing_address = ''mein-name'' WHERE provider_id = %L', v_pid),
      format('UPDATE public.providers SET listing_address = NULL WHERE provider_id = %L', v_pid),
      format('UPDATE public.providers SET listing_address = ''mein-name'' WHERE provider_id = %L', v_pending),
      format('INSERT INTO public.providers (provider_name, listing_type, user_created_id, provider_owner_id, '
             'listing_address) VALUES (''Neu 1276'', ''food'', %L, %L, ''neu-1276'')', v_owner, v_owner)
    ] LOOP
      PERFORM pg_temp.expect_error(v_sql, '42501');
    END LOOP;
  END LOOP;

  -- Another signed-in user: RLS hides the row, so the update touches nothing; the insert is refused.
  PERFORM pg_temp.as_user(v_other);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET listing_address = ''fremd'' WHERE provider_id = %L', v_pid), 0);
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.providers (provider_name, listing_type, user_created_id, provider_owner_id, '
    'listing_address) VALUES (''Fremd 1276'', ''food'', %L, %L, ''fremd-1276'')', v_other, v_other), '42501');

  -- Anon: insert naming the column is refused.
  PERFORM pg_temp.as_anon();
  PERFORM pg_temp.expect_error(
    'INSERT INTO public.providers (provider_name, listing_type, listing_address) '
    'VALUES (''Anon 1276'', ''food'', ''anon-1276'')', '42501');

  -- Hostile JWT metadata does not make the owner an admin.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated',
    'user_metadata', json_build_object('role', 'admin'), 'app_metadata', json_build_object('role', 'admin'))::text, true);
  PERFORM set_config('role', 'authenticated', true);
  PERFORM pg_temp.expect_error(format(
    'UPDATE public.providers SET listing_address = ''mein-name'' WHERE provider_id = %L', v_pid), '42501');

  -- Owner full-row edit re-sending the unchanged stored value (and NULL on a pending row) passes.
  PERFORM pg_temp.as_user(v_owner);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_name = ''Tafel Stuttgart e.V.'', listing_address = ''tafel-stuttgart'' '
    'WHERE provider_id = %L', v_pid), 1);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET provider_name = ''Still Pending b'', listing_address = NULL '
    'WHERE provider_id = %L', v_pending), 1);
  -- Plain owner insert (no address) and one sending NULL pass.
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_name, listing_type, user_created_id, provider_owner_id) '
    'VALUES (''Plain 1276'', ''food'', %L, %L)', v_owner, v_owner), 1);
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_name, listing_type, user_created_id, provider_owner_id, listing_address) '
    'VALUES (''Null 1276'', ''food'', %L, %L, NULL)', v_owner, v_owner), 1);

  -- Owner upsert sending NULL on a pending row passes; any non-NULL address on insert is refused, also the
  -- unchanged stored value (stricter INSERT guard, foreman 2026-12-26). The UPDATE re-send above still passes.
  -- Browsers cannot name provider_id today (170); a stand-in grant, rolled back, lets the upsert reach the guard.
  PERFORM pg_temp.as_postgres();
  GRANT INSERT (provider_id) ON public.providers TO authenticated;
  PERFORM pg_temp.as_user(v_owner);
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id, '
    'listing_address) VALUES (%L, ''Tafel Stuttgart'', ''ummah'', %L, %L, ''tafel-stuttgart'') '
    'ON CONFLICT (provider_id) DO UPDATE SET provider_name = EXCLUDED.provider_name, '
    'listing_address = EXCLUDED.listing_address', v_pid, v_owner, v_owner), '42501');
  PERFORM pg_temp.expect_rows(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id, '
    'listing_address) VALUES (%L, ''Still Pending c'', ''ummah'', %L, %L, NULL) '
    'ON CONFLICT (provider_id) DO UPDATE SET provider_name = EXCLUDED.provider_name, '
    'listing_address = EXCLUDED.listing_address', v_pending, v_owner, v_owner), 1);
  PERFORM pg_temp.expect_error(format(
    'INSERT INTO public.providers (provider_id, provider_name, listing_type, user_created_id, provider_owner_id, '
    'listing_address) VALUES (%L, ''Tafel'', ''ummah'', %L, %L, ''tafel-neu'') '
    'ON CONFLICT (provider_id) DO UPDATE SET listing_address = EXCLUDED.listing_address', v_pid, v_owner, v_owner),
    '42501');
  PERFORM pg_temp.as_postgres();
  REVOKE INSERT (provider_id) ON public.providers FROM authenticated;

  -- admin_update_provider ignores a listing_address key, absent or null.
  PERFORM set_config('role', 'service_role', true);
  PERFORM public.admin_update_provider(v_pid, '{"providers": {"provider_name": "Tafel A"}}'::jsonb);
  PERFORM public.admin_update_provider(v_pid, '{"providers": {"provider_name": "Tafel B", "listing_address": null}}'::jsonb);
  PERFORM public.admin_update_provider(v_pid, '{"providers": {"provider_name": "Tafel C", "listing_address": "gekapert"}}'::jsonb);
  PERFORM pg_temp.as_postgres();
  PERFORM pg_temp.expect_addr(v_pid, 'tafel-stuttgart', 'admin_update_provider payload');
  IF (SELECT provider_name FROM public.providers WHERE provider_id = v_pid) <> 'Tafel C' THEN
    RAISE EXCEPTION '#1276 check failed: admin_update_provider edits did not land';
  END IF;

  -- Service role (admin routes) may change it.
  PERFORM set_config('role', 'service_role', true);
  PERFORM pg_temp.expect_rows(format(
    'UPDATE public.providers SET listing_address = ''tafel-stuttgart-ev'' WHERE provider_id = %L', v_pid), 1);
  PERFORM pg_temp.as_postgres();
  RAISE NOTICE '#1276 guard checks: all passed';
END $$;

-- When a listing is deleted, its addresses stay reserved; a new listing with the same name and city gets a new suffix.
DO $$
BEGIN
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-000000001276');
  PERFORM pg_temp.expect_rows(
    'DELETE FROM public.providers WHERE provider_id = ''30000000-0000-0000-0000-000000000007''', 1);
  PERFORM pg_temp.as_postgres();
  IF NOT EXISTS (SELECT 1 FROM public.listing_address_history WHERE address = 'cafe-elysee-berlin') THEN
    RAISE EXCEPTION '#1276 check failed: deleted listing address not reserved';
  END IF;
  PERFORM pg_temp.pending('30000000-0000-0000-0000-000000000021', 'Café Élysée', 'Berlin');
  UPDATE public.providers SET review_status = 'approved' WHERE provider_id = '30000000-0000-0000-0000-000000000021';
  PERFORM pg_temp.expect_addr('30000000-0000-0000-0000-000000000021', 'cafe-elysee-berlin-2', 'after delete');
  -- The deleted listing's address resolves to nothing.
  PERFORM pg_temp.as_anon();
  IF EXISTS (SELECT 1 FROM public.resolve_listing_address('cafe-elysee-berlin')) THEN
    RAISE EXCEPTION '#1276 check failed: deleted listing address still resolves';
  END IF;
  PERFORM pg_temp.as_postgres();
  RAISE NOTICE '#1276 delete checks: all passed';
END $$;

-- When I resolve an address or ID as an anonymous visitor, I get the current address only for visible (approved)
-- listings; nothing for hidden ones. Anonymous users cannot read the history table.
DO $$
DECLARE
  v_pid constant uuid := '30000000-0000-0000-0000-000000000006';
  r record;
  v_status text;
BEGIN
  PERFORM pg_temp.as_anon();
  SELECT * INTO r FROM public.resolve_listing_address('cig-koefte-sahin-koeln');
  IF r.provider_id IS DISTINCT FROM v_pid OR r.listing_address IS DISTINCT FROM 'cig-koefte-sahin-koeln' THEN
    RAISE EXCEPTION '#1276 check failed: anon resolve by address';
  END IF;
  SELECT * INTO r FROM public.resolve_listing_address(v_pid::text);
  IF r.listing_address IS DISTINCT FROM 'cig-koefte-sahin-koeln' THEN
    RAISE EXCEPTION '#1276 check failed: anon resolve by id';
  END IF;
  -- Upper-case address and id work the same.
  SELECT * INTO r FROM public.resolve_listing_address('Cig-Koefte-Sahin-Koeln');
  IF r.listing_address IS DISTINCT FROM 'cig-koefte-sahin-koeln' THEN
    RAISE EXCEPTION '#1276 check failed: anon resolve by upper-case address';
  END IF;
  SELECT * INTO r FROM public.resolve_listing_address(upper(v_pid::text));
  IF r.listing_address IS DISTINCT FROM 'cig-koefte-sahin-koeln' THEN
    RAISE EXCEPTION '#1276 check failed: anon resolve by upper-case id';
  END IF;

  -- Hidden: every non-approved status, by address and by id; unknown and junk keys.
  FOREACH v_status IN ARRAY ARRAY['pending', 'rejected', 'needs_revision', 'removed_by_owner'] LOOP
    PERFORM pg_temp.as_postgres();
    EXECUTE format('UPDATE public.providers SET review_status = %L WHERE provider_id = %L', v_status, v_pid);
    PERFORM pg_temp.as_anon();
    IF EXISTS (SELECT 1 FROM public.resolve_listing_address('cig-koefte-sahin-koeln'))
       OR EXISTS (SELECT 1 FROM public.resolve_listing_address(v_pid::text)) THEN
      RAISE EXCEPTION '#1276 check failed: % listing resolves for anon', v_status;
    END IF;
    -- Hidden also for the owner and other signed-in users.
    PERFORM pg_temp.as_user('00000000-0000-0000-0000-000000002276');
    IF EXISTS (SELECT 1 FROM public.resolve_listing_address('cig-koefte-sahin-koeln')) THEN
      RAISE EXCEPTION '#1276 check failed: % listing resolves for a signed-in user', v_status;
    END IF;
  END LOOP;
  PERFORM pg_temp.as_anon();
  IF EXISTS (SELECT 1 FROM public.resolve_listing_address('gibt-es-nicht'))
     OR EXISTS (SELECT 1 FROM public.resolve_listing_address(''))
     OR EXISTS (SELECT 1 FROM public.resolve_listing_address(NULL))
     OR EXISTS (SELECT 1 FROM public.resolve_listing_address('30000000-0000-0000-0000-000000000013'))
     OR EXISTS (SELECT 1 FROM public.resolve_listing_address('''; DROP TABLE x; --')) THEN
    RAISE EXCEPTION '#1276 check failed: unknown or pending key resolves';
  END IF;

  -- History table: no read or write for anon or authenticated.
  PERFORM pg_temp.expect_error('SELECT * FROM public.listing_address_history', '42501');
  PERFORM pg_temp.expect_error('INSERT INTO public.listing_address_history (address) VALUES (''x'')', '42501');
  PERFORM pg_temp.as_user('00000000-0000-0000-0000-000000003276');
  PERFORM pg_temp.expect_error('SELECT * FROM public.listing_address_history', '42501');
  PERFORM pg_temp.expect_error('DELETE FROM public.listing_address_history', '42501');
  PERFORM pg_temp.as_postgres();

  -- Function grants: resolver for anon/authenticated; trigger and helper functions for nobody.
  IF NOT has_function_privilege('anon', 'public.resolve_listing_address(text)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.resolve_listing_address(text)', 'EXECUTE') THEN
    RAISE EXCEPTION '#1276 check failed: resolver not executable by anon/authenticated';
  END IF;
  IF has_function_privilege('anon', 'public.guard_providers_listing_address()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.guard_providers_listing_address()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.providers_assign_listing_address()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.providers_assign_listing_address()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.listing_address_base(text,text,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.listing_address_base(text,text,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '#1276 check failed: an internal function is executable by anon/authenticated';
  END IF;
  -- Definer functions pin search_path.
  IF EXISTS (SELECT 1 FROM pg_proc
              WHERE oid IN ('public.resolve_listing_address(text)'::regprocedure,
                            'public.guard_providers_listing_address()'::regprocedure,
                            'public.providers_assign_listing_address()'::regprocedure)
                AND (NOT prosecdef OR NOT coalesce(proconfig, '{}') @> ARRAY['search_path=public, pg_temp'])) THEN
    RAISE EXCEPTION '#1276 check failed: definer function without SECURITY DEFINER or pinned search_path';
  END IF;
  RAISE NOTICE '#1276 resolve checks: all passed';
END $$;

ROLLBACK;
