import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (...parts: string[]): string => readFileSync(resolve(process.cwd(), ...parts), 'utf8');

const builderStage = (): string => read('Dockerfile').split(/^FROM .* AS runner$/m)[0];

const buildArgs = (wf: string): string => wf.match(/build-args: \|\n((?: {12}.+\n?)+)/)?.[1] ?? '';

// NEXT_PUBLIC names src and next.config.js may read without a Dockerfile ARG, and why.
const NO_BUILD_ARG_NEEDED: Record<string, string> = {
  NEXT_PUBLIC_APP_URL: 'fallback after NEXT_PUBLIC_SITE_URL in outreachDispatcher',
  NEXT_PUBLIC_MAWAQIT_API_URL: 'code defaults to https://api.mawaqit.net',
  NEXT_PUBLIC_GOOGLE_MAPS_API_KEY:
    'not deployed today; BusinessSearch shows a not-configured error',
  NEXT_PUBLIC_FEATURE_:
    'dynamic prefix in feature-flags.ts; flags default off; names read via process.env[key] are invisible to this scan',
};

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__mocks__' ? [] : sourceFiles(path);
    return /\.(ts|tsx|js|jsx|mjs)$/.test(entry.name) && !/\.(test|spec)\./.test(entry.name)
      ? [path]
      : [];
  });

const publicNamesInSrc = (): Set<string> =>
  new Set(
    [
      ...sourceFiles(resolve(process.cwd(), 'src')),
      resolve(process.cwd(), 'next.config.js'),
    ].flatMap((file) =>
      Array.from(readFileSync(file, 'utf8').matchAll(/NEXT_PUBLIC_[A-Z0-9_]+/g), (m) => m[0]),
    ),
  );

describe('#1231 Plausible domain is baked into the production and UAT images', () => {
  it('criterion 1: Dockerfile declares ARG and ENV for the Plausible domain and host in the build stage', () => {
    const builder = builderStage();
    for (const name of ['NEXT_PUBLIC_PLAUSIBLE_DOMAIN', 'NEXT_PUBLIC_PLAUSIBLE_HOST']) {
      expect(builder).toMatch(new RegExp(`^ARG ${name}$`, 'm'));
      expect(builder).toMatch(new RegExp(`^ENV ${name}=\\$${name}$`, 'm'));
    }
  });

  it.each([
    ['deploy-hetzner.yml', 'ummahflow.com'],
    ['deploy-uat.yml', 'uat.ummahflow.com'],
  ])(
    'criterion 1: %s passes NEXT_PUBLIC_PLAUSIBLE_DOMAIN=%s as a plain build-arg',
    (file, domain) => {
      const args = buildArgs(read('.github/workflows', file));
      expect(args).toMatch(
        new RegExp(`^ {12}NEXT_PUBLIC_PLAUSIBLE_DOMAIN=${domain.replace(/\./g, '\\.')}$`, 'm'),
      );
    },
  );

  it('criterion 5: every NEXT_PUBLIC variable src reads has a Dockerfile ARG, or an allow-list reason', () => {
    const names = publicNamesInSrc();
    // Guard against a scanner that silently finds nothing.
    expect(names).toContain('NEXT_PUBLIC_PLAUSIBLE_DOMAIN');

    const builder = builderStage();
    const missing = Array.from(names).filter(
      (name) =>
        !(name in NO_BUILD_ARG_NEEDED) && !new RegExp(`^ARG ${name}(=.*)?$`, 'm').test(builder),
    );
    expect(missing).toEqual([]);
  });

  it('criterion 5: every allow-list entry is still read somewhere, so a stale exemption cannot hide a new use', () => {
    const names = publicNamesInSrc();
    expect(Object.keys(NO_BUILD_ARG_NEEDED).filter((name) => !names.has(name))).toEqual([]);
  });
});
