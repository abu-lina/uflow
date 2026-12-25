import type { FullConfig } from '@playwright/test';

import { assertLocalOrigin } from './local-supabase';

// Runs as the first globalSetup when E2E_REUSE_SERVER=1 (#1261). Top-level webServers start
// before globalSetup, so this sees the reused server before any spec. That server keeps its own
// env (`npm run dev:uat` talks to UAT), so ask it which Supabase it uses; anything but a local
// origin from the allowlist, including no answer, refuses.
export default async function reusedServerGuard(config: FullConfig): Promise<void> {
  const url = config.webServer?.url;
  let origin: unknown;
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(10_000) });
    if (res.ok) {
      origin = ((await res.json()) as { localSupabaseOrigin?: unknown }).localSupabaseOrigin;
    }
  } catch {
    // unreachable or not JSON: refused below
  }
  try {
    if (typeof origin !== 'string') throw new Error('no local Supabase origin reported');
    assertLocalOrigin(origin, 'reused server Supabase URL', '');
  } catch {
    // The reported value is not echoed: a hostile or misconfigured server could put anything there.
    throw new Error(
      `Refusing to run e2e: E2E_REUSE_SERVER=1, but the server at ${url} is not on the local Supabase ` +
        '(its /api/health does not report a local localSupabaseOrigin). It may be `npm run dev:uat`, ' +
        'which would write test users and rows to UAT. Stop it and run without E2E_REUSE_SERVER, ' +
        'or restart it against the local stack.',
    );
  }
}
