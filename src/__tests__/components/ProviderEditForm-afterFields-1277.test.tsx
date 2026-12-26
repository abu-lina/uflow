// @vitest-environment jsdom
/**
 * #1277: the admin provider edit page puts the Web address field in the form's own column (afterFields) for admins,
 * and renders nothing at all for anyone else. Rendered through the real page; the form is a stub that shows its
 * afterFields slot, so the test reads what the page decided, not source text.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';

import { en } from '@/translations/en';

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
vi.mock('@/components/layout/HeaderSpacer', () => ({ HeaderSpacer: () => null }));
vi.mock('@/features/admin/components/DeleteProviderModal', () => ({
  DeleteProviderModal: () => null,
}));
vi.mock('@/features/providers/pages/ProviderEditForm', () => ({
  ProviderEditForm: ({ afterFields }: { afterFields?: React.ReactNode }) => (
    <form data-testid="provider-form">{afterFields}</form>
  ),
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

import AdminProviderEditPage from '@/app/(dashboard)/dashboard/providers/[id]/edit/page';

const UUID = '11111111-2222-3333-4444-555555555555';

async function renderAs(canEditListingAddress: boolean) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            data: {
              provider_id: UUID,
              provider_name: 'Antep Sofrasi',
              listing_type: 'food',
              listing_address: 'antep-sofrasi-stuttgart',
            },
            hasPendingHalalCandidates: false,
            canEditListingAddress,
          }),
          { status: 200 },
        ),
    ),
  );
  const params = Object.assign(Promise.resolve({ id: UUID }), { value: { id: UUID } });
  await act(async () => {
    render(<AdminProviderEditPage params={params} />);
  });
  return screen.findByTestId('provider-form');
}

describe('#1277 admin provider edit page: Web address field', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('an admin gets the field inside the form column', async () => {
    const form = await renderAs(true);
    expect(form).toContainElement(screen.getByLabelText('Web address'));
  });

  it('a non-admin (moderator) gets nothing at all: no field, no label, no wrapper', async () => {
    const form = await renderAs(false);
    expect(form).toBeEmptyDOMElement();
    expect(screen.queryByText('Web address')).toBeNull();
  });
});
