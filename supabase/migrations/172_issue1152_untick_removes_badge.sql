-- RUN AS ONE TRANSACTION: paste `BEGIN;` + this file + `COMMIT;` (SET LOCAL needs it). The file does not wrap itself:
-- scripts/db/test-badge-endorse-eligibility-1152.sql includes it inside its own rolled-back transaction.
-- Safe to re-run. Hand-applied on UAT and prod after merge; after 171.
--
-- #1152: unticking an endorsable amenity removes its badge row. A trigger on providers, so every edit path is covered
--   (admin_update_provider for the dashboard and the admin API, the owner edit form's direct update, any future path).
--   The five endorsable items: has_prayer_space, has_parking, family_friendly, women_friendly, children_friendly.
-- Fires only on a real untick: OLD.x IS TRUE AND NEW.x IS NOT TRUE. The five columns are NOT NULL, so that means true to
--   false (IS NOT TRUE is the defensive form). A re-sent stored false (the dashboard values page sends every value on
--   save) deletes nothing.
-- A badge with trust_level UMMAH_FLOW_VERIFIED is kept: a moderator editing amenities must not wipe an admin-verified
--   badge (verify and unverify are #1170). Its boolean is then false while the row stays; the page shows an item
--   only when its boolean is true, so nothing wrong is drawn.
-- The badge's confirmations go with it (badge_confirmations.provider_badge_id is ON DELETE CASCADE). Ticking again
--   starts without a number: the next first confirmation creates a new empty row.
-- Interplay with sync_provider_badge_to_boolean: its DELETE branch sets the boolean to FALSE when no row of that type is
--   left. The boolean is already false, so that write changes nothing and cannot re-fire this trigger (OLD.x is not TRUE).
-- SECURITY DEFINER with an empty search_path (everything schema-qualified): the editing role (an owner as
--   authenticated, a moderator) has no DELETE on provider_badges. EXECUTE is revoked from PUBLIC, anon and authenticated
--   (pattern of 157); trigger functions need no entry in scripts/db/check-definer-grants.sql.
--
-- Lock order. The trigger runs inside the UPDATE of providers, so the providers row is already locked; it then locks
--   and deletes the listing's badge rows, and the cascade deletes their confirmations.
--   - claim recount (171): providers row, then that listing's badge rows FOR UPDATE in id order. Same order; both begin
--     with the providers row lock, so an untick and a claim of one listing queue behind each other.
--   - confirm (insert badge_confirmations): inserts its row (invisible to others), takes FOR KEY SHARE on the badge row,
--     then the count trigger UPDATEs that badge row. It never waits for a providers row, so it cannot close a cycle
--     with an untick. If the untick commits first, the confirmation's FK check fails (23503, mapped to a
--     not-found error); if the confirmation gets the badge row first, the untick's DELETE waits for it and then
--     removes the row together with the confirmation. The untick does not see another transaction's uncommitted
--     confirmation, which is then removed by the cascade once visible or rejected by the FK.
--   - lazy create (service role INSERT into provider_badges, then the sync trigger UPDATEs providers): the new row is
--     invisible to the untick; the create waits on the providers row lock held by the untick and then proceeds. Known
--     limit (written down in 171): a first confirmation that passed its boolean check just before an untick can re-insert the row and
--     set the boolean true again.
--   - cascade delete of a provider or of a badge_types row: provider delete takes the providers row first (same order);
--     a badge_types delete locks badge rows in its own order and can deadlock with an untick of a listing that has
--     several such badges (Postgres aborts one transaction, nothing is half-applied, re-run).
--   - two unticks of one listing (different columns) queue on the providers row.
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
