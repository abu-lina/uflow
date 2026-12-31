// @vitest-environment jsdom
/**
 * #1369: the /providers (city list) ItemList JSON-LD never sends the virtual-venue marker as a street.
 * Seam: renderProvidersPage return value, as in providers-page-h1-structured-data-951.test.tsx.
 */
import { describe, expect, it, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { Children, isValidElement } from 'react';

const base = {
  images: null,
  category_id: 'cat-1',
  address_city: 'Ulm',
  address_zip: '89073',
  address_country: 'DE',
  social_website: null,
  social_instagram: null,
  contact_email: null,
  contact_phone: null,
  location_latitude: null,
  location_longitude: null,
  created_at: null,
  updated_at: null,
  offers_ids: [],
  needs_ids: [],
  type: 'provider' as const,
};

const RESULTS = [
  {
    ...base,
    id: 'loco-ulm',
    name: 'Loco Chicken | Ulm',
    address_street: 'This is a virtual venue',
  },
  { ...base, id: 'fleischgut-ulm', name: 'Fleischgut Celik', address_street: 'Karlstraße 10' },
];

vi.mock('@/services/providers', () => ({
  searchProvidersAndCommunityServices: async () => ({
    results: RESULTS,
    hasMore: false,
    totalCount: 2,
  }),
  getCityCenter: async () => null,
}));
vi.mock('@/services/categories', () => ({ getCategoryById: async () => null }));
vi.mock('@/app/(public)/providers/ProvidersContent', () => ({ ProvidersContent: () => null }));

import { renderProvidersPage } from '@/app/(public)/providers/renderProvidersPage';

function jsonLdText(root: ReactNode): string {
  const walk = (n: ReactNode): string | null => {
    if (!isValidElement(n)) return null;
    const el = n as ReactElement<{
      type?: string;
      children?: ReactNode;
      dangerouslySetInnerHTML?: { __html: string };
    }>;
    if (el.type === 'script' && el.props.type === 'application/ld+json') {
      return el.props.dangerouslySetInnerHTML?.__html ?? String(el.props.children);
    }
    let found: string | null = null;
    Children.forEach(el.props.children, (c) => {
      found ??= walk(c);
    });
    return found;
  };
  const text = walk(root);
  if (!text) throw new Error('no JSON-LD in tree');
  return text;
}

describe('#1369 /providers structured data omits the street for delivery-only listings', () => {
  it('keeps the city, drops the marker street, keeps real streets', async () => {
    const element = await renderProvidersPage({
      searchParams: Promise.resolve({}),
      routeSection: 'food',
      routeCity: 'Ulm',
    });
    const text = jsonLdText(element);
    expect(text).not.toMatch(/virtual venue/i);
    const items = (
      JSON.parse(text) as {
        itemListElement: Array<{ item: { address?: Record<string, string> } }>;
      }
    ).itemListElement;
    expect(items[0].item.address).toMatchObject({ addressLocality: 'Ulm' });
    expect(items[0].item.address?.streetAddress).toBeUndefined();
    expect(items[1].item.address?.streetAddress).toBe('Karlstraße 10');
  });
});
