// @vitest-environment jsdom
/** #1277 round 2: the admin edit page puts the Web address field inside the form's own column (afterFields), so it
 *  follows the form's section spacing instead of sitting below the form's bottom padding. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync('src/features/providers/pages/ProviderEditForm.tsx', 'utf8');
const page = readFileSync('src/app/(dashboard)/dashboard/providers/[id]/edit/page.tsx', 'utf8');

describe('#1277 ProviderEditForm afterFields slot', () => {
  it('renders afterFields as the last child of the fields column (before its pb-24 ends)', () => {
    const column = src.indexOf('flex flex-1 flex-col gap-8 pb-24 pt-8');
    const slot = src.indexOf('{afterFields}');
    const footer = src.indexOf('{cancelUrl ? (');
    expect(column).toBeGreaterThan(-1);
    expect(slot).toBeGreaterThan(column);
    expect(slot).toBeLessThan(footer);
  });

  it('the admin edit page passes the field through afterFields, only for admins', () => {
    expect(page).toMatch(/afterFields=\{\s*canEditListingAddress \?/);
  });
});
