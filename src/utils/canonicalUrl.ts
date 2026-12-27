/**
 * Canonical URL Utilities (Plan 035 — M2)
 *
 * ADR-005: Public acquisition pages use ISR; UTMs must not create duplicate
 * crawlable URLs. Canonicals strip query strings containing utm_* parameters.
 */

import { listingPath } from '@/lib/listing-address';

import { slugify } from '@/lib/slugify';

const UTM_PARAM_PATTERN = /^utm_/i;

/**
 * Strip UTM query parameters from a URL.
 * Preserves non-UTM parameters. Returns clean URL without trailing `?` if
 * all query params were UTM.
 */
export function stripUtmParams(url: string): string {
  const parsed = new URL(url);
  const keysToDelete: string[] = [];

  parsed.searchParams.forEach((_value, key) => {
    if (UTM_PARAM_PATTERN.test(key)) {
      keysToDelete.push(key);
    }
  });

  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
  }

  return parsed.toString();
}

/**
 * Generate a canonical URL for a city page.
 * Encodes the city name for URL safety and strips trailing slashes from siteUrl.
 */
export function generateCityCanonicalUrl(cityName: string, siteUrl: string): string {
  const base = siteUrl.replace(/\/+$/, '');
  const encoded = encodeURIComponent(cityName.trim());
  return `${base}/city/${encoded}`;
}

/**
 * Generate a canonical URL for a food city page: `<site>/food/<city-slug>`.
 *
 * Unlike `generateCityCanonicalUrl`, the city segment is slugified rather than
 * percent-encoded, so "München" becomes `/food/muenchen` instead of
 * `/food/M%C3%BCnchen`. That matches what `findCityBySlug` resolves and keeps
 * one crawlable URL per city. Idempotent for already-slugified input.
 */
export function generateFoodCityCanonicalUrl(cityName: string, siteUrl: string): string {
  const base = siteUrl.replace(/\/+$/, '');
  return `${base}/food/${slugify(cityName)}`;
}

/**
 * Generate a canonical URL for a food city + category page:
 * `<site>/food/<city-slug>/<category-slug>`. Both segments are slugified.
 */
export function generateFoodCategoryCanonicalUrl(
  cityName: string,
  categorySlug: string,
  siteUrl: string,
): string {
  return `${generateFoodCityCanonicalUrl(cityName, siteUrl)}/${slugify(categorySlug)}`;
}

export function generateProviderCanonicalUrl(providerId: string, siteUrl: string): string {
  const base = siteUrl.replace(/\/+$/, '');
  return `${base}${listingPath(null, providerId)}`;
}
