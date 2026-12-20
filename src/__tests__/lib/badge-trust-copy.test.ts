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
  const placeholders = (text: string) => (text.match(/\{\{\w+\}\}/g) ?? []).sort();
  const withPlaceholders = Object.entries(en.badgeTrust as Record<string, string>).filter(
    ([, v]) => placeholders(v).length > 0,
  );

  it('there are placeholder keys to check (the list is derived from en, not typed by hand)', () => {
    expect(withPlaceholders.map(([k]) => k)).toEqual(
      expect.arrayContaining([
        'confirmControl',
        'confirmBody',
        'confirmationsOne',
        'confirmationsOther',
      ]),
    );
  });

  it.each(Object.keys(locales))(
    '%s: every key with a placeholder in en has exactly the same placeholders',
    (loc) => {
      const c = locales[loc].badgeTrust;
      for (const [key, enValue] of withPlaceholders) {
        expect(placeholders(c[key]), `${loc}.${key}`).toEqual(placeholders(enValue));
      }
    },
  );

  it.each(Object.keys(locales))('%s: no key without a placeholder in en gains one', (loc) => {
    const c = locales[loc].badgeTrust;
    for (const [key, value] of Object.entries(en.badgeTrust as Record<string, string>)) {
      if (placeholders(value).length === 0)
        expect(placeholders(c[key]), `${loc}.${key}`).toEqual([]);
    }
  });

  it('the rate-limit sentence does not repeat the "Try again" button label', () => {
    expect(en.badgeTrust.errRateLimited).not.toMatch(/try again/i);
    expect(de.badgeTrust.errRateLimited).not.toMatch(/erneut|nochmal/i);
  });

  // The word "badge" and its local equivalents, in every locale (a Latin-only check misses ar, ur and ps).
  const FORBIDDEN_WORDS = /badge|rozet|شارة|بیج|بادج|نښان/i;
  // The old "self-declared" wording per locale (from the first version of this feature).
  const OLD_SELF_DECLARED = [
    'Self-declared',
    'Selbst angegeben',
    'مُعلَن ذاتيًا',
    'Kendi beyanı',
    'خود اعلان کردہ',
    'پخپله اعلان شوی',
  ];

  it.each(Object.keys(locales))(
    '%s: no user-visible string says "badge" or its local equivalent',
    (loc) => {
      for (const [key, value] of Object.entries(locales[loc].badgeTrust)) {
        expect(value, `${loc}.${key}`).not.toMatch(FORBIDDEN_WORDS);
      }
    },
  );

  it.each(Object.keys(locales))(
    '%s: nothing still says "self-declared" in any locale\'s wording',
    (loc) => {
      for (const [key, value] of Object.entries(locales[loc].badgeTrust)) {
        for (const old of OLD_SELF_DECLARED) expect(value, `${loc}.${key}`).not.toContain(old);
      }
    },
  );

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
