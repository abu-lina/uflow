import { describe, expect, it } from 'vitest';
import { mergeDishSuggestions } from '@/features/search/dishSuggestions';
import type { FoodConcept, FoodMenuItem } from '@/services/offers';

const concept = (name_de: string, provider_count: number): FoodConcept => ({
  offer_id: `o:${name_de}`,
  name_de,
  name_en: null,
  provider_count,
});
const menu = (name_de: string, provider_count: number): FoodMenuItem => ({
  name_de,
  name_en: null,
  provider_count,
});

describe('mergeDishSuggestions (#1243)', () => {
  it('keeps the database order: a weak match with more restaurants does not jump above the exact match', () => {
    const result = mergeDishSuggestions([], [menu('Döner', 9), menu('Dürüm Döner', 28)]);
    expect(result.map((r) => r.name_de)).toEqual(['Döner', 'Dürüm Döner']);
  });

  it('shows a dish once when it comes from both sources, with the dish count (the one the result list matches)', () => {
    const result = mergeDishSuggestions(
      [concept('döner', 40), concept('Lahmacun', 3)],
      [menu('Döner', 9)],
    );
    expect(result).toEqual([
      { offer_id: 'mi:Döner', name_de: 'Döner', name_en: null, provider_count: 9 },
      concept('Lahmacun', 3),
    ]);
  });
});
