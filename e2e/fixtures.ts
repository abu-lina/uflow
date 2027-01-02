import { execFileSync } from 'node:child_process';

import { test as base, type Page, type TestInfo } from '@playwright/test';

import { ownUrl } from './lane-check-path';
import { assertLocalDbUrl, assertLocalSupabase, cleanPsqlEnv } from './local-supabase';

export const TEST_EMAIL = 'e2e-smoke@uflow.test';
export const TEST_PASSWORD = 'e2e-smoke-pw-276';

export interface SupabaseEnv {
  apiUrl: string;
  anonKey: string;
  serviceRoleKey: string;
}

interface SupabaseStatusJson {
  API_URL?: string;
  ANON_KEY?: string;
  PUBLISHABLE_KEY?: string;
  SERVICE_ROLE_KEY?: string;
  SECRET_KEY?: string;
  DB_URL?: string;
}

/**
 * Run one SQL statement on the local stack with psql, for the rare spec that must write auth.users. The URL is
 * checked by resolveLocalDbUrl and psql gets no inherited PG* variables (PGHOST/PGHOSTADDR could redirect it).
 */
export function runLocalPsql(sql: string): void {
  execFileSync('psql', [resolveLocalDbUrl(), '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-c', sql], {
    env: cleanPsqlEnv(process.env) as typeof process.env,
  });
}

/** The local stack's Postgres URL, for the rare spec that must write auth.users. Refuses any non-local host. */
export function resolveLocalDbUrl(): string {
  const { DB_URL } = JSON.parse(
    execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf-8' }),
  ) as SupabaseStatusJson;
  assertLocalDbUrl(DB_URL ?? '');
  return DB_URL as string;
}

export function resolveSupabaseEnv(): SupabaseEnv {
  const envUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const envAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const envService = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (envUrl && envAnon && envService) {
    assertLocalSupabase(envUrl);
    return { apiUrl: envUrl, anonKey: envAnon, serviceRoleKey: envService };
  }

  const status = JSON.parse(
    execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf-8' }),
  ) as SupabaseStatusJson;

  const apiUrl = envUrl ?? status.API_URL;
  const anonKey = envAnon ?? status.ANON_KEY ?? status.PUBLISHABLE_KEY;
  const serviceRoleKey = envService ?? status.SERVICE_ROLE_KEY ?? status.SECRET_KEY;

  if (!apiUrl || !anonKey || !serviceRoleKey) {
    throw new Error('Could not resolve local Supabase credentials. Is `supabase start` running?');
  }
  assertLocalSupabase(apiUrl);
  return { apiUrl, anonKey, serviceRoleKey };
}

// The middleware rate limiter buckets by x-forwarded-for / x-real-ip /
// cf-connecting-ip and falls back to one shared 'unknown' bucket (30 API
// requests/min). `next start` sets none of them, so without a unique header
// every test shares that bucket and the suite 429s. Give each test its own
// synthetic IP via extraHTTPHeaders instead of disabling the limiter.
//
// Third octet from the worker, fourth from the test id, so two tests running
// concurrently never share a bucket. The /16 differs per fixture:
//   10.230.* request (APIRequestContext)
//   10.231.* page
//   10.232.* e2e/sw-session-boundary.spec.ts, which allocates its own per session
function syntheticIp(prefix: string, testInfo: TestInfo): string {
  let hash = 0;
  for (const c of testInfo.testId) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return `${prefix}.${(testInfo.parallelIndex * 8 + testInfo.workerIndex + 1) % 256}.${
    (Math.abs(hash) + testInfo.retry) % 256
  }`;
}

// What a page reported: console errors and failed requests on our own origin. Third-party hosts are out
// of scope: the x-forwarded-for header below makes their CORS preflight fail in the test browser only
// (e.g. api.iconify.design), and Chrome reports that CORS error against our own page, so it is dropped
// by its text. URLs are written without the query string.
export type PageIssues = { consoleErrors: string[]; failedRequests: string[] };
const issuesByPage = new WeakMap<Page, PageIssues>();
const fixtureCors = /CORS policy: Request header field x-forwarded-for/;

function watchPage(page: Page, baseURL: string | undefined): PageIssues {
  const issues: PageIssues = { consoleErrors: [], failedRequests: [] };
  const own = ownUrl(baseURL);
  const bare = (url: string) => {
    const u = new URL(url);
    return u.origin + u.pathname;
  };
  page.on('console', (m) => {
    if (m.type() === 'error' && own(m.location().url) && !fixtureCors.test(m.text()))
      issues.consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => issues.consoleErrors.push(e.message));
  page.on('requestfailed', (r) => {
    if (own(r.url())) issues.failedRequests.push(`${r.method()} ${bare(r.url())}`);
  });
  page.on('response', (r) => {
    if (own(r.url()) && r.status() >= 400)
      issues.failedRequests.push(`${r.status()} ${bare(r.url())}`);
  });
  return issues;
}

export const test = base.extend<{ pageIssues: PageIssues }>({
  page: async ({ page }, use, testInfo) => {
    await page.setExtraHTTPHeaders({ 'x-forwarded-for': syntheticIp('10.231', testInfo) });
    const issues = watchPage(page, testInfo.project.use.baseURL);
    issuesByPage.set(page, issues);
    await use(page);
    // A lane reads these from test-results/ (next to the failure screenshot) instead of re-running.
    if (testInfo.status !== testInfo.expectedStatus) {
      await testInfo.attach('console-errors.txt', {
        body: issues.consoleErrors.join('\n') || '(none)',
      });
      await testInfo.attach('failed-requests.txt', {
        body: issues.failedRequests.join('\n') || '(none)',
      });
    }
  },
  // Not automatic: only specs that ask for it get a page created for it.
  pageIssues: async ({ page }, use) => {
    const issues = issuesByPage.get(page);
    if (!issues) throw new Error('pageIssues: the page fixture did not register this page');
    await use(issues);
  },
  // `request` needs the same treatment as `page`, and not having it is what put
  // CI run 37030165919 red: the built-in APIRequestContext sends no proxy header,
  // so every `request.get()` in the suite lands in the single shared 'unknown'
  // bucket along with any header-less server-side fetch. Both PWA specs open with
  // `request.get('/sw.js')` as a precondition, and once that bucket is spent they
  // fail on a 429 that says nothing about the service worker.
  request: async ({ playwright }, use, testInfo) => {
    const context = await playwright.request.newContext({
      baseURL: testInfo.project.use.baseURL,
      extraHTTPHeaders: { 'x-forwarded-for': syntheticIp('10.230', testInfo) },
    });
    await use(context);
    await context.dispose();
  },
});
export { expect } from '@playwright/test';
