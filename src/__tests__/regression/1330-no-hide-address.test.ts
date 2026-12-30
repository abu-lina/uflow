import { describe, expect, it } from 'vitest';
import { ar } from '@/translations/ar';
import { de } from '@/translations/de';
import { en } from '@/translations/en';
import { ps } from '@/translations/ps';
import { tr } from '@/translations/tr';
import { ur } from '@/translations/ur';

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
