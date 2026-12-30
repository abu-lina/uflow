import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ar } from '@/translations/ar';
import { de } from '@/translations/de';
import { en } from '@/translations/en';
import { ps } from '@/translations/ps';
import { tr } from '@/translations/tr';
import { ur } from '@/translations/ur';

const ROOT = process.cwd();

/** Non-test source files under a folder (tests mention the old flag on purpose). */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === '__tests__' || name === 'node_modules' ? [] : sourceFiles(path);
    }
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

// The create route keeps accepting a legacy `showAddress` for one release so old drafts and
// cached apps still submit (it drops the value before anything is written). Remove this entry
// when that line leaves the route schema.
const ALLOWED = ['src/app/api/providers/handler.ts'];

describe('#1330: the hide-address switch is gone', () => {
  it('AC2: no source, script or e2e file reads or writes show_address / showAddress', () => {
    const offenders = ['src', 'scripts', 'e2e']
      .flatMap((dir) => sourceFiles(join(ROOT, dir)))
      .filter((file) => /show_address|showAddress/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file))
      .filter((file) => !ALLOWED.includes(file));
    expect(offenders).toEqual([]);
  });

  it('AC2: the one allowed file really still mentions it (remove it from ALLOWED when it stops)', () => {
    for (const file of ALLOWED) {
      expect(readFileSync(join(ROOT, file), 'utf8')).toMatch(/showAddress/);
    }
  });
});

describe('#1330: the street note', () => {
  it('AC1: the street note is translated in all six locales', () => {
    const locales = { ar, de, en, ps, tr, ur };
    expect(en.common.streetPublicNote).toBe('Your street is shown publicly.');
    for (const [code, catalog] of Object.entries(locales)) {
      const note = (catalog.common as Record<string, unknown>).streetPublicNote;
      expect(typeof note, `${code} has the note`).toBe('string');
      if (code !== 'en')
        expect(note, `${code} is translated, not copied`).not.toBe(en.common.streetPublicNote);
    }
  });
});
