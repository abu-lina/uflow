-- #1044: drop the signed-in read on provider-certificates.
--
-- Migration 160 let any signed-in user list and sign every certificate, including those of pending
-- and rejected providers, and the object names (certificates/<uid>-*) expose uploader ids. Since
-- #1043 every legitimate read goes through GET /api/providers/[id]/certificate, which signs with
-- the service role, and uploads go through /api/admin/upload-certificate (service role). No
-- browser client reads this bucket, so it takes no policy at all: anon and authenticated see nothing.
-- Idempotent.

DROP POLICY IF EXISTS "1021 provider-certificates: signed-in read" ON storage.objects;
