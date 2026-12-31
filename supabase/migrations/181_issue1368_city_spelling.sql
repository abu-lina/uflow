-- #1368: one spelling per city, the one the city picker offers (cities.is_listed = true). Owner decision 2026-12-31,
-- replaces the #984 decision. The list filters on the exact address_city text, so 'Munich' was missing from München.
-- public.canonical_city(text) is the only mapping: trims surrounding spaces and maps known variants; any other
-- city passes through unchanged. Trigger normalize_address_city applies it on INSERT and on UPDATE OF address_city
-- of providers and locations, for every writer (import RPC, admin RPC, owner writes, service_role scripts).
-- It sorts before providers_listing_address (BEFORE triggers fire in name order), so an approval builds its /p/
-- address from the picker spelling. An existing listing_address is never rebuilt, so renaming a city keeps it.
-- canonical_city runs as the writer: authenticated (owner writes) needs EXECUTE (157); not SECURITY DEFINER.
-- anon gets no EXECUTE: the providers and locations INSERT policies need auth.uid(), so anon writes are refused anyway.
-- Upper-case umlauts ('MÜNCHEN') fold via lower(), which needs a UTF-8 ctype; under plain C they pass unchanged.
-- cities rows for the English names stay (unlisted).
--
-- Rollback:
--   DROP TRIGGER IF EXISTS normalize_address_city ON public.providers;
--   DROP TRIGGER IF EXISTS normalize_address_city ON public.locations;
--   DROP FUNCTION IF EXISTS public.normalize_address_city(), public.canonical_city(text);
--
-- Safe to re-run; on prod the renames should report 0 rows (fixed by hand 2026-12-31).
-- (scripts/db/test-city-spelling-1368.sql loads this file without its BEGIN/COMMIT lines.)
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.canonical_city(p_city text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT CASE lower(normalize(btrim(p_city), NFC))
    WHEN 'münchen' THEN 'München'
    WHEN 'muenchen' THEN 'München'
    WHEN 'munich' THEN 'München'
    WHEN 'hannover' THEN 'Hannover'
    WHEN 'hanover' THEN 'Hannover'
    WHEN 'nürnberg' THEN 'Nürnberg'
    WHEN 'nuernberg' THEN 'Nürnberg'
    WHEN 'nuremberg' THEN 'Nürnberg'
    WHEN 'köln' THEN 'Köln'
    WHEN 'koeln' THEN 'Köln'
    WHEN 'cologne' THEN 'Köln'
    WHEN 'frankfurt' THEN 'Frankfurt'
    WHEN 'frankfurt am main' THEN 'Frankfurt'
    WHEN 'frankfurt a.m.' THEN 'Frankfurt'
    WHEN 'frankfurt a. m.' THEN 'Frankfurt'
    ELSE btrim(p_city)
  END
$$;

REVOKE ALL ON FUNCTION public.canonical_city(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.canonical_city(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.normalize_address_city()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.address_city := public.canonical_city(NEW.address_city);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.normalize_address_city() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER normalize_address_city
  BEFORE INSERT OR UPDATE OF address_city ON public.providers
  FOR EACH ROW EXECUTE FUNCTION public.normalize_address_city();

CREATE OR REPLACE TRIGGER normalize_address_city
  BEFORE INSERT OR UPDATE OF address_city ON public.locations
  FOR EACH ROW EXECUTE FUNCTION public.normalize_address_city();

-- Rows still on a variant: the trigger rewrites the value (updated_at moves for those rows).
UPDATE public.locations SET address_city = address_city
 WHERE address_city IS DISTINCT FROM public.canonical_city(address_city);
UPDATE public.providers SET address_city = address_city
 WHERE address_city IS DISTINCT FROM public.canonical_city(address_city);

COMMIT;
