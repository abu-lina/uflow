import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ENDORSABLE_BADGE_KEYS } from '@/lib/badges/endorsable';

// One rule, three places: the key allow-list (code), badge_types.provider_column_name (data, read by the confirm route)
// and the columns migration 172's untick trigger watches. This is the independent statement of what they must agree on.
const EXPECTED: Record<string, string> = {
  PRAYER_FRIENDLY: 'has_prayer_space',
  HAS_PARKING: 'has_parking',
  FAMILY_FRIENDLY: 'family_friendly',
  WOMEN_FRIENDLY: 'women_friendly',
  CHILDREN_FRIENDLY: 'children_friendly',
};
const columns = Object.values(EXPECTED).sort();
const sql = readFileSync(
  join(process.cwd(), 'supabase/migrations/172_issue1152_untick_removes_badge.sql'),
  'utf8',
);
const uniq = (xs: string[]) => Array.from(new Set(xs)).sort();
const all = (re: RegExp, text: string) => Array.from(text.matchAll(re), (m) => m[1]);

describe('endorsable keys, badge_types columns and the 172 trigger agree (drift guard)', () => {
  it('the allow-list is exactly the five expected keys', () => {
    expect([...ENDORSABLE_BADGE_KEYS].sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it('the trigger function matches exactly those five provider columns, once each', () => {
    const found = all(/bt\.provider_column_name = '([a-z_]+)'/g, sql);
    expect(found.slice().sort()).toEqual(columns);
  });

  it('the trigger watches exactly those columns in UPDATE OF and in WHEN', () => {
    const create = sql.slice(sql.indexOf('CREATE TRIGGER trigger_remove_badges_on_amenity_untick'));
    const updateOf =
      /UPDATE OF ([a-z_, ]+) ON/
        .exec(create)?.[1]
        .split(',')
        .map((c) => c.trim()) ?? [];
    expect(updateOf.slice().sort()).toEqual(columns);
    expect(uniq(all(/OLD\.([a-z_]+)\s+IS TRUE/g, create))).toEqual(columns);
    expect(uniq(all(/NEW\.([a-z_]+)\s+IS NOT TRUE/g, create))).toEqual(columns);
  });
});
