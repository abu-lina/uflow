// @vitest-environment jsdom
/**
 * #1285: the community-service images page must keep the photos already stored, whatever shape they are
 * stored in ({urls:[...]}, a JSON string of it, or a plain array), because its save replaces the whole list.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { en } from '@/translations/en';

const stored = vi.hoisted(() => ({ value: null as unknown }));

vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  use: (p: { value: unknown }) => p.value,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/components/layout/HeaderSpacer', () => ({ HeaderSpacer: () => null }));
vi.mock('@/hooks/useBackOrFallback', () => ({ useBackOrParent: () => vi.fn() }));
vi.mock('@/lib/supabase/client', () => {
  const chain = {
    select: () => chain,
    eq: () => chain,
    single: async () => ({ data: { provider_images: stored.value }, error: null }),
  };
  return { supabase: { from: () => chain } };
});
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({
    language: 'en',
    t: (key: string) => {
      let v: unknown = en;
      for (const part of key.split('.')) v = (v as Record<string, unknown>)?.[part];
      return typeof v === 'string' ? v : key;
    },
  }),
}));

import CsEditImagesPage from '@/app/(dashboard)/dashboard/community-services/[id]/edit/images/page';

const UUID = '0b5e3c1a-6f2d-4c8e-9a71-3d2b8e4f5a60';
const URLS = ['https://example.com/a.jpg', 'https://example.com/b.jpg'];

describe('#1285 community-service images page keeps stored photos', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['{urls:[...]}', { urls: URLS }],
    ['a JSON string', JSON.stringify({ urls: URLS })],
    ['a plain array', URLS],
  ])('when photos are stored as %s, they show and a save sends them all', async (_shape, value) => {
    stored.value = value;
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const params = Object.assign(Promise.resolve({ id: UUID }), { value: { id: UUID } });
    await act(async () => {
      render(<CsEditImagesPage params={params} />);
    });
    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: 'Save images' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      communityServiceId: UUID,
      communityServiceImages: URLS,
    });
  });
});
