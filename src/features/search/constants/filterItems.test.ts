import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { FILTER_ITEMS, filterItemsForSection } from './filterItems';

const root = path.resolve(__dirname, '../../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');

describe('#1249 which values and amenities a section has: one rule, one place', () => {
  it('food has every item, store has no Muslim Owned, ummah has none', () => {
    expect(filterItemsForSection('food').map((i) => i.key)).toEqual(FILTER_ITEMS.map((i) => i.key));
    expect(filterItemsForSection(undefined)).toHaveLength(FILTER_ITEMS.length);
    expect(filterItemsForSection('store').map((i) => i.key)).not.toContain('muslim');
    expect(filterItemsForSection('store')).toHaveLength(FILTER_ITEMS.length - 1);
    expect(filterItemsForSection('ummah')).toEqual([]);
  });

  it('the filter panel and the map pin adapter both use the helper, with no copy of the rule', () => {
    for (const file of [
      'src/features/search/components/FilterSection.tsx',
      'src/features/search/hooks/useMapDiscovery.ts',
    ]) {
      const source = read(file);
      expect(source, file).toContain('filterItemsForSection');
      expect(source, file).not.toMatch(/key\s*[!=]==\s*'muslim'/);
      expect(source, file).not.toMatch(/===\s*'ummah'/);
    }
  });

  it('FilterSection no longer owns the item list', () => {
    expect(read('src/features/search/components/FilterSection.tsx')).not.toContain(
      'const FILTER_ITEMS',
    );
  });
});
