/** Prefix of every public URL `getPublicUrl` returns for this project's Storage. */
export function storagePublicUrlPrefix(): string {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/`;
}

/**
 * Splits one of our public Storage URLs into bucket and object path.
 * Returns null for foreign URLs and for paths that fail to decode.
 */
export function parseStoragePublicUrl(url: string): { bucket: string; path: string } | null {
  const prefix = storagePublicUrlPrefix();
  if (!url.startsWith(prefix)) return null;
  const [bucket, ...rest] = url.slice(prefix.length).split('/');
  if (!bucket || rest.length === 0) return null;
  try {
    return { bucket, path: decodeURIComponent(rest.join('/')) };
  } catch {
    return null;
  }
}
