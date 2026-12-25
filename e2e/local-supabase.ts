// The e2e suite creates auth users and writes rows with the service role key, so it may only
// ever talk to a local Supabase and a local app server. Allowlist, not denylist: UAT and any
// look-alike are refused. Exact origin match on the raw string, so `new URL` normalising
// (uppercase host, 127.1) cannot smuggle a different spelling through, and userinfo, query,
// fragment or path are refused (#1007).
const LOCAL_HOSTS = ['127.0.0.1', 'localhost'];

function parse(raw: string): URL | undefined {
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

export function isLocalOrigin(raw: string): boolean {
  const url = parse(raw);
  return (
    url !== undefined &&
    url.protocol === 'http:' &&
    LOCAL_HOSTS.includes(url.hostname) &&
    raw === url.origin
  );
}

export function assertLocalOrigin(raw: string, what: string, fix: string): void {
  if (!isLocalOrigin(raw)) {
    const url = parse(raw);
    throw new Error(
      `Refusing to run e2e: ${what} ${url ? url.host : '<unparseable>'} is not local. ` +
        `Only http://127.0.0.1 or http://localhost (any port, no path, trailing slash, query, fragment or userinfo) is allowed, ` +
        `because the suite creates auth users and writes rows with the service role key. ${fix}`,
    );
  }
}

export function assertLocalSupabase(apiUrl: string): void {
  assertLocalOrigin(
    apiUrl,
    'Supabase URL',
    'Unset NEXT_PUBLIC_SUPABASE_URL and run `supabase start`.',
  );
}
