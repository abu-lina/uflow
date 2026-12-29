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

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      return name === '__tests__' || name === 'node_modules' ? [] : sourceFiles(path);
    }
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

// Forms with a street input (owner create, owner/admin edit, quick-create, multi-location, Ummah edit).
const STREET_FORMS = [
  'src/features/providers/UnifiedProviderCreateForm.tsx',
  'src/features/providers/ProviderCreateForm.tsx',
  'src/features/providers/pages/ProviderEditForm.tsx',
  'src/app/(public)/create/location/page.tsx',
  'src/app/(public)/create-quick/review/page.tsx',
  'src/app/(dashboard)/dashboard/providers/[id]/edit/locations/page.tsx',
  'src/app/(dashboard)/dashboard/community-services/[id]/edit/page.tsx',
];

describe('#1330: the hide-address switch is gone for every listing type', () => {
  it('AC1: every street form shows the street note and has no hide-address switch', () => {
    for (const form of STREET_FORMS) {
      const source = readFileSync(join(ROOT, form), 'utf8');
      expect(source, `${form} renders the note`).toContain('StreetPublicNote');
    }
  });

  it('AC1: the street note is translated in all six locales', () => {
    const locales = { ar, de, en, ps, tr, ur };
    expect(en.common.streetPublicNote).toBe(
      'Your street is shown publicly. Leave it out if you only want your city shown.',
    );
    for (const [code, catalog] of Object.entries(locales)) {
      const note = (catalog.common as Record<string, unknown>).streetPublicNote;
      expect(typeof note, `${code} has the note`).toBe('string');
      if (code !== 'en')
        expect(note, `${code} is translated, not copied`).not.toBe(en.common.streetPublicNote);
    }
  });

  it('AC2: no source or script reads or writes show_address / showAddress', () => {
    const offenders = [...sourceFiles(join(ROOT, 'src')), ...sourceFiles(join(ROOT, 'scripts'))]
      .filter((file) => /show_address|showAddress/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(ROOT, file));
    expect(offenders).toEqual([]);
  });

  it('AC3: a numbered migration drops show_address from providers and locations and recreates the functions without it', () => {
    const dir = join(ROOT, 'supabase/migrations');
    const file = readdirSync(dir).find((name) => /^179_.*\.sql$/.test(name));
    expect(file, 'migration 179 exists').toBeDefined();
    const sql = readFileSync(join(dir, file as string), 'utf8');

    expect(sql).toMatch(/ALTER TABLE public\.providers\s+DROP COLUMN (IF EXISTS )?show_address/i);
    expect(sql).toMatch(/ALTER TABLE public\.locations\s+DROP COLUMN (IF EXISTS )?show_address/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.admin_update_provider\(/i);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\.upsert_joinhalal_providers\(/i);

    const withoutDrops = sql.replace(
      /ALTER TABLE public\.\w+\s+DROP COLUMN (IF EXISTS )?show_address;?/gi,
      '',
    );
    const leftovers = withoutDrops
      .split('\n')
      .filter((line) => !line.trim().startsWith('--') && /show_address/.test(line));
    expect(leftovers).toEqual([]);
  });
});
