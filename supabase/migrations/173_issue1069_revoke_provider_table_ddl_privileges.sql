-- #1069: anon and authenticated held TRUNCATE, TRIGGER and REFERENCES on providers and the three extension
-- tables (baseline GRANT ALL and the public default privileges). The API never needs them, and TRUNCATE ignores
-- RLS. Revoke those three only; SELECT, INSERT, UPDATE, DELETE and all policies are unchanged (providers INSERT
-- stays the per-column grant from 170). Admin routes, imports and scripts use service_role, which keeps ALL.
--
-- Rollback:
--   GRANT TRUNCATE, TRIGGER, REFERENCES ON public.providers, public.food_providers, public.store_providers,
--     public.ummah_providers TO anon, authenticated;
--
-- Safe to re-run. scripts/db/test-provider-table-privileges-1069.sql fails CI if a later migration re-grants these.
BEGIN;
-- GRANT/REVOKE only update catalog rows; the timeout is a cheap backstop (same as 170).
SET LOCAL lock_timeout = '5s';

REVOKE TRUNCATE, TRIGGER, REFERENCES
  ON public.providers, public.food_providers, public.store_providers, public.ummah_providers
  FROM anon, authenticated, PUBLIC;

-- REVOKE silently skips grants made by another grantor; fail instead of reporting success.
DO $$
DECLARE
  v_role text;
  v_tbl text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_tbl IN ARRAY ARRAY['public.providers', 'public.food_providers', 'public.store_providers',
                                 'public.ummah_providers'] LOOP
      IF has_table_privilege(v_role, v_tbl, 'TRUNCATE') OR has_table_privilege(v_role, v_tbl, 'TRIGGER')
         OR has_any_column_privilege(v_role, v_tbl, 'REFERENCES') THEN
        RAISE EXCEPTION '173: % still has TRUNCATE, TRIGGER or REFERENCES on %', v_role, v_tbl;
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
