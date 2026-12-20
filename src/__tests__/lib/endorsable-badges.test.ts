import { describe, it, expect } from 'vitest';
import { ENDORSABLE_BADGE_KEYS, isEndorsableKey } from '@/lib/badges/endorsable';

describe('endorsable badges: the one hard-coded rule is the five keys', () => {
  it('lists exactly prayer space, parking, family, women and children friendly', () => {
    expect([...ENDORSABLE_BADGE_KEYS].sort()).toEqual([
      'CHILDREN_FRIENDLY',
      'FAMILY_FRIENDLY',
      'HAS_PARKING',
      'PRAYER_FRIENDLY',
      'WOMEN_FRIENDLY',
    ]);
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
