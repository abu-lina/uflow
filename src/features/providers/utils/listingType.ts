export type ListingType = 'food' | 'store' | 'ummah';

/**
 * Fallback for categories whose live `applicable_section` cannot be mapped to
 * a listing type ('all', the schema default, lands here). Keyed off the
 * category `slug` — the one stable identifier across environments, since
 * category ids diverge between prod, dev and local. Values measured from 569
 * existing prod providers on these categories (#606 gate decision).
 * German-slug aliases cover environments where `slug` was never backfilled.
 */
const UNMAPPED_SECTION_CATEGORY_LISTING: Record<string, ListingType> = {
  'food-drink': 'food',
  'essen-trinken': 'food',
  'crafts-repair': 'store',
  'handwerk-reparatur': 'store',
  education: 'store',
  'bildung-lernen': 'store',
  other: 'food',
  sonstiges: 'food',
  services: 'store',
  dienstleistungen: 'store',
  'community-support': 'ummah',
  'gemeinschaft-spenden': 'ummah',
};

/** Same slug recipe as migration 125: lowercase, umlauts expanded, runs of
 * non-alphanumerics collapsed to '-'. */
function slugifyCategoryName(name: string): string {
  return name
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/Ä/g, 'ae')
    .replace(/Ö/g, 'oe')
    .replace(/Ü/g, 'ue')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

interface CategoryListingFields {
  applicable_section?: string | null;
  slug?: string | null;
  name_en?: string | null;
  name_de?: string | null;
}

/**
 * Listing type of a category: live applicable_section, then the slug-keyed
 * fallback map. Returns null when neither resolves; callers decide the
 * default (the server defaults to 'food', #606).
 */
export function listingTypeForCategory(category: CategoryListingFields): ListingType | null {
  const section = category.applicable_section;
  if (section === 'food' || section === 'store' || section === 'ummah') return section;

  const slugCandidates = [category.slug, category.name_en, category.name_de]
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .map((v) => slugifyCategoryName(v));
  for (const candidate of slugCandidates) {
    const mapped = UNMAPPED_SECTION_CATEGORY_LISTING[candidate];
    if (mapped) return mapped;
  }
  return null;
}

/** Offers and needs belong to store and ummah providers; food providers have
 * neither (#1038). Returns null while the category is unknown (not loaded, or
 * the fetch failed) so callers can block instead of failing open. A found
 * category with no mappable type counts as food, matching the server default. */
export function hasOffersAndNeeds(category: CategoryListingFields | undefined): boolean | null {
  if (!category) return null;
  const listingType = listingTypeForCategory(category);
  return listingType === 'store' || listingType === 'ummah';
}
