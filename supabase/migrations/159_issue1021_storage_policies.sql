-- #1021: Storage policies for the four upload buckets, so local, UAT and prod match.
--
-- | Bucket                                         | Read          | Insert                                    | Update / delete   |
-- | provider-images, community-service-images      | public bucket | signed-in, name <folder>/<auth.uid()>-*   | owner or admin    |
-- | zakat-images                                   | public bucket | none                                      | none              |
-- | provider-certificates                          | signed-in     | none (server route, service role)         | none              |
--
-- Public reads go through the public bucket URL and need no policy; the owner/admin SELECT
-- policy only exists because Storage update, delete and upsert read the row first.
-- Admin = public.users.role 'admin' (the users table, not the JWT), checked inline like the
-- categories policies. owner_id is the uploader's auth uid as text; owner is the legacy column.
-- Idempotent.

BEGIN;

INSERT INTO storage.buckets (id, name, public) VALUES
  ('provider-images', 'provider-images', true),
  ('community-service-images', 'community-service-images', true),
  ('zakat-images', 'zakat-images', true),
  ('provider-certificates', 'provider-certificates', false)
ON CONFLICT (id) DO NOTHING;

-- A policy that never tests bucket_id also covers these buckets, and permissive policies are
-- OR'd, so it would bypass the rules below. Stop instead of guessing whether it can go.
DO $$
DECLARE
  names text;
BEGIN
  SELECT string_agg(policyname, ', ') INTO names FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects'
    AND concat_ws(' ', qual, with_check) !~ 'bucket_id';
  IF names IS NOT NULL THEN
    RAISE EXCEPTION 'storage.objects policies without a bucket filter: %; drop or scope them first', names;
  END IF;
END $$;

-- Hand-made policies have different names on UAT and prod, so drop every policy that names one
-- of these buckets. Policies for other buckets stay.
DO $$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND concat_ws(' ', qual, with_check)
        ~ '''(provider-images|community-service-images|zakat-images|provider-certificates)'''
  LOOP
    RAISE NOTICE 'dropping storage.objects policy %', p.policyname;
    EXECUTE format('DROP POLICY %I ON storage.objects', p.policyname);
  END LOOP;
END $$;

CREATE POLICY "1021 image buckets: insert own name or admin" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    (bucket_id = 'provider-images'
      AND starts_with(name, 'providers/' || (SELECT auth.uid())::text || '-'))
    OR (bucket_id = 'community-service-images'
      AND starts_with(name, 'community-services/' || (SELECT auth.uid())::text || '-'))
    OR (bucket_id IN ('provider-images', 'community-service-images')
      AND EXISTS (SELECT 1 FROM public.users u
                  WHERE u.user_id = (SELECT auth.uid()) AND u.role = 'admin'))
  );

CREATE POLICY "1021 image buckets: owner or admin select" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('provider-images', 'community-service-images')
    AND (owner_id = (SELECT auth.uid())::text
      OR owner = (SELECT auth.uid())
      OR EXISTS (SELECT 1 FROM public.users u
                 WHERE u.user_id = (SELECT auth.uid()) AND u.role = 'admin'))
  );

-- WITH CHECK repeats the insert rule so an owner cannot move a file under another user's name.
CREATE POLICY "1021 image buckets: owner or admin update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id IN ('provider-images', 'community-service-images')
    AND (owner_id = (SELECT auth.uid())::text
      OR owner = (SELECT auth.uid())
      OR EXISTS (SELECT 1 FROM public.users u
                 WHERE u.user_id = (SELECT auth.uid()) AND u.role = 'admin'))
  )
  WITH CHECK (
    (bucket_id = 'provider-images'
      AND starts_with(name, 'providers/' || (SELECT auth.uid())::text || '-'))
    OR (bucket_id = 'community-service-images'
      AND starts_with(name, 'community-services/' || (SELECT auth.uid())::text || '-'))
    OR (bucket_id IN ('provider-images', 'community-service-images')
      AND EXISTS (SELECT 1 FROM public.users u
                  WHERE u.user_id = (SELECT auth.uid()) AND u.role = 'admin'))
  );

CREATE POLICY "1021 image buckets: owner or admin delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id IN ('provider-images', 'community-service-images')
    AND (owner_id = (SELECT auth.uid())::text
      OR owner = (SELECT auth.uid())
      OR EXISTS (SELECT 1 FROM public.users u
                 WHERE u.user_id = (SELECT auth.uid()) AND u.role = 'admin'))
  );

CREATE POLICY "1021 provider-certificates: signed-in read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'provider-certificates');

COMMIT;
