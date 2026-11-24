/** Prefix of every public URL `getPublicUrl` returns for this project's Storage. */
export function storagePublicUrlPrefix(): string {
  return `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/`;
}

/**
 * Splits one of our public Storage URLs into bucket and object path.
 * Returns null for foreign URLs, dot segments (`..`, `%2e%2e`) and anything that fails to parse.
 */
export function parseStoragePublicUrl(url: string): { bucket: string; path: string } | null {
  const prefix = storagePublicUrlPrefix();
  if (!url.startsWith(prefix)) return null;
  try {
    // URL resolves dot segments, reads `\` as `/` and drops tab/CR/LF, any of which could move
    // the bucket, so reject them in the raw text first.
    const raw = decodeURIComponent(url.slice(prefix.length).split(/[?#]/)[0]);
    if (/[\\\t\r\n]/.test(raw)) return null;
    if (raw.split('/').some((segment) => segment === '.' || segment === '..')) return null;
    // pathname drops any ?query or #hash.
    const objectPath = new URL(url).pathname.slice(new URL(prefix).pathname.length);
    const [bucket, ...rest] = objectPath.split('/');
    if (!bucket || rest.length === 0) return null;
    return { bucket, path: decodeURIComponent(rest.join('/')) };
  } catch {
    return null;
  }
}

/**
 * Whether a stored certificate URL points at a file uploaded for this provider (#1031, #1044):
 * an admin upload (`<providerId>/…`, legacy `certificates/<providerId>-…`) or the submitter's own
 * upload (`certificates/<creatorId>-…`). Ids are fixed-length UUIDs, so prefixes can't collide.
 */
export function isProviderCertificateUrl(
  url: string,
  providerId: string,
  creatorId?: string | null,
): boolean {
  const object = parseStoragePublicUrl(url);
  if (object?.bucket !== 'provider-certificates') return false;
  const { path } = object;
  return (
    path.startsWith(`${providerId}/`) ||
    path.startsWith(`certificates/${providerId}-`) ||
    (!!creatorId && path.startsWith(`certificates/${creatorId}-`))
  );
}
