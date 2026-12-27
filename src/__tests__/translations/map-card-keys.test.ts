import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const LOCALES = ['de', 'en', 'ar', 'tr', 'ur', 'ps'];
const DUPLICATES = ['previewClose', 'halalCheck', 'tierBronze', 'tierSilver', 'tierGold'];

describe('#1249 the map card reuses existing translations', () => {
  it.each(LOCALES)(
    '%s has no duplicate map.* keys for close or the Halal Check level',
    (locale) => {
      const source = fs.readFileSync(path.join(root, `src/translations/${locale}.ts`), 'utf8');
      const map = source.slice(source.indexOf('\n  map: {'));
      const block = map.slice(0, map.indexOf('\n  },'));
      for (const key of DUPLICATES)
        expect(block, `${locale} map.${key}`).not.toMatch(new RegExp(`\\b${key}:`));
    },
  );

  it('the card uses common.close and the ProofTierCard seal alt texts', () => {
    const card = fs.readFileSync(
      path.join(root, 'src/features/search/components/PinPreviewCard.tsx'),
      'utf8',
    );
    expect(card).toContain("'common.close'");
    for (const tier of ['Bronze', 'Silver', 'Gold']) {
      expect(card).toContain(`providerDetail.proofTier.sealAlt${tier}`);
    }
    expect(card).not.toMatch(/map\.(previewClose|halalCheck|tier)/);
  });
});
