import { defineConfig, devices } from '@playwright/test';

import { resolveSupabaseEnv } from './e2e/fixtures';
import { assertLocalOrigin } from './e2e/local-supabase';

// Override with PLAYWRIGHT_BASE_URL to point the suite at a server on a
// non-default port (e.g. when :3000 is held by another worktree's server).
// It must be local, like the Supabase URL (#1182).
const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000';
assertLocalOrigin(baseURL, 'PLAYWRIGHT_BASE_URL', 'Point it at http://127.0.0.1:<port>.');

const laneBrowser = process.env.LANE_BROWSER === '1';

const supabase = resolveSupabaseEnv();

// A reused server keeps its own env, e.g. `npm run dev:uat` on :3000 talks to UAT while the
// guard above only saw the local test env. So never reuse unless asked; a busy port then fails.
// When asked, reused-server-guard refuses unless that server reports a local Supabase (#1261).
const reuseExistingServer = process.env.E2E_REUSE_SERVER === '1';

export default defineConfig({
  testDir: './e2e',
  globalSetup: [
    ...(reuseExistingServer ? ['./e2e/reused-server-guard.ts'] : []),
    // The lane self-check signs no one in, so it skips the service-role test-user setup (#1225).
    ...(laneBrowser ? [] : ['./e2e/global-setup.ts']),
  ],
  retries: 0,
  reporter: [['list'], ['html']],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // No service worker unless a spec is actually testing one. Since request 282
    // the suite runs against a production build, so every page load registered a
    // worker and precached 290 URLs, in specs that assert nothing about the PWA.
    //
    // That is what put CI red (run 37031029612). Proven locally: a service
    // worker's own SCRIPT fetch does NOT carry the context's `extraHTTPHeaders`,
    // so `e2e/fixtures.ts`'s synthetic per-test IP does not apply to it and it
    // falls into `getTrustedClientIp`'s shared 'unknown' bucket. Exhaust that
    // bucket (105 header-less requests) and a fresh-IP page load still fails with
    // `A bad HTTP response code (429) was received when fetching the script`,
    // while the same path with a header returns 200. Six specs' worth of
    // worker traffic spent the bucket before the PWA spec ran.
    //
    // `e2e/sw-session-boundary.spec.ts` is unaffected: it launches its own
    // persistent context with `serviceWorkers: 'allow'`. `e2e/pwa.spec.ts` only
    // uses `request`. Those two are where the worker is under test; nothing else
    // needs one, and a worker intercepting navigations mid-test is cross-test
    // noise either way.
    serviceWorkers: 'block',
  },
  // The lane self-check (#1193) and the phone-width project exist only under `npm run lane:browser`
  // (LANE_BROWSER=1), so the CI smoke suite is unchanged. The 14 older specs stay desktop only.
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      testIgnore: laneBrowser ? undefined : /lane-self-check\.spec\.ts/,
    },
    ...(laneBrowser
      ? [
          {
            name: 'mobile',
            use: { ...devices['Pixel 7'] },
            testMatch: /lane-self-check\.spec\.ts/,
          },
        ]
      : []),
  ],
  webServer: {
    command: process.env.CI ? 'npm run start' : 'npm run dev',
    url: baseURL,
    // "is already used" error here: a server is on baseURL. Stop it, pick another PLAYWRIGHT_BASE_URL
    // port, or set E2E_REUSE_SERVER=1 (refused unless that server reports a local Supabase).
    reuseExistingServer,
    timeout: 300_000,
    env: {
      NEXT_PUBLIC_SUPABASE_URL: supabase.apiUrl,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: supabase.anonKey,
      SUPABASE_SERVICE_ROLE_KEY: supabase.serviceRoleKey,
      // No real email from specs (#1261). Empty, not absent: @next/env never overrides a defined
      // var with .env.local, and the email services throw on an empty key instead of sending.
      RESEND_API_KEY: '',
    },
  },
});
