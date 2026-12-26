-- #1276 (part 1 of #921): readable listing addresses. Owner decisions 2026-12-26 in #921.
-- providers.listing_address: '<name>-<city>', set once when a listing becomes approved, then '-2', '-3' for
-- repeats. It does not follow name changes. Only an admin (public.users.role = 'admin'), service_role or postgres
-- may set or change it; owners, other users and moderators get 42501. An unchanged re-sent value passes.
-- listing_address_history: every address ever assigned, the current one included. Its primary key is the
-- reservation: an address once used is never handed out again, also after the listing is deleted (SET NULL).
-- resolve_listing_address(text): address or ID -> current address, for approved listings only.
--
-- Triggers (BEFORE triggers fire in name order, so the guard sees only the caller's change):
--   guard_providers_listing_address_insert/_update  only for current_user anon/authenticated (evaluated as the
--     caller, like 166); raise 42501 unless the caller is an admin.
--   providers_listing_address (BEFORE UPDATE)  reserves an admin change; assigns on approval. Its WHEN (evaluated
--     as the caller) lets a browser caller trigger assignment only by approving: an owner editing an approved
--     listing that has no address yet (before the backfill) must not pick the address through a new name.
--   providers_listing_address_insert (AFTER INSERT)  reserves an address sent on insert, or assigns one for a row
--     inserted as approved (imports). AFTER INSERT, not BEFORE: an upsert that ends on DO UPDATE must not reserve.
--     Known limit: INSERT ... RETURNING shows listing_address NULL for such a row (it is set by a nested UPDATE).
-- Suffix order is approval order; the backfill gives existing listings creation order. Run it right after 175.
-- Concurrency: two approvals of the same name and city both insert the same history key; the second waits for
-- the first commit, gets a conflict and moves on to '-2'. LOCK ORDER: the providers row lock (already held by the
-- UPDATE) and then one history key. Two transactions that each approve two same-name rows in opposite order can
-- deadlock (40P01); one is aborted, nothing bad commits (same accepted window as 165).
-- Browser INSERT: 170 grants INSERT per column; listing_address is granted too (keeps 170's "all but provider_id")
-- and the guard refuses a non-NULL value. UPDATE comes from the baseline table grant.
-- Slugs follow src/lib/slugify.ts (German folding, accents dropped) and also fold decomposed input, ligatures,
-- full-width letters and æ, œ, ø, ł, đ, ð, ẞ (both cases). The database is the only place that makes addresses.
--
-- Rollback (only before part 2 ships links to these addresses):
--   DROP TRIGGER IF EXISTS providers_listing_address ON public.providers;
--   DROP TRIGGER IF EXISTS providers_listing_address_insert ON public.providers;
--   DROP TRIGGER IF EXISTS guard_providers_listing_address_insert ON public.providers;
--   DROP TRIGGER IF EXISTS guard_providers_listing_address_update ON public.providers;
--   DROP FUNCTION IF EXISTS public.resolve_listing_address(text), public.providers_assign_listing_address(),
--     public.guard_providers_listing_address(), public.listing_address_base(text, text, uuid),
--     public.listing_address_slug(text);
--   DROP TABLE IF EXISTS public.listing_address_history;
--   ALTER TABLE public.providers DROP COLUMN IF EXISTS listing_address;
--
-- Safe to re-run. One transaction: a hand-apply is all or nothing. ADD COLUMN and CREATE TRIGGER lock providers
-- briefly: fail fast. (scripts/db/test-listing-address-1276.sql loads this file without its BEGIN/COMMIT lines.)
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.providers ADD COLUMN IF NOT EXISTS listing_address text;
ALTER TABLE public.providers DROP CONSTRAINT IF EXISTS providers_listing_address_format;
ALTER TABLE public.providers ADD CONSTRAINT providers_listing_address_format CHECK (
  listing_address ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
  AND length(listing_address) <= 100
  AND listing_address !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
);
CREATE UNIQUE INDEX IF NOT EXISTS providers_listing_address_key ON public.providers (listing_address);
GRANT INSERT (listing_address) ON public.providers TO anon, authenticated;

CREATE TABLE IF NOT EXISTS public.listing_address_history (
  address text PRIMARY KEY,
  provider_id uuid REFERENCES public.providers (provider_id) ON UPDATE CASCADE ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS listing_address_history_provider_id_idx ON public.listing_address_history (provider_id);
ALTER TABLE public.listing_address_history ENABLE ROW LEVEL SECURITY;
-- No policies: only service_role, postgres and the definer functions below read or write it.
REVOKE ALL ON public.listing_address_history FROM PUBLIC, anon, authenticated;

-- One part of an address: German letters folded, other accents dropped, runs of anything else become '-'.
CREATE OR REPLACE FUNCTION public.listing_address_slug(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
  -- Explicit maps for every case (upper case too): lower() on non-ASCII depends on the locale, which can differ
  -- between UAT and prod. NFKD then splits accents and compatibility forms (ligatures, full-width letters).
  SELECT btrim(regexp_replace(translate(regexp_replace(normalize(
           translate(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
             normalize(coalesce(p, ''), NFC),
             'ä', 'ae'), 'Ä', 'ae'), 'ö', 'oe'), 'Ö', 'oe'), 'ü', 'ue'), 'Ü', 'ue'),
             'ß', 'ss'), 'ẞ', 'ss'), 'æ', 'ae'), 'Æ', 'ae'), 'œ', 'oe'), 'Œ', 'oe'),
             'ıøØłŁđĐðÐ', 'ioolldddd'),
           NFKD), '[\u0300-\u036f]', '', 'g'),
           'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'),
         '[^a-z0-9]+', '-', 'g'), '-')
$$;

-- '<name>-<city>' without a suffix, at most 90 characters (room for '-NNN').
CREATE OR REPLACE FUNCTION public.listing_address_base(p_name text, p_city text, p_provider_id uuid)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text := public.listing_address_slug(p_name);
  v_city text := public.listing_address_slug(p_city);
  v text;
BEGIN
  -- No Latin letters (digits alone do not count): short ID instead (owner decision).
  IF v_name !~ '[a-z]' THEN
    v_name := left(p_provider_id::text, 8);
  END IF;
  -- The city is not repeated when it is already in the name as a whole word (owner decision 2026-12-26).
  IF v_city = '' OR '-' || v_name || '-' LIKE '%-' || v_city || '-%' THEN
    v := v_name;
  ELSE
    v := v_name || '-' || v_city;
  END IF;
  -- Never ID-shaped (the format CHECK would refuse it): short ID + city, or the short ID alone if that is too.
  IF v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v := concat_ws('-', left(p_provider_id::text, 8), nullif(v_city, ''));
    IF v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      v := left(p_provider_id::text, 8);
    END IF;
  END IF;
  RETURN rtrim(left(v, 90), '-');
END;
$$;

REVOKE ALL ON FUNCTION public.listing_address_slug(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.listing_address_base(text, text, uuid) FROM PUBLIC, anon, authenticated;

-- Guard: runs only for anon/authenticated callers (trigger WHEN, evaluated as the caller).
CREATE OR REPLACE FUNCTION public.guard_providers_listing_address()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.users WHERE user_id = auth.uid() AND role = 'admin') THEN
    RETURN NEW;
  END IF;
  -- Reached only on UPDATE when the address changed, or on INSERT with a non-NULL address (trigger WHEN).
  RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
END;
$$;

REVOKE ALL ON FUNCTION public.guard_providers_listing_address() FROM PUBLIC, anon, authenticated;

-- Reserve and assign: runs for every caller.
CREATE OR REPLACE FUNCTION public.providers_assign_listing_address()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_base text;
  v_try text;
  v_n int := 1;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- AFTER INSERT. An address sent on insert is reserved; an approved row without one gets one through the
    -- UPDATE path below (current_user is the definer there, so the guard does not fire).
    IF NEW.listing_address IS NOT NULL THEN
      INSERT INTO public.listing_address_history (address, provider_id)
      VALUES (NEW.listing_address, NEW.provider_id) ON CONFLICT (address) DO NOTHING;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'listing address % already used', NEW.listing_address USING ERRCODE = 'unique_violation';
      END IF;
    ELSIF NEW.review_status = 'approved' THEN
      UPDATE public.providers SET listing_address = NULL WHERE provider_id = NEW.provider_id;
    END IF;
    RETURN NULL;
  END IF;

  -- BEFORE UPDATE.
  IF NEW.listing_address IS DISTINCT FROM OLD.listing_address THEN
    IF NEW.listing_address IS NULL THEN
      RAISE EXCEPTION 'listing address cannot be removed' USING ERRCODE = 'check_violation';
    END IF;
    -- Any address ever used, by any listing or this one before, is refused. A bad shape fails the CHECK after
    -- this trigger and rolls the reservation back with the statement.
    INSERT INTO public.listing_address_history (address, provider_id)
    VALUES (NEW.listing_address, NEW.provider_id) ON CONFLICT (address) DO NOTHING;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'listing address % already used', NEW.listing_address USING ERRCODE = 'unique_violation';
    END IF;
  ELSIF NEW.review_status = 'approved' AND NEW.listing_address IS NULL THEN
    v_base := public.listing_address_base(NEW.provider_name, NEW.address_city, NEW.provider_id);
    LOOP
      v_try := CASE WHEN v_n = 1 THEN v_base ELSE v_base || '-' || v_n END;
      -- Also skip an address in use without a history row (only possible with these triggers disabled).
      IF NOT EXISTS (SELECT 1 FROM public.providers WHERE listing_address = v_try) THEN
        -- A concurrent uncommitted reservation of the same key makes this wait for that transaction.
        INSERT INTO public.listing_address_history (address, provider_id)
        VALUES (v_try, NEW.provider_id) ON CONFLICT (address) DO NOTHING;
        EXIT WHEN FOUND;
      END IF;
      v_n := v_n + 1;
    END LOOP;
    NEW.listing_address := v_try;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.providers_assign_listing_address() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE TRIGGER guard_providers_listing_address_insert
  BEFORE INSERT ON public.providers
  FOR EACH ROW
  WHEN (current_user IN ('anon', 'authenticated') AND NEW.listing_address IS NOT NULL)
  EXECUTE FUNCTION public.guard_providers_listing_address();

CREATE OR REPLACE TRIGGER guard_providers_listing_address_update
  BEFORE UPDATE ON public.providers
  FOR EACH ROW
  WHEN (current_user IN ('anon', 'authenticated') AND NEW.listing_address IS DISTINCT FROM OLD.listing_address)
  EXECUTE FUNCTION public.guard_providers_listing_address();

CREATE OR REPLACE TRIGGER providers_listing_address
  BEFORE UPDATE ON public.providers
  FOR EACH ROW
  WHEN (
    current_user NOT IN ('anon', 'authenticated')
    OR OLD.review_status IS DISTINCT FROM 'approved'
    OR NEW.listing_address IS DISTINCT FROM OLD.listing_address
  )
  EXECUTE FUNCTION public.providers_assign_listing_address();

CREATE OR REPLACE TRIGGER providers_listing_address_insert
  AFTER INSERT ON public.providers
  FOR EACH ROW
  EXECUTE FUNCTION public.providers_assign_listing_address();

-- Address or ID -> current address. Approved listings only; hidden and unknown give 0 rows (no oracle).
-- SECURITY DEFINER: callers cannot read listing_address_history.
CREATE OR REPLACE FUNCTION public.resolve_listing_address(p_key text)
RETURNS TABLE (provider_id uuid, listing_address text, listing_type public.listing_type_enum)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.provider_id, p.listing_address, p.listing_type
    FROM public.providers p
   WHERE p.review_status = 'approved'
     AND p.listing_address IS NOT NULL
     AND p.provider_id = CASE
           WHEN p_key ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p_key::uuid
           ELSE (SELECT h.provider_id FROM public.listing_address_history h WHERE h.address = lower(p_key))
         END
$$;

REVOKE ALL ON FUNCTION public.resolve_listing_address(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_listing_address(text) TO anon, authenticated, service_role;

COMMIT;
