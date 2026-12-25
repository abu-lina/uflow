import type { FullConfig } from '@playwright/test';

import { isLocalOrigin } from './local-supabase';

// Runs as the first globalSetup when E2E_REUSE_SERVER=1 (#1261). Top-level webServers start
// before globalSetup, so this sees the reused server before any spec. That server keeps its own
// env (`npm run dev:uat` talks to UAT, `.env.local` may hold a real Resend key), so ask it.
// Anything but a local origin from the allowlist and no Resend key, including no answer, refuses.
export default async function reusedServerGuard(config: FullConfig): Promise<void> {
  const url = config.webServer?.url ?? '<no webServer url>';
  let health: { localSupabaseOrigin?: unknown; localResendKeySet?: unknown } = {};
  try {
    // redirect: 'error', so a redirect cannot hand the check to a different server.
    const res = await fetch(`${url}/api/health`, {
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) health = await res.json();
  } catch {
    // unreachable, redirected or not JSON: refused below
  }
  const refuse = (problem: string) =>
    new Error(
      `Refusing to run e2e: E2E_REUSE_SERVER=1, but the server at ${url} ${problem} ` +
        'Stop it and run without E2E_REUSE_SERVER, so Playwright starts its own server.',
    );
  // The reported value is not echoed: a hostile or misconfigured server could put anything there.
  const origin = health?.localSupabaseOrigin;
  if (typeof origin !== 'string' || !isLocalOrigin(origin)) {
    throw refuse(
      'is not on the local Supabase (its /api/health does not report a local localSupabaseOrigin). ' +
        'It may be `npm run dev:uat`, which would write test users and rows to UAT.',
    );
  }
  if (health.localResendKeySet !== false) {
    throw refuse('has a RESEND_API_KEY set (or does not say), so specs could send real email.');
  }
}
