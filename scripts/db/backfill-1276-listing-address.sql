-- #1276: give every approved listing an address. Hand-run by the owner after migration 175, on UAT first, then prod.
-- Step 1 (dry run, read-only): run the SELECT below alone and paste the counts back.
-- Step 2: run the DO block alone. It is one statement, so it commits or rolls back as a whole.
-- Step 3: run the verification SELECT at the end and paste it back.
-- Safe to re-run: step 2 only touches approved listings without an address; a second run changes 0 rows.
--
-- updated_at stays unchanged: the updated_at triggers on providers (trigger_providers_updated_at, and
-- update_providers_updated_at where archive migration 078 did not drop it) are disabled inside the DO block and
-- re-enabled before it ends. ALTER TABLE ... DISABLE TRIGGER takes a SHARE ROW EXCLUSIVE lock on providers until
-- the block commits: writes to providers wait meanwhile, reads continue. Fine at this size (hundreds of rows,
-- well under a second); lock_timeout makes it give up after 5 s instead of queueing behind a long transaction.
-- Addresses are handed out in creation order (created_at, then provider_id), so older listings get the
-- suffix-free address and '-2', '-3' go to later ones.

-- Step 1: dry run.
WITH todo AS (
  SELECT provider_id, address_city,
         public.listing_address_slug(provider_name) AS name_slug,
         public.listing_address_base(provider_name, address_city, provider_id) AS base
    FROM public.providers
   WHERE review_status = 'approved' AND listing_address IS NULL
), dup AS (
  SELECT base FROM todo GROUP BY base HAVING count(*) > 1
)
SELECT count(*) AS listings_to_address,
       count(*) FILTER (WHERE public.listing_address_slug(address_city) = '') AS empty_city,
       count(*) FILTER (WHERE name_slug = '') AS no_latin_name_short_id,
       (SELECT count(*) FROM dup) AS duplicate_name_city_groups,
       count(*) FILTER (WHERE base IN (SELECT base FROM dup)) AS listings_in_duplicate_groups
  FROM todo;

-- Step 2: backfill.
DO $$
DECLARE
  v_id uuid;
  v_n int := 0;
  v_trg text[];
  v_t text;
BEGIN
  PERFORM set_config('lock_timeout', '5s', true);
  SELECT array_agg(tgname::text) INTO v_trg FROM pg_trigger
   WHERE tgrelid = 'public.providers'::regclass AND tgenabled <> 'D'
     AND tgname IN ('trigger_providers_updated_at', 'update_providers_updated_at');
  FOREACH v_t IN ARRAY coalesce(v_trg, '{}') LOOP
    EXECUTE format('ALTER TABLE public.providers DISABLE TRIGGER %I', v_t);
  END LOOP;
  FOR v_id IN
    SELECT provider_id FROM public.providers
     WHERE review_status = 'approved' AND listing_address IS NULL
     ORDER BY created_at NULLS LAST, provider_id
  LOOP
    -- A no-op write: the providers_listing_address trigger assigns the address (same rule as approval).
    UPDATE public.providers SET listing_address = NULL WHERE provider_id = v_id;
    v_n := v_n + 1;
  END LOOP;
  FOREACH v_t IN ARRAY coalesce(v_trg, '{}') LOOP
    EXECUTE format('ALTER TABLE public.providers ENABLE TRIGGER %I', v_t);
  END LOOP;
  RAISE NOTICE '#1276 backfill: % listing(s) got an address', v_n;
END $$;

-- Step 3: verification (expect approved_without_address = 0 and updated_at_triggers_disabled = 0).
SELECT count(*) FILTER (WHERE review_status = 'approved' AND listing_address IS NULL) AS approved_without_address,
       count(*) FILTER (WHERE listing_address IS NOT NULL) AS listings_with_address,
       (SELECT count(*) FROM public.listing_address_history) AS reserved_addresses,
       (SELECT count(*) FROM pg_trigger
         WHERE tgrelid = 'public.providers'::regclass
           AND tgname IN ('trigger_providers_updated_at', 'update_providers_updated_at')
           AND tgenabled = 'D') AS updated_at_triggers_disabled
  FROM public.providers;
