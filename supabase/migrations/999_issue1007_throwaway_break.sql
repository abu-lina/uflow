-- THROWAWAY (#1007): proves the db-tests job fails on an un-allow-listed definer grant. Reverted before merge.
CREATE FUNCTION public.issue1007_break() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$ SELECT 1 $$;
GRANT EXECUTE ON FUNCTION public.issue1007_break() TO authenticated;
