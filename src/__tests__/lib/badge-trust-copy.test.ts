import { describe, it, expect } from 'vitest';
import { en } from '@/translations/en';
import { de } from '@/translations/de';
import { ar } from '@/translations/ar';
import { tr } from '@/translations/tr';
import { ur } from '@/translations/ur';
import { ps } from '@/translations/ps';

const locales = { en, de, ar, tr, ur, ps } as unknown as Record<
  string,
  { badgeTrust: Record<string, string> }
>;

describe('badgeTrust copy (round 5 rules)', () => {
  it.each(Object.keys(locales))('%s: keeps the placeholders the code fills in', (loc) => {
    const c = locales[loc].badgeTrust;
    expect(c.confirmControl).toContain('{{item}}');
    expect(c.confirmBody).toContain('{{provider}}');
    expect(c.confirmationsOne).toContain('{{count}}');
    expect(c.confirmationsOther).toContain('{{count}}');
  });

  it.each(Object.keys(locales))('%s: no user-visible string says "badge"', (loc) => {
    for (const [key, value] of Object.entries(locales[loc].badgeTrust)) {
      expect(value, `${loc}.${key}`).not.toMatch(/badge/i);
    }
  });

  it.each(Object.keys(locales))('%s: no hard-coded threshold of 5', (loc) => {
    for (const [key, value] of Object.entries(locales[loc].badgeTrust)) {
      expect(value, `${loc}.${key}`).not.toMatch(/(^|\D)5(\D|$)|٥|۵/);
    }
  });

  it('the keys round 5 removed are gone, in every locale', () => {
    for (const loc of Object.keys(locales)) {
      const c = locales[loc].badgeTrust;
      for (const gone of [
        'selfDeclared',
        'communityConfirmed',
        'confirmed',
        'confirmQuestion',
        'ariaConfirmed',
      ]) {
        expect(c, `${loc}.${gone}`).not.toHaveProperty(gone);
      }
    }
  });

  it('the new keys exist in every locale', () => {
    for (const loc of Object.keys(locales)) {
      const c = locales[loc].badgeTrust;
      for (const key of [
        'youConfirmed',
        'confirmBody',
        'confirmedBody',
        'communityLevel',
        'legend',
        'listedByBusiness',
        'closeAction',
      ]) {
        expect(c[key], `${loc}.${key}`).toBeTruthy();
      }
    }
  });
});
