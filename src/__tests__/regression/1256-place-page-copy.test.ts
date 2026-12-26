/**
 * #1256: place page copy. Owner decision 2026-12-26: "Vor Ort geprüft" (no
 * hyphen), "Was wir geprüft haben" (no question mark), "Werte & Ausstattung".
 */
import { describe, it, expect } from 'vitest';
import { de } from '@/translations/de';
import { en } from '@/translations/en';
import { ar } from '@/translations/ar';
import { ur } from '@/translations/ur';

const strings = (obj: object): string[] =>
  Object.values(obj).flatMap((v) => (typeof v === 'string' ? [v] : strings(v)));

describe('#1256 place page copy', () => {
  it('when I open a place page in German, I see every heading in German', () => {
    expect(de.providerDetail.sections.valuesAmenities).toBe('Werte & Ausstattung');
    expect(de.providerDetail.sections.valuesAmenities).toBe(de.suchen.accordions.filter);
    for (const [key, heading] of Object.entries(de.providerDetail.sections)) {
      expect(heading, key).not.toBe(
        en.providerDetail.sections[key as keyof typeof en.providerDetail.sections],
      );
    }
  });

  it('when I read the Halal Check, I see one spelling for the on-site level everywhere', () => {
    expect(de.providerDetail.proofTier.tier2Title).toBe('Vor Ort geprüft');
    // "Vor-Ort-Besuch" is a hyphenated compound noun and stays; only "Vor-Ort " is the second spelling.
    expect(strings(de.providerDetail.proofTier).filter((s) => /Vor-Ort(?!-)/.test(s))).toEqual([]);
  });

  it('when I read the Halal Check headings, they are correct German', () => {
    expect(de.providerDetail.proofTier.whatWeVerified).toBe('Was wir geprüft haben');
  });

  describe('I can check the same three points in the other locales', () => {
    it('English: the "what we verified" heading is a statement without a question mark', () => {
      expect(en.providerDetail.proofTier.whatWeVerified).toBe('What we verified');
    });

    it('English: on-site is spelled "on-site" everywhere in the Halal Check', () => {
      expect(strings(en.providerDetail.proofTier).filter((s) => /onsite/i.test(s))).toEqual([]);
    });

    it('Arabic: the on-site level uses one wording (في الموقع) in the Halal Check', () => {
      expect(ar.providerDetail.proofTier.tier2Title).toContain('في الموقع');
      expect(strings(ar.providerDetail.proofTier).filter((s) => /ميداني/.test(s))).toEqual([]);
    });

    it('Urdu: the on-site level uses one wording (موقع پر) in the Halal Check', () => {
      expect(ur.providerDetail.proofTier.tier2Title).toContain('موقع پر');
      expect(strings(ur.providerDetail.proofTier).filter((s) => /مقامی/.test(s))).toEqual([]);
    });
  });
});
