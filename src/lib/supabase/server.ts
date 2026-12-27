import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies as nextCookies } from 'next/headers';

import { isJWTExpired } from '@/utils/jwt';

import { cookieAdapter } from './cookieAdapter';

/**
 * NOTE: this client's @supabase/ssr cookie adapter looks for
 * `sb-auth-token`, which this app's auth never writes (`/api/auth/set`
 * writes `sb-access-token`), so every query through it silently runs as
 * anon. Do not use it for RLS-sensitive reads — use
 * `createSupabaseCallerClient()`. The app-wide fix is tracked in #552.
 */
export function createSupabaseServerClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error('Missing Supabase environment variables');
  }
  return createServerClient(url, key, {
    cookies: cookieAdapter,
    cookieOptions: {
      name: 'sb',
    },
  });
}

/**
 * Server client that queries as the current request's caller.
 *
 * This is a scoped workaround for #547's /p/<id> path, not the general
 * fix: `createSupabaseServerClient()` still reads the `@supabase/ssr`
 * session cookie (`sb-auth-token`) that this app's auth never writes — the
 * session lives in the custom httpOnly `sb-access-token` cookie written by
 * `/api/auth/set`. The result was that every SSR fetch ran anon (#547):
 * RLS-correct rows like "creator can read their own pending provider" were
 * invisible to server components. The app-wide fix for the old client is
 * tracked in #552; do not read this duplication as an accident.
 *
 * Here the cookie's raw access token is passed via the `accessToken` client
 * option, which puts the caller's JWT on every request's Authorization
 * header — so RLS and `auth.uid()` resolve to the caller, exactly as the
 * browser client behaves. The middleware guard forwards the same token to
 * the same predicate, so edge decision and page render cannot diverge.
 *
 * Caveats:
 * - `supabase.auth` is disabled on this client (the `accessToken` option
 *   turns it into a throwing proxy). Use `getUserFromCookie()` for identity.
 * - An expired or unreadable cookie token is downgraded to anon (#1278):
 *   PostgREST would reject it, so sending it only made every read fail.
 *   Anon sees approved rows and nothing else. A token passed in by a route
 *   (`accessTokenOverride`) was already verified and is used as is.
 * - No cookie means a plain anon client — never silently "logged in".
 */
export async function createSupabaseCallerClient(accessTokenOverride?: string | null) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error('Missing Supabase environment variables');
  }

  // The token that authenticated the user wins over the raw cookie: after an expiry the cookie still holds the dead one.
  const accessToken = accessTokenOverride ?? (await nextCookies()).get('sb-access-token')?.value;
  // #1278: the cookie can still hold an expired token until the browser writes the refreshed one. Postgres
  // rejects it, which made every read fail (/p/<address> showed "Provider not found"). Such a token
  // authenticates nobody, so query as anon: approved listings stay visible, nothing extra is granted.
  // A route's override token was already verified by the auth server: never downgrade it near expiry.
  if (!accessToken || (!accessTokenOverride && isJWTExpired(accessToken))) {
    return createSupabaseServerClient();
  }

  return createClient(url, key, {
    accessToken: async () => accessToken,
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
