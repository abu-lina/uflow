import { describe, it, expect } from 'vitest';
import { ENDORSABLE_BADGES, isEndorsableKey } from '@/lib/badges/endorsable';

describe('endorsable badges (brief: five items, the rest stay self-declared)', () => {
  it('lists exactly prayer space, parking, family, women and children friendly', () => {
    expect(ENDORSABLE_BADGES.map((b) => b.badgeKey).sort()).toEqual([
      'CHILDREN_FRIENDLY',
      'FAMILY_FRIENDLY',
      'HAS_PARKING',
      'PRAYER_FRIENDLY',
      'WOMEN_FRIENDLY',
    ]);
  });

  it('maps each key to its provider boolean column', () => {
    expect(Object.fromEntries(ENDORSABLE_BADGES.map((b) => [b.badgeKey, b.column]))).toEqual({
      PRAYER_FRIENDLY: 'has_prayer_space',
      HAS_PARKING: 'has_parking',
      FAMILY_FRIENDLY: 'family_friendly',
      WOMEN_FRIENDLY: 'women_friendly',
      CHILDREN_FRIENDLY: 'children_friendly',
    });
  });

  it.each(['PRAYER_FRIENDLY', 'HAS_PARKING'])('accepts %s', (k) => {
    expect(isEndorsableKey(k)).toBe(true);
  });

  it.each([
    'MUSLIM_OWNED',
    'SUPPORTS_SADAQAH',
    'ECONOMIC_SOLIDARITY',
    'HALAL',
    '',
    'prayer_friendly',
    null,
    undefined,
    42,
    {},
  ])('rejects %j', (k) => {
    expect(isEndorsableKey(k)).toBe(false);
  });
});
