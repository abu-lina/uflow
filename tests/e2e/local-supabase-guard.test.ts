import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createClient } from '@supabase/supabase-js';

import { resolveSupabaseEnv } from '../../e2e/fixtures';
import globalSetup from '../../e2e/global-setup';
import { assertLocalSupabase } from '../../e2e/local-supabase';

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
      /not a local Supabase/,
    );
    for (const leaky of ['http://user:secret-pw@evil.example', 'secret-pw not a url']) {
      expect(() => assertLocalSupabase(leaky)).toThrow(
        expect.objectContaining({ message: expect.not.stringContaining('secret-pw') }),
      );
    }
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

  it('only fixtures.ts reads the service role key or runs supabase status', () => {
    const offenders = sources
      .filter((s) => s.file !== 'fixtures.ts')
      .filter((s) => /SUPABASE_SERVICE_ROLE_KEY|SECRET_KEY|\['status'/.test(s.src))
      .map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it('no file outside fixtures.ts makes network calls with the raw Supabase URL env var', () => {
    const offenders = sources
      .filter((s) => s.file !== 'fixtures.ts')
      .filter(
        (s) => s.src.includes('NEXT_PUBLIC_SUPABASE_URL') && /createClient\(|fetch\(/.test(s.src),
      )
      .map((s) => s.file);
    expect(offenders).toEqual([]);
  });
});
