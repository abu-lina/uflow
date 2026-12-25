import type { FullConfig } from '@playwright/test';

import { resolveSupabaseEnv } from './fixtures';

// Runs as the first globalSetup when E2E_REUSE_SERVER=1 (#1261). Top-level webServers start
// before globalSetup, so this sees the reused server before any spec. That server keeps its own
// env (`npm run dev:uat` talks to UAT, `.env.local` may hold a real Resend key), so ask it.
// Its Supabase origin must equal this run's stack (not just any local one, e.g. another lane's),
// and it must report no Resend key. Anything else, including no answer, refuses.
// Checked once at startup only: switching the server's .env.local mid-run is not caught.
export default async function reusedServerGuard(config: FullConfig): Promise<void> {
  // resolveSupabaseEnv already refuses a non-local URL and requires an exact origin string.
  const stack = new URL(resolveSupabaseEnv().apiUrl).origin;
  const url = (config.webServer?.url ?? '<no webServer url>').replace(/\/+$/, '');
  let health: { localSupabaseOrigin?: unknown; localResendKeySet?: unknown } | null = null;
  try {
    // redirect: 'error', so a redirect cannot hand the check to a different server.
    // 30 s: the first `next dev` compile of /api/health can be slow.
    const res = await fetch(`${url}/api/health`, {
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (res.ok) health = await res.json();
  } catch {
    // unreachable, redirected, timed out or not JSON: refused below
  }
  const refuse = (problem: string) =>
    new Error(
      `Refusing to run e2e: E2E_REUSE_SERVER=1, but the server at ${url} ${problem} ` +
        'Stop it and run without E2E_REUSE_SERVER, so Playwright starts its own server.',
    );
  // The reported value is not echoed: a hostile or misconfigured server could put anything there.
  if (health?.localSupabaseOrigin !== stack) {
    throw refuse(
      `is not on this run's Supabase ${stack} (its /api/health reports a different or no ` +
        'localSupabaseOrigin). It may be `npm run dev:uat` (writes test users and rows to UAT) ' +
        "or another lane's stack.",
    );
  }
  if (health.localResendKeySet !== false) {
    throw refuse('has a RESEND_API_KEY set (or does not say), so specs could send real email.');
  }
}
