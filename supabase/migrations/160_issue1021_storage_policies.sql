-- #1021: Storage policies for the four upload buckets, so local, UAT and prod match.
--
-- | Bucket                                         | Read          | Insert                                    | Update / delete   |
-- | provider-images, community-service-images      | public bucket | signed-in, name <folder>/<auth.uid()>-*   | owner or admin    |
-- | zakat-images                                   | public bucket | none                                      | none              |
-- | provider-certificates                          | signed-in *   | none (server route, service role)         | none              |
-- * Migration 163 (#1044) drops this read: certificates are read only through the server route.
--
-- Public reads go through the public bucket URL and need no policy; the image policy's
-- owner/admin read only exists because Storage update, delete and upsert read the row first.
-- Admin = public.users.role 'admin' (the users table, not the JWT), checked inline like the
-- categories policies; public.is_admin() does not exist. owner_id is the uploader's auth uid as
-- text; owner is the legacy column.
-- Deploy the app before applying: the old browser upload paths do not match these rules.
-- Idempotent.

BEGIN;

-- Stop instead of guessing when a hand-made policy can't simply be dropped:
-- * one that never tests bucket_id also covers these buckets, and permissive policies are OR'd,
--   so it would bypass the rules below;
-- * one that tests bucket_id in any form other than the plain bucket_id = '...' / IN (...)
--   (e.g. <>, NOT IN, NOT LIKE, !~, casts, or any NOT) may also cover these buckets;
-- * one that names one of these buckets and another bucket would take the other bucket's rule
--   with it.
-- Runs before any change. These are text checks on pg_policies, not a parser: they catch common
-- shapes (a policy like bucket_id = 'other' OR true still passes), so review the preflight
-- listing of every storage.objects policy before applying.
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

  -- Strip the plain positive forms as pg_policies prints them; any bucket_id left over, or any NOT
  -- other than IS NOT, is a shape this migration won't reason about.
  SELECT string_agg(policyname, ', ') INTO names FROM pg_policies
  WHERE schemaname = 'storage' AND tablename = 'objects'
    AND concat_ws(' ', qual, with_check) ~ 'bucket_id'
    AND (regexp_replace(concat_ws(' ', qual, with_check),
           $re$bucket_id = ('[^']*'::text|ANY \(ARRAY\[[^\]]*\]\))$re$, '', 'g') ~ 'bucket_id'
      OR regexp_replace(concat_ws(' ', qual, with_check), '\mIS NOT\M', '', 'gi') ~* '\mNOT\M');
  IF names IS NOT NULL THEN
    RAISE EXCEPTION 'storage.objects policies that test bucket_id other than bucket_id = ''...'' / IN (...): %; rewrite them first', names;
  END IF;

  SELECT string_agg(DISTINCT p.policyname, ', ') INTO names
  FROM pg_policies p
  CROSS JOIN LATERAL regexp_matches(concat_ws(' ', p.qual, p.with_check), '''([^'']*)''', 'g') AS lit(m)
  JOIN storage.buckets b ON b.id = lit.m[1]
  WHERE p.schemaname = 'storage' AND p.tablename = 'objects'
    AND concat_ws(' ', p.qual, p.with_check)
      ~ '''(provider-images|community-service-images|zakat-images|provider-certificates)'''
    AND b.id NOT IN ('provider-images', 'community-service-images', 'zakat-images', 'provider-certificates');
  IF names IS NOT NULL THEN
    RAISE EXCEPTION 'storage.objects policies that also cover other buckets: %; split them first', names;
  END IF;
END $$;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
  ('provider-images', 'provider-images', true, 5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('community-service-images', 'community-service-images', true, 5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('zakat-images', 'zakat-images', true, 5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('provider-certificates', 'provider-certificates', false, 5242880,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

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

-- One policy for every command: insert needs the name rule (WITH CHECK); read, update and delete
-- need owner or admin (USING); update re-checks the name rule so an owner cannot move a file
-- under another user's name.
CREATE POLICY "1021 image buckets: own name, owner or admin" ON storage.objects
  FOR ALL TO authenticated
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

CREATE POLICY "1021 provider-certificates: signed-in read" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'provider-certificates');

-- Account deletion (#1005) lists the user's files through this function. Certificates now come
-- from the server route (service role, no owner), named certificates/<uid>-*, so match that name
-- as well as the uploader. Only service_role may call it.
CREATE OR REPLACE FUNCTION public.user_uploaded_provider_files(p_user_id uuid)
  RETURNS TABLE (bucket_id text, name text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
  AS $$
    SELECT o.bucket_id, o.name
    FROM storage.objects o
    WHERE (o.bucket_id IN ('provider-images', 'provider-certificates')
        AND (o.owner_id = p_user_id::text OR o.owner = p_user_id))
      OR (o.bucket_id = 'provider-certificates'
        AND starts_with(o.name, 'certificates/' || p_user_id::text || '-'));
  $$;

REVOKE ALL ON FUNCTION public.user_uploaded_provider_files(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.user_uploaded_provider_files(uuid) TO service_role;

COMMIT;
