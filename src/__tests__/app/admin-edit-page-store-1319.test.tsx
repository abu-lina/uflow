// @vitest-environment jsdom
// #1319: the admin provider edit page for stores: approve follows the store gate with the
// blocking questions named, a 422 shows the same list (or a clear error), the not-checked banner
// and certificate mark, food enrichment suggestions never block a store, and after a save the
// stored status is shown (migration 180 can re-check a category change at commit).
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockPush, mockReplace, mockToast, VALID_ID, submitData } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockReplace: vi.fn(),
  mockToast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
  VALID_ID: '123e4567-e89b-12d3-a456-426614174000',
  submitData: {} as Record<string, unknown>,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, replace: mockReplace, prefetch: vi.fn() }),
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ t: (key: string) => key }),
}));
vi.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({ user: null, isLoading: false }),
}));
vi.mock('sonner', () => ({ toast: mockToast }));
vi.mock('@iconify/react', () => ({ Icon: () => <span /> }));
vi.mock('react', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  use: <T,>(x: T): T => x,
}));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: () => <div /> }));
vi.mock('@/features/providers/pages/ProviderEditForm', () => ({
  ProviderEditForm: ({
    onSubmitForm,
    reviewFooter,
  }: {
    onSubmitForm: (d: Record<string, unknown>) => Promise<void>;
    reviewFooter?: React.ReactNode;
  }) => (
    <>
      <button type="button" onClick={() => onSubmitForm(submitData)}>
        submit-form
      </button>
      {/* The real form renders reviewFooter in its bottom bar, above Save (FooterAction topRow). */}
      <div data-testid="form-footer-top-row">{reviewFooter}</div>
    </>
  ),
}));

const mockFetch = vi.fn();
global.fetch = mockFetch;

import AdminProviderEditPage from '@/app/(dashboard)/dashboard/providers/[id]/edit/page';

const BASE = ['no_riba', 'no_gambling_products', 'no_adult_products', 'no_alcohol_tobacco'];
const GROCERY = [...BASE, 'halal_meat_only', 'no_pork_products'];
const allYes = (qs: string[]) => Object.fromEntries(qs.map((q) => [q, true]));

interface Setup {
  row?: Record<string, unknown>;
  questions?: string[] | null;
  storeHalalError?: boolean;
  pendingHalal?: boolean;
  review?: () => Response;
  edit?: () => Response;
}

function setup({
  row = {},
  questions = GROCERY,
  storeHalalError,
  pendingHalal,
  review,
  edit,
}: Setup) {
  mockFetch.mockImplementation((url: string) => {
    if (url === '/api/admin/review-provider') {
      return Promise.resolve(
        review?.() ?? new Response(JSON.stringify({ data: {} }), { status: 200 }),
      );
    }
    if (url === '/api/admin/edit-provider') {
      return Promise.resolve(
        edit?.() ??
          new Response(JSON.stringify({ data: { review_status: 'approved' } }), { status: 200 }),
      );
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          data: {
            provider_id: VALID_ID,
            provider_name: 'Corner Market',
            listing_type: 'store',
            review_status: 'pending',
            contact_email: 'shop@example.com',
            contact_phone: '+49 30 1234567',
            social_website: 'https://shop.example.com',
            store_providers: { ...allYes(GROCERY), store_rules_checked_at: null },
            ...row,
          },
          hasPendingHalalCandidates: pendingHalal ?? false,
          canEditListingAddress: false,
          storeHalalQuestions: questions,
          ...(storeHalalError ? { storeHalalError: true } : {}),
        }),
        { status: 200 },
      ),
    );
  });
  return render(
    <AdminProviderEditPage params={{ id: VALID_ID } as unknown as Promise<{ id: string }>} />,
  );
}

const approve = () => screen.findByRole('button', { name: 'adminHalalEdit.review.approve' });

/** Approve opens the confirm modal, as on the halal page. */
async function approveAndConfirm() {
  const button = await approve();
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  fireEvent.click(
    await screen.findByRole('button', { name: 'adminHalalEdit.review.approveConfirm.confirm' }),
  );
}
const gateList = () => screen.findByRole('list', { name: 'adminStoreHalal.cantApprove' });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(submitData, {
    providerName: 'Corner Market',
    listingType: 'store',
    categoryId: '223e4567-e89b-12d3-a456-426614174001',
    images: '',
    noAlcohol: null,
    noPork: null,
    noGambling: null,
  });
});

describe('#1319 admin edit page for stores', () => {
  it('when any applicable answer is no or unanswered, approve is disabled and names the questions', async () => {
    setup({
      row: { store_providers: { ...allYes(GROCERY), no_riba: false, halal_meat_only: null } },
    });

    expect(await approve()).toBeDisabled();
    const items = within(await gateList()).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('adminStoreHalal.q.no_riba');
    expect(items[1]).toHaveTextContent('adminStoreHalal.q.halal_meat_only');
  });

  it('approve and reject sit in the bottom bar above Save; there is no top strip, and the list stays in the content', async () => {
    const { container } = setup({ row: { store_providers: null } });

    const list = await gateList();
    const footerRow = screen.getByTestId('form-footer-top-row');
    expect(
      within(footerRow).getByRole('button', { name: 'adminHalalEdit.review.approve' }),
    ).toBeTruthy();
    expect(
      within(footerRow).getByRole('button', { name: 'adminHalalEdit.review.reject' }),
    ).toBeTruthy();
    expect(footerRow.contains(list)).toBe(false);
    expect(container.querySelector('.sticky')).toBeNull();
    expect(screen.queryByRole('button', { name: 'providerReview.approve' })).toBeNull();
  });

  it('when all applicable answers are yes, approve is enabled', async () => {
    setup({});
    await waitFor(async () => expect(await approve()).toBeEnabled());
    expect(screen.queryByRole('list', { name: 'adminStoreHalal.cantApprove' })).toBeNull();
  });

  it('pending food enrichment suggestions do not disable approve for a store', async () => {
    setup({ pendingHalal: true });
    await waitFor(async () => expect(await approve()).toBeEnabled());
  });

  it('when the server refuses with HALAL_GATE, the moderator sees the named questions', async () => {
    setup({
      review: () =>
        new Response(JSON.stringify({ denied: ['no_pork_products'], unanswered: [] }), {
          status: 422,
        }),
    });
    await approveAndConfirm();

    const items = within(await gateList()).getAllByRole('listitem');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('adminStoreHalal.q.no_pork_products');
  });

  it('a 422 whose questions cannot be read still shows a clear error', async () => {
    setup({
      review: () =>
        new Response(JSON.stringify({ error: 'x', denied: [], unanswered: [] }), { status: 422 }),
    });
    await approveAndConfirm();

    expect(await screen.findByText('providerReview.halalGate')).toBeInTheDocument();
  });

  it('a failed store-question lookup says so and keeps approve disabled', async () => {
    setup({ questions: null, storeHalalError: true });

    expect(await screen.findByText('adminStoreHalal.loadError')).toBeInTheDocument();
    expect(await approve()).toBeDisabled();
  });

  it('an approved store not checked under the new rules shows the banner with contact links', async () => {
    setup({ row: { review_status: 'approved' } });

    expect(await screen.findByText('adminStoreHalal.notCheckedBody')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'shop@example.com' })).toHaveAttribute(
      'href',
      'mailto:shop@example.com',
    );
    expect(screen.getByRole('link', { name: '+49 30 1234567' })).toHaveAttribute(
      'href',
      'tel:+49301234567',
    );
  });

  it('a store with a certificate on file shows no certificate badge on /edit (it lives in the halal page section)', async () => {
    setup({
      row: {
        store_providers: {
          ...allYes(GROCERY),
          has_certificate: true,
          certificate_url: 'https://cdn.test/c.pdf',
        },
      },
    });
    await approve();
    expect(screen.queryByText('adminStoreHalal.certificateOnFile')).toBeNull();
    expect(screen.queryByText('adminStoreHalal.certificateUploaded')).toBeNull();
  });

  it('the blocking list says where to answer and links to the first blocking question on the halal page', async () => {
    // Question order decides "first": no_gambling_products (unanswered) comes before halal_meat_only (no).
    setup({
      row: {
        store_providers: {
          ...allYes(GROCERY),
          no_gambling_products: null,
          halal_meat_only: false,
        },
      },
    });

    const list = await gateList();
    expect(screen.getByText('adminStoreHalal.answerOnHalalPage')).toBeInTheDocument();
    const open = screen.getByRole('link', { name: 'adminStoreHalal.openHalalCheck' });
    expect(open).toHaveAttribute(
      'href',
      `/dashboard/providers/${VALID_ID}/edit/halal#halal-q-no_gambling_products`,
    );
    // Part of the same box as the list.
    expect(list.parentElement?.contains(open)).toBe(true);
  });

  it('a store with nothing blocking shows no Open Halal check link', async () => {
    setup({});
    await approve();
    expect(screen.queryByRole('link', { name: 'adminStoreHalal.openHalalCheck' })).toBeNull();
  });

  it('after a save the stored status is shown: a store re-checked to needs_revision says so', async () => {
    setup({
      row: {
        review_status: 'approved',
        store_providers: { ...allYes(GROCERY), store_rules_checked_at: 'x' },
      },
      edit: () =>
        new Response(JSON.stringify({ data: { review_status: 'needs_revision' } }), {
          status: 200,
        }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'submit-form' }));

    await waitFor(() =>
      expect(mockToast.warning).toHaveBeenCalledWith('adminStoreHalal.needsRevisionAfterSave'),
    );
  });

  it('a store save sends no food answers', async () => {
    setup({});
    fireEvent.click(await screen.findByRole('button', { name: 'submit-form' }));

    await waitFor(() =>
      expect(mockFetch.mock.calls.some(([u]) => u === '/api/admin/edit-provider')).toBe(true),
    );
    const call = mockFetch.mock.calls.find(([u]) => u === '/api/admin/edit-provider');
    const body = JSON.parse((call?.[1] as RequestInit).body as string);
    expect(body).not.toHaveProperty('noAlcohol');
    expect(body).not.toHaveProperty('noPork');
    expect(body).not.toHaveProperty('noGambling');
  });
});

describe('#1319 review round 2 on /edit', () => {
  it('a failed store-question lookup offers Retry, and Retry loads the store', async () => {
    let calls = 0;
    mockFetch.mockImplementation(() => {
      calls += 1;
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: {
              provider_id: VALID_ID,
              provider_name: 'Corner Market',
              listing_type: 'store',
              review_status: 'pending',
              store_providers: allYes(GROCERY),
            },
            storeHalalQuestions: calls === 1 ? null : GROCERY,
            ...(calls === 1 ? { storeHalalError: true } : {}),
          }),
          { status: 200 },
        ),
      );
    });
    render(
      <AdminProviderEditPage params={{ id: VALID_ID } as unknown as Promise<{ id: string }>} />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'common.retry' }));
    await waitFor(() => expect(screen.queryByText('adminStoreHalal.loadError')).toBeNull());
    await waitFor(async () => expect(await approve()).toBeEnabled());
  });
});

describe('#1319 final round on /edit', () => {
  it('after a refused approve, the named list is scrolled into view and focused', async () => {
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      setup({
        review: () =>
          new Response(JSON.stringify({ denied: ['no_pork_products'], unanswered: [] }), {
            status: 422,
          }),
      });
      await approveAndConfirm();

      const list = await gateList();
      await waitFor(() => expect(document.activeElement?.contains(list)).toBe(true));
      expect(scrolled.some((el) => el.contains(list))).toBe(true);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('after a failed approve, the error is scrolled into view and focused', async () => {
    const scrolled: Element[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
    try {
      setup({ review: () => new Response('{}', { status: 500 }) });
      await approveAndConfirm();

      const error = await screen.findByText('providerReview.actionError');
      await waitFor(() => expect(document.activeElement?.contains(error)).toBe(true));
      expect(scrolled.some((el) => el.contains(error))).toBe(true);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('while a Retry of the store-question lookup runs, approve stays disabled', async () => {
    let calls = 0;
    mockFetch.mockImplementation(() => {
      calls += 1;
      if (calls > 1) return new Promise(() => {}); // the retry never answers
      return Promise.resolve(
        new Response(
          JSON.stringify({
            data: {
              provider_id: VALID_ID,
              provider_name: 'Corner Market',
              listing_type: 'store',
              review_status: 'pending',
              store_providers: allYes(GROCERY),
            },
            storeHalalQuestions: null,
            storeHalalError: true,
          }),
          { status: 200 },
        ),
      );
    });
    render(
      <AdminProviderEditPage params={{ id: VALID_ID } as unknown as Promise<{ id: string }>} />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'common.retry' }));
    await waitFor(() => expect(screen.queryByText('adminStoreHalal.loadError')).toBeNull());
    expect(await approve()).toBeDisabled();
  });
});

describe('#1319 admin edit page for food', () => {
  it('pending halal enrichment suggestions still disable approve for a food provider, and say why', async () => {
    setup({
      row: { listing_type: 'food', store_providers: null },
      questions: null,
      pendingHalal: true,
    });
    expect(await approve()).toBeDisabled();
    expect(await approve()).toHaveAttribute('title', 'providerReview.halalGateTooltip');
    expect(screen.queryByRole('list', { name: 'adminStoreHalal.cantApprove' })).toBeNull();
  });

  it('a food save that comes back needs_revision shows no store notice', async () => {
    setup({
      row: { listing_type: 'food', review_status: 'approved', store_providers: null },
      questions: null,
      edit: () =>
        new Response(JSON.stringify({ data: { review_status: 'needs_revision' } }), {
          status: 200,
        }),
    });
    submitData.listingType = 'food';
    fireEvent.click(await screen.findByRole('button', { name: 'submit-form' }));

    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(mockToast.warning).not.toHaveBeenCalled();
  });

  it('a food save still sends the food answers', async () => {
    setup({ row: { listing_type: 'food', store_providers: null }, questions: null });
    submitData.listingType = 'food';
    fireEvent.click(await screen.findByRole('button', { name: 'submit-form' }));

    await waitFor(() =>
      expect(mockFetch.mock.calls.some(([u]) => u === '/api/admin/edit-provider')).toBe(true),
    );
    const call = mockFetch.mock.calls.find(([u]) => u === '/api/admin/edit-provider');
    expect(JSON.parse((call?.[1] as RequestInit).body as string)).toHaveProperty('noAlcohol');
  });
});
