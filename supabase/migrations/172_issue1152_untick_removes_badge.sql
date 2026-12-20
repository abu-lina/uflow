-- RUN AS ONE TRANSACTION: paste `BEGIN;` + this file + `COMMIT;` (SET LOCAL needs it). Safe to re-run. Hand-applied on UAT
-- and prod after merge, after 171. scripts/db/test-badge-endorse-eligibility-1152.sql includes it in a rolled-back transaction.
--
-- #1152: unticking an endorsable amenity removes its badge row (its confirmations cascade). A trigger on providers, so
--   every edit path is covered: admin_update_provider (dashboard and admin API), the owner edit form, future paths.
--   Items: has_prayer_space, has_parking, family_friendly, women_friendly, children_friendly (all NOT NULL).
-- Only a real untick fires it: OLD.x IS TRUE AND NEW.x IS NOT TRUE. A re-sent stored false (the dashboard values page
--   sends every value on save) deletes nothing.
-- A badge with trust_level UMMAH_FLOW_VERIFIED is kept: a moderator must not wipe an admin-verified badge (#1170 owns verify
--   and unverify). The page draws an item only while its boolean is true, so a kept row shows nothing wrong.
-- Ticking again starts without a number: the next first confirmation creates a new empty row.
-- sync_provider_badge_to_boolean: its DELETE branch writes the boolean false when no row of the type is left; it is already
--   false, so nothing changes and this trigger cannot fire again (OLD.x is not TRUE).
-- SECURITY DEFINER, empty search_path, EXECUTE revoked from PUBLIC, anon and authenticated (pattern of 157): the editing role
--   has no DELETE on provider_badges. A trigger function needs no entry in check-definer-grants.sql.
-- Lock order: the trigger runs inside the UPDATE of providers (row already locked), then locks and deletes the listing's badge
--   rows (confirmations cascade). That is the order of the claim recount (171) and of a provider delete, so those queue on the
--   providers row. A confirmation locks only its own new row and then one badge row; it never waits for a providers row, so it
--   cannot close a cycle: if the untick commits first its FK check fails (23503), if it gets the badge row first the untick
--   waits and removes row and confirmation together. A lazy create inserts a new (invisible) row and then waits for the
--   providers lock. Known limits: a first confirmation that passed its boolean check just before an untick can re-insert the
--   row and set the boolean true again (needs a definer function to close; see 171); a badge_types delete cascades in its own
--   order and can deadlock with an untick of a listing with several such badges (one transaction aborts, re-run).
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.remove_badges_on_amenity_untick()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.provider_badges pb
    USING public.badge_types bt
   WHERE pb.provider_id = NEW.provider_id
     AND bt.id = pb.badge_type_id
     AND pb.trust_level <> 'UMMAH_FLOW_VERIFIED'::public.trust_level
     AND (   (bt.provider_column_name = 'has_prayer_space' AND OLD.has_prayer_space IS TRUE AND NEW.has_prayer_space IS NOT TRUE)
          OR (bt.provider_column_name = 'has_parking'      AND OLD.has_parking      IS TRUE AND NEW.has_parking      IS NOT TRUE)
          OR (bt.provider_column_name = 'family_friendly'  AND OLD.family_friendly  IS TRUE AND NEW.family_friendly  IS NOT TRUE)
          OR (bt.provider_column_name = 'women_friendly'   AND OLD.women_friendly   IS TRUE AND NEW.women_friendly   IS NOT TRUE)
          OR (bt.provider_column_name = 'children_friendly' AND OLD.children_friendly IS TRUE AND NEW.children_friendly IS NOT TRUE));
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_badges_on_amenity_untick() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trigger_remove_badges_on_amenity_untick ON public.providers;
CREATE TRIGGER trigger_remove_badges_on_amenity_untick
  AFTER UPDATE OF has_prayer_space, has_parking, family_friendly, women_friendly, children_friendly ON public.providers
  FOR EACH ROW
  WHEN (   (OLD.has_prayer_space  IS TRUE AND NEW.has_prayer_space  IS NOT TRUE)
        OR (OLD.has_parking       IS TRUE AND NEW.has_parking       IS NOT TRUE)
        OR (OLD.family_friendly   IS TRUE AND NEW.family_friendly   IS NOT TRUE)
        OR (OLD.women_friendly    IS TRUE AND NEW.women_friendly    IS NOT TRUE)
        OR (OLD.children_friendly IS TRUE AND NEW.children_friendly IS NOT TRUE))
  EXECUTE FUNCTION public.remove_badges_on_amenity_untick();

-- Stop if the function is open to the API, is not a definer with an empty search_path and a BYPASSRLS owner (without
-- BYPASSRLS the delete would be refused by RLS for the editing role, silently leaving the badge), or the trigger is
-- missing or disabled.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner
                  WHERE p.oid = 'public.remove_badges_on_amenity_untick()'::regprocedure
                    AND p.prosecdef AND p.proconfig @> ARRAY['search_path=""'] AND r.rolbypassrls) THEN
    RAISE EXCEPTION '#1152: remove_badges_on_amenity_untick must be SECURITY DEFINER, search_path empty, owner with BYPASSRLS';
  END IF;
  IF has_function_privilege('anon', 'public.remove_badges_on_amenity_untick()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.remove_badges_on_amenity_untick()', 'EXECUTE')
     OR has_function_privilege('public', 'public.remove_badges_on_amenity_untick()', 'EXECUTE') THEN
    RAISE EXCEPTION '#1152: remove_badges_on_amenity_untick can still be executed by PUBLIC, anon or authenticated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trigger_remove_badges_on_amenity_untick' AND tgenabled = 'O') THEN
    RAISE EXCEPTION '#1152: trigger_remove_badges_on_amenity_untick is missing or disabled';
  END IF;
END $$;
