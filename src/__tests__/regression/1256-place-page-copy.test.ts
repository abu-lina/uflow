/**
 * #1256: place page copy. Owner decision 2026-12-26: "Vor Ort geprüft" (no
 * hyphen), "Was wir geprüft haben" (no question mark), "Werte & Ausstattung".
 */
import { describe, it, expect } from 'vitest';
import { de } from '@/translations/de';
import { en } from '@/translations/en';
import { ar } from '@/translations/ar';
import { tr } from '@/translations/tr';
import { ur } from '@/translations/ur';
import { ps } from '@/translations/ps';

const strings = (obj: object): string[] =>
  Object.values(obj).flatMap((v) => (typeof v === 'string' ? [v] : strings(v)));

// Place-page headings plus the screen-reader region labels. "Halal Check" is a product name and
// is left out on purpose; add any other heading that is meant to stay English here by name.
type Catalog = {
  providerDetail: {
    sections: Record<string, string>;
    container: Record<'supporters' | 'ariaProviderDetails' | 'ariaProviderDetailsLoaded', string>;
  };
};

const headings = (t: Catalog): Record<string, string> => ({
  ...t.providerDetail.sections,
  supporters: t.providerDetail.container.supporters,
  ariaProviderDetails: t.providerDetail.container.ariaProviderDetails,
  ariaProviderDetailsLoaded: t.providerDetail.container.ariaProviderDetailsLoaded,
});

const englishHeadingsIn = (t: Catalog) => {
  const english = headings(en);
  return Object.entries(headings(t)).filter(([key, value]) => value === english[key]);
};

describe('#1256 place page copy', () => {
  it('when I open a place page in German, I see every heading in German', () => {
    expect(de.providerDetail.sections.valuesAmenities).toBe('Werte & Ausstattung');
    expect(de.providerDetail.sections.valuesAmenities).toBe(de.suchen.accordions.filter);
    expect(englishHeadingsIn(de)).toEqual([]);
  });

  it('when I open a place page in German, the values rows and their empty state are German', () => {
    expect(de.providerDetail.amenities.muslimOwned).toBe('Muslimisch geführt');
    expect(de.providerDetail.empty.noValuesAmenities).toBe(
      'Keine Werte oder Ausstattung hinterlegt.',
    );
  });

  it('when I read the Halal Check, I see one spelling for the on-site level everywhere', () => {
    expect(de.providerDetail.proofTier.tier2Title).toBe('Vor Ort geprüft');
    expect(de.providerDetail.proofTier.checkMenuReviewedOnsite).toBe(
      'Vor Ort geprüfte Speisekarte',
    );
    // "Vor-Ort-Besuch" is a hyphenated compound noun and stays; only "Vor-Ort " is the second spelling.
    expect(strings(de.providerDetail.proofTier).filter((s) => /Vor-Ort(?!-)/.test(s))).toEqual([]);
  });

  it('when I read the Halal Check headings, they are correct German', () => {
    expect(de.providerDetail.proofTier.whatWeVerified).toBe('Was wir geprüft haben');
  });

  it('when I read the Halal Check lines, they are correct German', () => {
    expect(de.providerDetail.proofTier.checkSellsNoAlcohol).toBe('Verkauft keinen Alkohol');
    expect(de.providerDetail.proofTier.checkSellsProcessNoAlcohol).toBe(
      'Verkauft und verarbeitet keinen Alkohol',
    );
  });

  describe('I can check the same three points in the other locales', () => {
    it.each([
      ['ar', ar],
      ['tr', tr],
      ['ur', ur],
      ['ps', ps],
    ] as const)('%s: no place-page heading is left in English', (_, t) => {
      expect(englishHeadingsIn(t)).toEqual([]);
    });

    it('English: the "what we verified" heading is a statement without a question mark', () => {
      expect(en.providerDetail.proofTier.whatWeVerified).toBe('What we verified');
    });

    it('English: on-site is spelled "on-site" everywhere in the Halal Check', () => {
      expect(strings(en.providerDetail.proofTier).filter((s) => /onsite/i.test(s))).toEqual([]);
    });

    it('Arabic: the on-site level uses one wording (ميدانياً) in the Halal Check', () => {
      expect(ar.providerDetail.proofTier.tier2Title).toContain('ميدانياً');
      // "الموقع" alone also means "website", so it must not stand for on-site here.
      expect(
        strings(ar.providerDetail.proofTier).filter((s) => /في الموقع|ميدانيًا/.test(s)),
      ).toEqual([]);
      const p = ar.providerDetail.proofTier;
      const onsiteKeys = {
        tier2Title: p.tier2Title,
        sealAltSilver: p.sealAltSilver,
        summarySilver: p.summarySilver,
        summaryGoldCert: p.summaryGoldCert,
        checkMenuReviewedOnsite: p.checkMenuReviewedOnsite,
        checkOnsiteVisit: p.checkOnsiteVisit,
      };
      expect(Object.entries(onsiteKeys).filter(([, s]) => s.includes('الموقع'))).toEqual([]);
    });

    it('Urdu: the on-site level uses one wording (موقع پر) in the Halal Check', () => {
      expect(ur.providerDetail.proofTier.tier2Title).toContain('موقع پر');
      expect(strings(ur.providerDetail.proofTier).filter((s) => /مقامی/.test(s))).toEqual([]);
    });

    it('Turkish and Pashto: the on-site level already uses one wording', () => {
      expect(tr.providerDetail.proofTier.tier2Title).toContain('Yerinde');
      expect(ps.providerDetail.proofTier.tier2Title).toContain('په ځای');
    });
  });
});
