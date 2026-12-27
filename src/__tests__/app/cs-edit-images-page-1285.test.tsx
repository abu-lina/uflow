// @vitest-environment jsdom
/**
 * #1285: the community-service images page must keep the photos already stored, whatever shape they are
 * stored in ({urls:[...]}, a JSON string of it, or a plain array), because its save replaces the whole list.
 * If the current photos could not be loaded, saving is blocked: a save would replace them with nothing.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { en } from '@/translations/en';

vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  use: (p: { value: unknown }) => p.value,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/components/layout/HeaderSpacer', () => ({ HeaderSpacer: () => null }));
vi.mock('@/hooks/useBackOrFallback', () => ({ useBackOrParent: () => vi.fn() }));
// The page must not read photos with the browser client (RLS can hide a pending listing's row).
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: () => {
      throw new Error('images page must load through the admin API');
    },
  },
}));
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

function mockApi(status: number, body: unknown) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
    init?.method === 'PATCH'
      ? new Response('{}', { status: 200 })
      : url === `/api/admin/community-services/${UUID}`
        ? new Response(JSON.stringify(body), { status })
        : new Response('{}', { status: 404 }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const patchBodies = (fetchMock: ReturnType<typeof mockApi>) =>
  fetchMock.mock.calls
    .filter(([, init]) => init?.method === 'PATCH')
    .map(([, init]) => JSON.parse(String(init?.body)));

async function renderPage() {
  const params = Object.assign(Promise.resolve({ id: UUID }), { value: { id: UUID } });
  await act(async () => {
    render(<CsEditImagesPage params={params} />);
  });
}

describe('#1285 community-service images page keeps stored photos', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['{urls:[...]}', { urls: URLS }],
    ['a JSON string', JSON.stringify({ urls: URLS })],
    ['a plain array', URLS],
  ])('when photos are stored as %s, they show and a save sends them all', async (_shape, value) => {
    const fetchMock = mockApi(200, { data: { provider_id: UUID, provider_images: value } });
    await renderPage();
    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));

    fireEvent.click(screen.getByRole('button', { name: 'Save images' }));
    await waitFor(() => expect(patchBodies(fetchMock)).toHaveLength(1));
    expect(patchBodies(fetchMock)[0]).toEqual({
      communityServiceId: UUID,
      communityServiceImages: URLS,
    });
  });

  it('when one photo is stored as a bare URL string, it shows and a save keeps it', async () => {
    const fetchMock = mockApi(200, { data: { provider_id: UUID, provider_images: URLS[0] } });
    await renderPage();
    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Save images' }));
    await waitFor(() => expect(patchBodies(fetchMock)).toHaveLength(1));
    expect(patchBodies(fetchMock)[0].communityServiceImages).toEqual([URLS[0]]);
  });

  it('when the current photos cannot be loaded, the admin sees an error and Save sends nothing', async () => {
    const fetchMock = mockApi(500, { error: 'Failed' });
    await renderPage();
    expect(await screen.findByText(en.editProvider.editImages.loadError)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save images' }));
    await act(async () => {});
    expect(patchBodies(fetchMock)).toHaveLength(0);
  });

  it.each([
    ['[{url}]', [{ url: URLS[0] }]],
    ['{images:[...]}', { images: URLS }],
  ])(
    'when photos are stored in an unknown shape (%s), the admin sees an error and Save sends nothing',
    async (_shape, value) => {
      const fetchMock = mockApi(200, { data: { provider_id: UUID, provider_images: value } });
      await renderPage();
      expect(await screen.findByText(en.editProvider.editImages.loadError)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Save images' }));
      await act(async () => {});
      expect(patchBodies(fetchMock)).toHaveLength(0);
    },
  );

  it('when a stored photo is not https://, the admin sees why Save is blocked; removing it unblocks the save', async () => {
    const fetchMock = mockApi(200, {
      data: {
        provider_id: UUID,
        provider_images: { urls: [URLS[0], 'http://example.com/old.jpg'] },
      },
    });
    await renderPage();
    expect(
      await screen.findByText(en.editProvider.editImages.invalidStoredUrl),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save images' }));
    await act(async () => {});
    expect(patchBodies(fetchMock)).toHaveLength(0);

    const httpPreview = screen.getByAltText('Preview 2').parentElement as HTMLElement;
    fireEvent.click(httpPreview.querySelector('button') as HTMLButtonElement);
    expect(screen.queryByText(en.editProvider.editImages.invalidStoredUrl)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save images' }));
    await waitFor(() => expect(patchBodies(fetchMock)).toHaveLength(1));
    expect(patchBodies(fetchMock)[0].communityServiceImages).toEqual([URLS[0]]);
  });

  it('when the admin removes every photo on purpose and saves, the list is cleared', async () => {
    const fetchMock = mockApi(200, {
      data: { provider_id: UUID, provider_images: { urls: URLS } },
    });
    await renderPage();
    await waitFor(() => expect(screen.getAllByRole('img')).toHaveLength(2));
    for (const alt of ['Preview 2', 'Preview 1']) {
      const preview = screen.getByAltText(alt).parentElement as HTMLElement;
      fireEvent.click(preview.querySelector('button') as HTMLButtonElement);
    }
    fireEvent.click(screen.getByRole('button', { name: 'Save images' }));
    await waitFor(() => expect(patchBodies(fetchMock)).toHaveLength(1));
    expect(patchBodies(fetchMock)[0]).toEqual({
      communityServiceId: UUID,
      communityServiceImages: null,
    });
  });
});
