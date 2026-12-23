import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';

type LockPackage = { version?: string };
type Lock = { packages: Record<string, LockPackage> };

const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const lock: Lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));

const parse = (v: string) => v.split('-')[0].split('.').map(Number);

function atLeast(actual: string, min: string): boolean {
  const a = parse(actual);
  const m = parse(min);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (m[i] ?? 0)) return (a[i] ?? 0) > (m[i] ?? 0);
  }
  return true;
}

const extLock: Lock = JSON.parse(
  readFileSync(join(root, 'tools/uflow-memory-extension/package-lock.json'), 'utf8'),
);

function versionsOf(name: string, from: Lock = lock): string[] {
  return Object.entries(from.packages)
    .filter(([path]) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`))
    .map(([, p]) => p.version)
    .filter((v): v is string => Boolean(v));
}

describe('Dependabot alerts (#788)', () => {
  it('next and eslint-config-next are on 16.x, at least 16.4.1', () => {
    for (const name of ['next', 'eslint-config-next']) {
      const [installed] = versionsOf(name);
      expect(installed, name).toMatch(/^16\./);
      expect(atLeast(installed, '16.4.1'), name).toBe(true);
    }
    expect(pkg.dependencies.next).toMatch(/^16\./);
    expect(pkg.devDependencies['eslint-config-next']).toMatch(/^16\./);
  });

  it('zod is at least 4.6.6', () => {
    expect(atLeast(lock.packages['node_modules/zod'].version!, '4.6.6')).toBe(true);
  });

  it('every undici 7.x copy is at least 7.30.1', () => {
    const sevens = versionsOf('undici').filter((v) => v.startsWith('7.'));
    expect(sevens.length).toBeGreaterThan(0);
    for (const v of sevens) expect(atLeast(v, '7.30.1'), v).toBe(true);
  });

  it('vite is at least 7.3.7 and every undici 6.x copy is at least 6.29.1', () => {
    for (const v of versionsOf('vite')) expect(atLeast(v, '7.3.7'), v).toBe(true);
    for (const v of versionsOf('undici').filter((x) => x.startsWith('6.'))) {
      expect(atLeast(v, '6.29.1'), v).toBe(true);
    }
  });

  it('overrides do not pin a version that conflicts with a direct dependency', () => {
    const direct = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const [name, spec] of Object.entries<unknown>(pkg.overrides)) {
      if (typeof spec !== 'string' || !(name in direct)) continue;
      expect(spec, `override ${name}`).toBe(`$${name}`);
    }
    expect(pkg.overrides.esbuild ?? '>=0.28.1').toMatch(/^[>^~]/);
  });

  it('undici override allows at least 7.30.1', () => {
    expect(pkg.overrides.undici).toMatch(/^[>^~]?=?7\.(30\.[1-9]|[3-9]\d)/);
  });

  it('sharp stays at or above 0.35.5', () => {
    for (const v of versionsOf('sharp')) expect(atLeast(v, '0.35.5'), v).toBe(true);
  });
});

describe('Dependabot alerts (#1075)', () => {
  it('every css-what copy is at least 8.1.0', () => {
    const versions = versionsOf('css-what');
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) expect(atLeast(v, '8.1.0'), v).toBe(true);
  });

  it('every ws 7.x copy is at least 7.5.14', () => {
    const sevens = versionsOf('ws').filter((x) => x.startsWith('7.'));
    expect(sevens.length).toBeGreaterThan(0);
    for (const v of sevens) expect(atLeast(v, '7.5.14'), v).toBe(true);
  });

  it('every tar copy in the memory extension is at least 8.0.2', () => {
    const versions = versionsOf('tar', extLock);
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) expect(atLeast(v, '8.0.2'), v).toBe(true);
  });

  it('the memory extension uses node-gyp 13.2.0 or later, since node-gyp 12 breaks on tar 8', () => {
    const versions = versionsOf('node-gyp', extLock);
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) expect(atLeast(v, '13.2.0'), v).toBe(true);
  });

  it('cheerio selectors still work on the css-what 8 override', () => {
    const $ = load('<ul><li class="a">one</li><li>two</li><li class="a">three</li></ul>');
    expect($('li:not(.a)').text()).toBe('two');
    expect($('li:contains("thr")').text()).toBe('three');
    expect($('li:nth-child(2)').text()).toBe('two');
  });
});

describe('Dependabot alerts (#1230)', () => {
  it('every semver 7.x copy is at least 7.8.6', () => {
    const versions = versionsOf('semver').filter((v) => v.startsWith('7.'));
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) expect(atLeast(v, '7.8.6'), v).toBe(true);
  });

  it('every parse5 copy is at least 8.1.1', () => {
    const versions = versionsOf('parse5');
    expect(versions.length).toBeGreaterThan(0);
    for (const v of versions) expect(atLeast(v, '8.1.1'), v).toBe(true);
  });

  it('cheerio parses two consecutive low surrogates without throwing', () => {
    expect(() => load('<p>\uDC00\uDC00</p>')).not.toThrow();
  });

  it('cheerio selectors still work on the parse5 8 override', () => {
    const $ = load('<ul><li class="a">one</li><li>two</li></ul>');
    expect($('li:not(.a)').text()).toBe('two');
    expect($.html()).toContain('<li class="a">one</li>');
  });
});

describe('Dependabot alerts (#1246)', () => {
  it('cheerio is a devDependency, not a runtime dependency', () => {
    expect(pkg.dependencies.cheerio).toBeUndefined();
    expect(pkg.devDependencies.cheerio).toBeDefined();
  });

  // Any cheerio specifier (require, import(), re-export, subpath) must sit in an `import type` statement.
  const valueUses = (code: string) =>
    Array.from(code.matchAll(/['"]cheerio(\/[\w-]+)?['"]/g)).filter((m) => {
      const statement = code
        .slice(code.lastIndexOf(';', m.index) + 1, m.index)
        .replace(/^\s*\/\/.*$/gm, '')
        .trim();
      return !/^import\s+type\b/.test(statement);
    }).length;

  it('runtime code under src and scripts imports cheerio only as a type', () => {
    const offenders = ['src', 'scripts'].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.(ts|tsx|js|mjs|cjs)$/.test(f) && !/(__tests__|\.test\.)/.test(f))
        .map((f) => join(dir, f))
        .filter((f) => valueUses(readFileSync(join(root, f), 'utf8')) > 0),
    );
    expect(offenders).toEqual([]);
  });

  it('the cheerio guard flags value imports and allows type imports', () => {
    for (const code of [
      "import { load } from 'cheerio';",
      "  import * as c from 'cheerio';",
      "const c = require('cheerio');",
      "const c = await import('cheerio');",
      "export { load } from 'cheerio';",
      "import 'cheerio/slim';",
    ])
      expect(valueUses(code), code).toBe(1);
    expect(valueUses("import type * as cheerio from 'cheerio';")).toBe(0);
    expect(valueUses("import type {\n  CheerioAPI,\n} from 'cheerio';")).toBe(0);
  });
});
