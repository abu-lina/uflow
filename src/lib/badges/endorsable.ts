/**
 * The five amenities people can confirm: the only hard-coded rule. Everything else (muslim owned, donations,
 * solidarity) stays self-declared. Which provider boolean belongs to a key comes from
 * badge_types.provider_column_name, never from a copy here.
 */
export const ENDORSABLE_BADGE_KEYS = [
  'PRAYER_FRIENDLY',
  'HAS_PARKING',
  'FAMILY_FRIENDLY',
  'WOMEN_FRIENDLY',
  'CHILDREN_FRIENDLY',
] as const;

export type EndorsableBadgeKey = (typeof ENDORSABLE_BADGE_KEYS)[number];

export function isEndorsableKey(value: unknown): value is EndorsableBadgeKey {
  return ENDORSABLE_BADGE_KEYS.some((key) => key === value);
}
