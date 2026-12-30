-- #1330: after all migrations, show_address is gone everywhere. LOCAL DB ONLY, read-only.
--   psql -X "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f scripts/db/test-show-address-dropped-1330.sql
-- Checks the catalog: no column on any public table, and no function body, view, materialized
-- view, policy or trigger in an app schema mentions it (a stale mention would fail at call time,
-- not at deploy time).
DO $$
DECLARE
  v_found text;
BEGIN
  SELECT string_agg(table_name, ', ') INTO v_found
  FROM information_schema.columns
  WHERE table_schema = 'public' AND column_name = 'show_address';
  IF v_found IS NOT NULL THEN
    RAISE EXCEPTION '#1330 check failed: show_address column still on %', v_found;
  END IF;

  SELECT string_agg(n.nspname || '.' || p.proname, ', ') INTO v_found
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public'
    AND p.prosrc ILIKE '%show_address%'
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e');
  IF v_found IS NOT NULL THEN
    RAISE EXCEPTION '#1330 check failed: function body mentions show_address: %', v_found;
  END IF;

  SELECT string_agg(schemaname || '.' || viewname, ', ') INTO v_found
  FROM pg_views
  WHERE schemaname = 'public' AND definition ILIKE '%show_address%';
  IF v_found IS NOT NULL THEN
    RAISE EXCEPTION '#1330 check failed: view mentions show_address: %', v_found;
  END IF;

  SELECT string_agg(schemaname || '.' || matviewname, ', ') INTO v_found
  FROM pg_matviews
  WHERE schemaname = 'public' AND definition ILIKE '%show_address%';
  IF v_found IS NOT NULL THEN
    RAISE EXCEPTION '#1330 check failed: materialized view mentions show_address: %', v_found;
  END IF;

  SELECT string_agg(tablename || '.' || policyname, ', ') INTO v_found
  FROM pg_policies
  WHERE schemaname = 'public'
    AND (COALESCE(qual, '') ILIKE '%show_address%' OR COALESCE(with_check, '') ILIKE '%show_address%');
  IF v_found IS NOT NULL THEN
    RAISE EXCEPTION '#1330 check failed: policy mentions show_address: %', v_found;
  END IF;

  SELECT string_agg(c.relname || '.' || t.tgname, ', ') INTO v_found
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND NOT t.tgisinternal
    AND pg_get_triggerdef(t.oid) ILIKE '%show_address%';
  IF v_found IS NOT NULL THEN
    RAISE EXCEPTION '#1330 check failed: trigger mentions show_address: %', v_found;
  END IF;

  RAISE NOTICE '#1330 show_address dropped: all checks passed';
END $$;
