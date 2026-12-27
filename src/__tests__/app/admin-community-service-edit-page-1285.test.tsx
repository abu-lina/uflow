// @vitest-environment jsdom
/**
 * #1285: the admin community-service edit page, rendered for real with a mocked API.
 * The save body goes through the real server schema, so a field name the server strips fails here.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { en } from '@/translations/en';
import { de } from '@/translations/de';
import { ar } from '@/translations/ar';
import { tr } from '@/translations/tr';
import { ur } from '@/translations/ur';
import { ps } from '@/translations/ps';
import { communityServiceEditUpdateSchema } from '@/lib/validations/adminSchemas';

const catalogs = { en, de, ar, tr, ur, ps } as const;
type Lang = keyof typeof catalogs;
const lang = vi.hoisted(() => ({ current: 'en' as string }));

// React 18.3's runtime has no use() (Next's build does); unwrap the params value the test attaches.
vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  use: (p: { value: unknown }) => p.value,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/features/admin/components/ListingAddressField', () => ({
  ListingAddressField: () => null,
}));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({
    language: lang.current,
    t: (key: string) => {
      let v: unknown = catalogs[lang.current as Lang];
      for (const part of key.split('.')) v = (v as Record<string, unknown>)?.[part];
      return typeof v === 'string' ? v : key;
    },
  }),
}));

import AdminCommunityServiceEditPage from '@/app/(dashboard)/dashboard/community-services/[id]/edit/page';

const UUID = '0b5e3c1a-6f2d-4c8e-9a71-3d2b8e4f5a60';

// Shape of a raw providers row, as GET /api/admin/community-services/[id] returns it.
const ROW = {
  provider_id: UUID,
  provider_name: 'Nachbarschaftshilfe Nord',
  provider_description: 'Hilfe beim Einkaufen',
  listing_type: 'ummah',
  review_status: 'pending',
};

function mockApi() {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      return new Response(JSON.stringify({ data: ROW }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: ROW, canEditListingAddress: false }), {
      status: 200,
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function renderPage(language: Lang = 'en') {
  lang.current = language;
  const fetchMock = mockApi();
  const params = Object.assign(Promise.resolve({ id: UUID }), { value: { id: UUID } });
  await act(async () => {
    render(<AdminCommunityServiceEditPage params={params} />);
  });
  await screen.findByLabelText(/Name/);
  return fetchMock;
}

async function saveAndReadParsedBody(fetchMock: ReturnType<typeof mockApi>) {
  fireEvent.click(screen.getByRole('button', { name: /^(Save|Speichern)$/ }));
  await waitFor(() =>
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true),
  );
  const patch = fetchMock.mock.calls.find(([, i]) => i?.method === 'PATCH');
  return communityServiceEditUpdateSchema.parse(JSON.parse(String(patch?.[1]?.body)));
}

describe('#1285 admin community-service edit page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('when an admin opens a community service with a name and description, both are filled in', async () => {
    await renderPage();
    expect(screen.getByLabelText(/Name/)).toHaveValue('Nachbarschaftshilfe Nord');
    expect(screen.getByLabelText('Description')).toHaveValue('Hilfe beim Einkaufen');
  });

  it('when the admin changes name and description and saves, the server receives the new values', async () => {
    const fetchMock = await renderPage();
    fireEvent.change(screen.getByLabelText(/Name/), { target: { value: 'Neuer Name' } });
    fireEvent.change(screen.getByLabelText('Description'), {
      target: { value: 'Neue Beschreibung' },
    });
    const parsed = await saveAndReadParsedBody(fetchMock);
    expect(parsed.serviceName).toBe('Neuer Name');
    expect(parsed.serviceDescription).toBe('Neue Beschreibung');
  });

  it('when the admin saves without touching name, the name stays as it was', async () => {
    const fetchMock = await renderPage();
    const parsed = await saveAndReadParsedBody(fetchMock);
    expect(parsed.serviceName).toBe('Nachbarschaftshilfe Nord');
  });

  // Literal expected labels, not read back from the catalogs: a catalog value left in English must fail.
  const expected: Record<
    Lang,
    { save: string; approve: string; revision: string; reject: string }
  > = {
    en: { save: 'Save', approve: 'Approve', revision: 'Request revision', reject: 'Reject' },
    de: {
      save: 'Speichern',
      approve: 'Genehmigen',
      revision: 'Überarbeitung anfordern',
      reject: 'Ablehnen',
    },
    ar: { save: 'حفظ', approve: 'موافقة', revision: 'طلب مراجعة', reject: 'رفض' },
    tr: { save: 'Kaydet', approve: 'Onayla', revision: 'Düzeltme iste', reject: 'Reddet' },
    ur: {
      save: 'محفوظ',
      approve: 'منظور کریں',
      revision: 'نظرثانی کی درخواست',
      reject: 'مسترد کریں',
    },
    ps: { save: 'خوندي کړئ', approve: 'تصویب', revision: 'د بیاکتنې غوښتنه', reject: 'رد' },
  };

  it.each(Object.keys(catalogs) as Lang[])(
    'when the UI language is %s, the action buttons and the reject heading use that language',
    async (language) => {
      await renderPage(language);
      const e = expected[language];
      for (const label of [e.save, e.approve, e.revision]) {
        expect(screen.getByRole('button', { name: label })).toBeInTheDocument();
      }
      fireEvent.click(screen.getByRole('button', { name: e.reject }));
      expect(screen.getByRole('heading', { name: e.reject })).toBeInTheDocument();
    },
  );
});
