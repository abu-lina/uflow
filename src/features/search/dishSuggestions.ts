import type { FoodConcept, FoodMenuItem } from '@/services/offers';

// #1243: dishes first, in the database's relevance order (no re-sort by count). A concept with the
// same name is dropped: the dish row's count is the one the result list matches.
export function mergeDishSuggestions(
  concepts: FoodConcept[],
  menuItems: FoodMenuItem[],
): FoodConcept[] {
  const seen = new Map<string, FoodConcept>();
  const dishes = menuItems.map((m) => ({ offer_id: `mi:${m.name_de}`, ...m }));
  for (const item of [...dishes, ...concepts]) {
    const key = (item.name_de || '').toLowerCase();
    if (!seen.has(key)) seen.set(key, item);
  }
  return Array.from(seen.values());
}
