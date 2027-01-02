-- #1312 rollback for migration 182. Run as one transaction: paste `BEGIN;` + this file + `COMMIT;`.
-- DELETES EVERY STORED REPORT. Export them first if any exist:
--   SELECT * FROM public.listing_reports;
-- Unschedules the retention job, drops the table, its triggers, report_listing, staff_listing_reports and both guard
-- functions.
-- Keeps the pg_cron extension (PO decision 2027-01-01). Safe to re-run.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'listing-reports-retention') THEN
    PERFORM cron.unschedule('listing-reports-retention');
  END IF;
END $$;
DROP FUNCTION IF EXISTS public.report_listing(text, uuid, text, text);
DROP FUNCTION IF EXISTS public.staff_listing_reports();
DROP TABLE IF EXISTS public.listing_reports;
DROP FUNCTION IF EXISTS public.listing_reports_guard_update();
DROP FUNCTION IF EXISTS public.listing_reports_guard_insert();
