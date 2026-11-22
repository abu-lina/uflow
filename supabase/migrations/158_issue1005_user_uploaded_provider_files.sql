-- #1005: Account deletion removes only Storage files the user uploaded.
-- DELETE /api/user/delete-account (service-role client) calls this to list the user's
-- objects in provider-images and provider-certificates. Storage records the uploader's
-- auth uid in storage.objects.owner_id (older objects may only have the legacy owner
-- uuid); service-role uploads have no owner and are not returned.
-- Only service_role may call it. Idempotent.

BEGIN;

CREATE OR REPLACE FUNCTION public.user_uploaded_provider_files(p_user_id uuid)
  RETURNS TABLE (bucket_id text, name text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = ''
  AS $$
    SELECT o.bucket_id, o.name
    FROM storage.objects o
    WHERE o.bucket_id IN ('provider-images', 'provider-certificates')
      AND (o.owner_id = p_user_id::text OR o.owner = p_user_id);
  $$;

REVOKE ALL ON FUNCTION public.user_uploaded_provider_files(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.user_uploaded_provider_files(uuid) TO service_role;

COMMIT;
