import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { en } from '@/translations/en';
import { de } from '@/translations/de';
import { ar } from '@/translations/ar';
import { tr } from '@/translations/tr';
import { ur } from '@/translations/ur';
import { ps } from '@/translations/ps';

const root = process.cwd();

const filesUnder = (path: string): string[] => {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path).flatMap((name) => filesUnder(join(path, name)));
};

describe('#1235 Google Maps import is gone', () => {
  it('criterion 2: src, env templates, docs, next.config.js and package.json never name the Google Maps key, maps.googleapis or BusinessSearch', () => {
    const roots = [
      'src',
      'docs',
      'next.config.js',
      'package.json',
      ...readdirSync(root).filter((name) => /^env.*\.template$/.test(name)),
    ];
    const files = roots.flatMap((p) => filesUnder(resolve(root, p)));
    // Guard against a scanner that silently finds nothing.
    expect(files.length).toBeGreaterThan(100);

    const hits = files.flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return /GOOGLE_MAPS_API_KEY|maps\.googleapis|BusinessSearch|google\.maps"/.test(text)
        ? [file.slice(root.length + 1)]
        : [];
    });
    expect(hits).toEqual([]);
  });

  it.each([
    ['en', en],
    ['de', de],
    ['ar', ar],
    ['tr', tr],
    ['ur', ur],
    ['ps', ps],
  ])('criterion 3: the Quick Create entry text in %s names Instagram only', (_locale, catalog) => {
    const text = (catalog as { createPage: { quickImportDescription: string } }).createPage
      .quickImportDescription;
    expect(text).toMatch(/Instagram|انستغرام|انسٹاگرام|انسټاګرام/);
    expect(text).not.toMatch(/Google|جوجل|گوگل|ګوګل/i);
  });
});
