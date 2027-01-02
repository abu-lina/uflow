import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClient } from '@supabase/supabase-js';

import { resolveSupabaseEnv } from '../../e2e/fixtures';
import globalSetup from '../../e2e/global-setup';
import { assertLocalDbUrl, assertLocalSupabase, cleanPsqlEnv } from '../../e2e/local-supabase';
import reusedServerGuard from '../../e2e/reused-server-guard';
import type { FullConfig } from '@playwright/test';

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }));

const e2eDir = path.resolve(__dirname, '../../e2e');

describe('#1182 e2e local-only Supabase guard', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    'https://rdtdtcfntopcxcigkqoq.supabase.co',
    'https://uat-project.supabase.co',
    'http://127.0.0.1.evil.example',
    'http://localhost@evil.example',
    'http://user:pw@127.0.0.1:54321',
    'http://127.0.0.1?host=evil',
    'http://127.0.0.1:54321/?host=evil',
    'http://127.0.0.1:54321#evil',
    'http://LOCALHOST:54321',
    'http://Localhost:54321',
    'http://localhost.:54321',
    'http://127.0.0.1.:54321',
    'http://[::1]:54321',
    'http://127.0.0.1x.example:54321',
    'http://127.1:54321',
    'http://127.0.0.1:54321/rest/v1',
    'https://127.0.0.1:54321',
    'http://127.0.0.1:54321/',
    'http://localhost:54321/',
    'not a url',
    '',
  ])('refuses %s', (url) => {
    expect(() => assertLocalSupabase(url)).toThrow(/Refusing to run/);
  });

  it.each(['http://127.0.0.1:54321', 'http://localhost:54321', 'http://127.0.0.1'])(
    'allows local %s',
    (url) => {
      expect(() => assertLocalSupabase(url)).not.toThrow();
    },
  );

  it('the refusal says why and does not echo credentials', () => {
    expect(() => assertLocalSupabase('http://user:secret-pw@evil.example')).toThrow(
      /Supabase URL evil\.example is not local/,
    );
    for (const leaky of ['http://user:secret-pw@evil.example', 'secret-pw not a url']) {
      expect(() => assertLocalSupabase(leaky)).toThrow(
        expect.objectContaining({ message: expect.not.stringContaining('secret-pw') }),
      );
    }
  });

  // #1313: specs that must write auth.users (aging a test account) get the DB URL only through this check.
  it.each([
    'postgresql://postgres:pw@db.uat-project.supabase.co:5432/postgres',
    'postgresql://postgres:pw@127.0.0.1.evil.example:54322/postgres',
    // psql lets ?host= override the host in the URL (TRAP #1007).
    'postgresql://postgres:pw@127.0.0.1:54322/postgres?host=db.evil.example',
    'postgresql://postgres:pw@127.0.0.1:54322/postgres?hostaddr=203.0.113.9',
    // review round 1: psql reads a fragment's ?host= as a parameter too.
    'postgresql://postgres:pw@127.0.0.1:54322/postgres#?host=evil.example',
    'postgresql://postgres:pw@127.0.0.1:54322/postgres#x',
    'postgresql://postgres:pw@127.0.0.1:54322/postgres?sslmode=disable',
    'postgresql://postgres:pw@evil.example:5432/postgres',
    'postgresql://postgres:pw@127.0.0.1.evil.com:54322/postgres',
    'postgresql://postgres:pw@127.0.0.1:54322/postgres/host=evil.example',
    // round 3: guard and psql must read the URL the same way, so no second "@" and no whitespace.
    'postgresql://postgres:pw@evil.example@127.0.0.1:54322/postgres',
    'postgresql://postgres:p w@127.0.0.1:54322/postgres',
    'postgresql://postgres:pw@127.0.0.1:54322/postgres\n',
    ' postgresql://postgres:pw@127.0.0.1:54322/postgres',
    'http://127.0.0.1:54322',
    'not a url',
    '',
  ])('refuses database URL %s', (url) => {
    expect(() => assertLocalDbUrl(url)).toThrow(/Refusing to run/);
  });

  it.each([
    'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
    'postgres://postgres:postgres@localhost:54322/postgres',
  ])('allows local database URL %s', (url) => {
    expect(() => assertLocalDbUrl(url)).not.toThrow();
  });

  it('psql gets no inherited PG* variables (PGHOSTADDR could send it elsewhere)', () => {
    expect(
      cleanPsqlEnv({
        PGHOSTADDR: '203.0.113.9',
        PGHOST: 'evil.example',
        PGPASSWORD: 'x',
        PATH: '/bin',
        HOME: '/h',
      }),
    ).toEqual({ PATH: '/bin', HOME: '/h' });
  });

  it('the database refusal does not echo the password', () => {
    expect(() =>
      assertLocalDbUrl('postgresql://postgres:secret-pw@db.example.com/postgres'),
    ).toThrow(expect.objectContaining({ message: expect.not.stringContaining('secret-pw') }));
  });

  it('resolveSupabaseEnv stops before returning credentials for a UAT URL', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://uat-project.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service');
    expect(() => resolveSupabaseEnv()).toThrow(/Refusing to run/);
  });

  it('resolveSupabaseEnv returns local credentials as before', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service');
    expect(resolveSupabaseEnv()).toEqual({
      apiUrl: 'http://127.0.0.1:54321',
      anonKey: 'anon',
      serviceRoleKey: 'service',
    });
  });

  it('the refusal never contains the service role key', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://uat-project.supabase.co');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-sentinel-1182');
    expect(() => resolveSupabaseEnv()).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining('service-role-sentinel-1182'),
      }),
    );
  });

  it.each([
    'https://uat-project.supabase.co',
    'http://localhost@evil.example',
    'http://127.0.0.1?host=evil',
  ])('global setup refuses %s before creating the shared e2e user', async (url) => {
    vi.mocked(createClient).mockClear();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', url);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service');
    await expect(globalSetup()).rejects.toThrow(/Refusing to run/);
    expect(createClient).not.toHaveBeenCalled();
  });

  // Structural: the guard lives in resolveSupabaseEnv, so every admin client must be built from it.
  const sources = readdirSync(e2eDir, { recursive: true, encoding: 'utf-8' })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => ({ file: f, src: readFileSync(path.join(e2eDir, f), 'utf-8') }));

  it.each(sources.filter((s) => s.src.includes('createClient(')).map((s) => s.file))(
    '%s builds its Supabase client from resolveSupabaseEnv',
    (file) => {
      const src = sources.find((s) => s.file === file)!.src;
      expect(src).toMatch(/resolveSupabaseEnv\(\)/);
    },
  );

  it('only the guard helpers read the Supabase env vars or run supabase status', () => {
    // Comments stripped so prose may still name the variables.
    const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    const offenders = sources
      .filter((s) => !['fixtures.ts', 'local-supabase.ts'].includes(s.file))
      .filter((s) => /SUPABASE_URL|SERVICE_ROLE|SECRET_KEY|\['status'/.test(code(s.src)))
      .map((s) => s.file);
    expect(offenders).toEqual([]);
  });
});

// The browser talks to the app server, not to resolveSupabaseEnv: a reused or remote app server
// could point at UAT while the test process is local, so the config pins both.
describe('#1182 playwright app server is local and never silently reused', () => {
  async function loadConfig(env: Record<string, string>) {
    vi.resetModules();
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service');
    vi.stubEnv('CI', '');
    vi.stubEnv('PLAYWRIGHT_BASE_URL', '');
    vi.stubEnv('E2E_REUSE_SERVER', '');
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    return (await import('../../playwright.config')).default;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it.each([
    'https://uat.ummahflow.com',
    'http://127.0.0.1.evil.example:3000',
    'http://localhost@evil.example:3000',
    'http://127.0.0.1:3000?host=evil',
    'http://LOCALHOST:3000',
    'http://[::1]:3000',
  ])('refuses PLAYWRIGHT_BASE_URL %s', async (url) => {
    await expect(loadConfig({ PLAYWRIGHT_BASE_URL: url })).rejects.toThrow(/Refusing to run/);
  });

  it('allows a local PLAYWRIGHT_BASE_URL on a lane port', async () => {
    const config = await loadConfig({ PLAYWRIGHT_BASE_URL: 'http://127.0.0.1:3182' });
    expect(config.use?.baseURL).toBe('http://127.0.0.1:3182');
  });

  it('default config never reuses an existing server', async () => {
    const config = await loadConfig({});
    expect(config.webServer).toMatchObject({ reuseExistingServer: false });
  });

  it('E2E_REUSE_SERVER=1 reuses and checks the server first in global setup (#1261)', async () => {
    const config = await loadConfig({ E2E_REUSE_SERVER: '1' });
    expect(config.webServer).toMatchObject({ reuseExistingServer: true });
    expect(config.globalSetup).toEqual(['./e2e/reused-server-guard.ts', './e2e/global-setup.ts']);
  });

  it('E2E_REUSE_SERVER=1 under lane:browser still checks the server (#1261)', async () => {
    const config = await loadConfig({ E2E_REUSE_SERVER: '1', LANE_BROWSER: '1' });
    expect(config.globalSetup).toEqual(['./e2e/reused-server-guard.ts']);
  });

  it('without E2E_REUSE_SERVER the server check is not added (#1261)', async () => {
    const config = await loadConfig({});
    expect(config.globalSetup).toEqual(['./e2e/global-setup.ts']);
  });

  it('the Playwright dev server never gets a real RESEND_API_KEY (#1261)', async () => {
    const config = await loadConfig({ RESEND_API_KEY: 're_real_looking_key_1261' });
    const webServer = config.webServer as { env?: Record<string, string> };
    // Empty, not absent: @next/env does not override a defined var from .env.local.
    expect(webServer.env?.RESEND_API_KEY).toBe('');
  });
});

describe('#1261 reused server must report the test stack Supabase', () => {
  const url = 'http://127.0.0.1:3261';
  const config = { webServer: { url } } as unknown as FullConfig;
  const stack = 'http://127.0.0.1:54321';

  function serve(body: unknown, status = 200) {
    return vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(body), { status }));
  }

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', stack);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const local = { localSupabaseOrigin: stack, localResendKeySet: false };

  it('allows a reused server on the test stack Supabase', async () => {
    const fetchSpy = serve(local);
    await expect(reusedServerGuard(config)).resolves.toBeUndefined();
    // redirect: 'error', so a redirect cannot hand the check to a different server.
    expect(fetchSpy).toHaveBeenCalledWith(
      `${url}/api/health`,
      expect.objectContaining({ redirect: 'error' }),
    );
  });

  it('strips a trailing slash from the base URL before appending /api/health', async () => {
    const fetchSpy = serve(local);
    const slashed = { webServer: { url: `${url}/` } } as unknown as FullConfig;
    await expect(reusedServerGuard(slashed)).resolves.toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledWith(`${url}/api/health`, expect.anything());
  });

  it.each([true, undefined, null, 'false', 0])(
    'refuses a reused server whose localResendKeySet is %j (real email)',
    async (resend) => {
      serve({ ...local, localResendKeySet: resend });
      await expect(reusedServerGuard(config)).rejects.toThrow(
        /Refusing to run e2e: E2E_REUSE_SERVER=1.*127\.0\.0\.1:3261.*RESEND_API_KEY/,
      );
    },
  );

  it.each([
    null,
    'https://uat-project.supabase.co',
    'http://127.0.0.1.evil.example',
    'http://localhost@evil.example',
    'http://127.0.0.1:54321/?host=evil',
    'local',
    // local, but not this run's stack (another lane's Supabase) or a different spelling
    'http://127.0.0.1:55321',
    'http://localhost:54321',
    'https://127.0.0.1:54321',
    'http://[::1]:54321',
    'http://0.0.0.0:54321',
    'http://LOCALHOST:54321',
    'http://127.0.0.1:54321/',
  ])('refuses a reused server reporting %s before any spec', async (origin) => {
    serve({ localSupabaseOrigin: origin, localResendKeySet: false, supabaseProjectRef: 'local' });
    await expect(reusedServerGuard(config)).rejects.toThrow(
      /Refusing to run e2e: E2E_REUSE_SERVER=1.*127\.0\.0\.1:3261.* not on .*Supabase/,
    );
  });

  it('refuses a reused server whose health check omits the field (older build)', async () => {
    serve({ status: 'healthy', localResendKeySet: false, supabaseProjectRef: 'local' });
    await expect(reusedServerGuard(config)).rejects.toThrow(/Refusing to run e2e/);
  });

  it('refuses when the health check fails', async () => {
    serve({ status: 'unhealthy' }, 500);
    await expect(reusedServerGuard(config)).rejects.toThrow(/Refusing to run e2e/);
  });

  it('refuses a null body', async () => {
    serve(null);
    await expect(reusedServerGuard(config)).rejects.toThrow(/Refusing to run e2e/);
  });

  it('refuses a non-JSON body', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>ok</html>'));
    await expect(reusedServerGuard(config)).rejects.toThrow(/Refusing to run e2e/);
  });

  it('refuses when the server cannot be reached', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed'));
    await expect(reusedServerGuard(config)).rejects.toThrow(/Refusing to run e2e/);
  });
});

// The webServer env sets RESEND_API_KEY: ''. Prove with the real loader that .env.local cannot
// fill it back in, and that the same file does load when the var is absent (so the test can fail).
// A child process per case: @next/env snapshots process.env once per Node process.
describe('#1261 @next/env keeps an empty RESEND_API_KEY over .env.local', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'e2e-1261-'));
    writeFileSync(path.join(dir, '.env.local'), 'RESEND_API_KEY=re_real_looking_key_1261\n');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function load(resend: string | undefined): string | null {
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'development' }; // test mode skips .env.local
    delete env.__NEXT_PROCESSED_ENV;
    delete env.RESEND_API_KEY;
    if (resend !== undefined) env.RESEND_API_KEY = resend;
    const script =
      "const { loadEnvConfig } = require('@next/env');" +
      `loadEnvConfig(${JSON.stringify(dir)}, true, { info() {}, error() {} });` +
      'process.stdout.write(JSON.stringify(process.env.RESEND_API_KEY ?? null));';
    return JSON.parse(
      execFileSync(process.execPath, ['-e', script], {
        cwd: path.resolve(__dirname, '../..'),
        env,
        encoding: 'utf-8',
      }),
    );
  }

  it("keeps RESEND_API_KEY='' when .env.local holds a real-looking key", () => {
    expect(load('')).toBe('');
  });

  it('control: loads the key from .env.local when RESEND_API_KEY is absent', () => {
    expect(load(undefined)).toBe('re_real_looking_key_1261');
  });
});
