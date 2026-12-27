import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// The Values & Amenities labels were never translated in these catalogues (they held the German
// text), and the map card now shows them on every pin (#1249).
const root = path.resolve(__dirname, '../../..');
const KEYS = [
  'muslim',
  'spenden',
  'solidaritaet',
  'parken',
  'gebet',
  'familien',
  'frauen',
  'kinder',
];

function items(locale: string): Record<string, { title: string; subtitle: string }> {
  const source = fs.readFileSync(path.join(root, `src/translations/${locale}.ts`), 'utf8');
  const start = source.indexOf('        muslim: {\n          title');
  const out: Record<string, { title: string; subtitle: string }> = {};
  for (const key of KEYS) {
    const m = source
      .slice(start)
      .match(new RegExp(`${key}: \\{\\n\\s+title: '([^']*)',\\n\\s+subtitle: '([^']*)'`));
    if (!m) throw new Error(`${locale}: ${key} not found`);
    out[key] = { title: m[1], subtitle: m[2] };
  }
  return out;
}

const GERMAN = [
  'Inhaber',
  'Spendet',
  'Unterstuetzt',
  'Bietet',
  'Parkplaetze',
  'Gebetsraum',
  'Solidaritaet',
];
const ENGLISH = [
  'Family Friendly',
  'Women Friendly',
  'Child Friendly',
  'Suitable for',
  'friendly environment',
];

describe('#1249 filter item labels are translated', () => {
  it.each(['ar', 'ur', 'ps'])('%s uses its own script, not German or English', (locale) => {
    for (const [key, { title, subtitle }] of Object.entries(items(locale))) {
      for (const text of [title, subtitle]) {
        expect(text, `${locale} ${key}: ${text}`).toMatch(/[؀-ۿ]/);
        expect(text, `${locale} ${key}: ${text}`).not.toMatch(/[A-Za-z]{4,}/);
      }
    }
  });

  it('tr is neither German nor English', () => {
    const tr = items('tr');
    const de = items('de');
    const en = items('en');
    for (const key of KEYS) {
      for (const field of ['title', 'subtitle'] as const) {
        const text = tr[key][field];
        expect(text, `tr ${key}`).not.toBe(de[key][field]);
        expect(text, `tr ${key}`).not.toBe(en[key][field]);
        for (const word of [...GERMAN, ...ENGLISH]) expect(text).not.toContain(word);
      }
    }
  });
});
