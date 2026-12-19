/** The five amenities people can confirm. Everything else (muslim owned, donations, solidarity) stays self-declared. */
export const ENDORSABLE_BADGES = [
  {
    badgeKey: 'PRAYER_FRIENDLY',
    column: 'has_prayer_space',
    editField: 'hasPrayerSpace',
    labelKey: 'providerDetail.amenities.prayerSpace',
  },
  {
    badgeKey: 'HAS_PARKING',
    column: 'has_parking',
    editField: 'hasParking',
    labelKey: 'providerDetail.amenities.parking',
  },
  {
    badgeKey: 'FAMILY_FRIENDLY',
    column: 'family_friendly',
    editField: 'familyFriendly',
    labelKey: 'providerDetail.amenities.familyFriendly',
  },
  {
    badgeKey: 'WOMEN_FRIENDLY',
    column: 'women_friendly',
    editField: 'womenFriendly',
    labelKey: 'providerDetail.amenities.womenFriendly',
  },
  {
    badgeKey: 'CHILDREN_FRIENDLY',
    column: 'children_friendly',
    editField: 'childrenFriendly',
    labelKey: 'providerDetail.amenities.childrenFriendly',
  },
] as const;

export type EndorsableBadgeKey = (typeof ENDORSABLE_BADGES)[number]['badgeKey'];

export function isEndorsableKey(value: unknown): value is EndorsableBadgeKey {
  return ENDORSABLE_BADGES.some((b) => b.badgeKey === value);
}
