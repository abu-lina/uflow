// @vitest-environment jsdom
// #1319: the admin halal page for stores shows the store questions that apply to the store's main
// category (the list comes from the database via GET /api/admin/providers/[id]), the approve gate,
// the "not checked under new rules" flag with contact details, and the "certificate on file" mark.
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockPush, mockToast, VALID_ID } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockToast: { success: vi.fn(), error: vi.fn() },
  VALID_ID: '123e4567-e89b-12d3-a456-426614174000',
}));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...(actual as object), use: <T,>(x: T): T => x };
});
vi.mock('next/navigation', () => ({
  usePathname: () => `/dashboard/providers/${VALID_ID}/edit/halal`,
  useRouter: () => ({ push: mockPush, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@iconify/react', () => ({ Icon: () => <span data-testid="icon" /> }));
vi.mock('sonner', () => ({ toast: mockToast }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${JSON.stringify(vars)}` : key,
  }),
}));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: () => <div /> }));
vi.mock('@/components/layout/HeaderSpacer', () => ({ HeaderSpacer: () => <div /> }));

const mockFetch = vi.fn();
global.fetch = mockFetch;

import EditHalalPage from '@/app/(dashboard)/dashboard/providers/[id]/edit/halal/page';

const BASE = ['no_riba', 'no_gambling_products', 'no_adult_products', 'no_alcohol_tobacco'];
const GROCERY = [...BASE, 'halal_meat_only', 'no_pork_products'];
const CLOTHING = [...BASE, 'modest_clothing'];
const allYes = (qs: string[]) => Object.fromEntries(qs.map((q) => [q, true]));

interface StoreOverrides {
  review_status?: string;
  store_providers?: Record<string, unknown> | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  social_website?: string | null;
}

function storeRow(overrides: StoreOverrides = {}) {
  return {
    provider_id: VALID_ID,
    provider_name: 'Corner Market',
    review_status: 'pending',
    updated_at: '2026-12-01T12:00:00Z',
    listing_type: 'store',
    contact_email: 'shop@example.com',
    contact_phone: '+49 30 1234567',
    social_website: 'https://shop.example.com',
    food_providers: null,
    store_providers: {
      verification_method: 'online',
      has_certificate: false,
      certificate_url: null,
      store_rules_checked_at: null,
      ...allYes(GROCERY),
    },
    ...overrides,
  };
}

function mockRequests(
  row: Record<string, unknown>,
  questions: string[] | null,
  patchResponse?: () => Response,
) {
  mockFetch.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      return Promise.resolve(
        patchResponse?.() ??
          new Response(JSON.stringify({ data: { review_status: 'approved' } }), { status: 200 }),
      );
    }
    if (url === `/api/admin/providers/${VALID_ID}`) {
      return Promise.resolve(
        new Response(JSON.stringify({ data: row, storeHalalQuestions: questions }), {
          status: 200,
        }),
      );
    }
    return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
  });
}

function renderPage() {
  return render(<EditHalalPage params={{ id: VALID_ID } as unknown as Promise<{ id: string }>} />);
}

function approveButton() {
  return screen.findByRole('button', { name: 'adminHalalEdit.review.approve' });
}

function patchBodies() {
  return mockFetch.mock.calls
    .filter(([, init]) => (init as RequestInit)?.method === 'PATCH')
    .map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

/** The radiogroup for one question, found by its question text. */
function questionGroup(question: string) {
  return screen.getByRole('radiogroup', { name: `adminStoreHalal.q.${question}` });
}

function checkedOption(question: string) {
  return within(questionGroup(question))
    .getAllByRole('radio')
    .find((r) => r.getAttribute('aria-checked') === 'true')?.textContent;
}

describe('#1319 admin halal page for stores', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('a pending Lebensmittel store shows the base four plus the two grocery questions with each answer as yes, no or unanswered', async () => {
    mockRequests(
      storeRow({
        store_providers: {
          ...allYes(GROCERY),
          no_adult_products: false,
          halal_meat_only: null,
          store_rules_checked_at: null,
        },
      }),
      GROCERY,
    );
    renderPage();

    await screen.findByRole('radiogroup', { name: 'adminStoreHalal.q.no_riba' });
    for (const q of GROCERY) expect(questionGroup(q)).toBeInTheDocument();
    expect(
      screen.queryByRole('radiogroup', { name: 'adminStoreHalal.q.modest_clothing' }),
    ).toBeNull();
    expect(checkedOption('no_riba')).toBe('halal.attestation.answer.yes');
    expect(checkedOption('no_adult_products')).toBe('halal.attestation.answer.no');
    expect(checkedOption('halal_meat_only')).toBe('adminStoreHalal.answer.unanswered');
    // The food questions are not asked of stores.
    expect(screen.queryByText('halal.attestation.noAlcohol.label')).toBeNull();
  });

  it('a Kleidung & Mode store shows the modest-clothing question and no meat questions', async () => {
    mockRequests(storeRow({ store_providers: { ...allYes(CLOTHING) } }), CLOTHING);
    renderPage();

    await screen.findByRole('radiogroup', { name: 'adminStoreHalal.q.modest_clothing' });
    for (const q of CLOTHING) expect(questionGroup(q)).toBeInTheDocument();
    expect(
      screen.queryByRole('radiogroup', { name: 'adminStoreHalal.q.halal_meat_only' }),
    ).toBeNull();
    expect(
      screen.queryByRole('radiogroup', { name: 'adminStoreHalal.q.no_pork_products' }),
    ).toBeNull();
  });

  it('a store with no store_providers row shows every applicable question as unanswered', async () => {
    mockRequests(storeRow({ store_providers: null }), CLOTHING);
    renderPage();

    await screen.findByRole('radiogroup', { name: 'adminStoreHalal.q.modest_clothing' });
    for (const q of CLOTHING) expect(checkedOption(q)).toBe('adminStoreHalal.answer.unanswered');
  });

  it('when any applicable answer is no or unanswered, approve is disabled and names the questions', async () => {
    mockRequests(
      storeRow({
        store_providers: { ...allYes(GROCERY), no_riba: false, no_pork_products: null },
      }),
      GROCERY,
    );
    renderPage();

    expect(await approveButton()).toBeDisabled();
    const list = screen.getByRole('list', { name: 'adminStoreHalal.cantApprove' });
    expect(within(list).getByText(/adminStoreHalal\.q\.no_riba/)).toBeInTheDocument();
    expect(within(list).getByText(/adminStoreHalal\.q\.no_pork_products/)).toBeInTheDocument();
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
  });

  it('when all applicable answers are yes, approve succeeds and sends the store answers', async () => {
    mockRequests(storeRow(), GROCERY);
    renderPage();

    const approve = await approveButton();
    await waitFor(() => expect(approve).toBeEnabled());
    expect(screen.queryByRole('list', { name: 'adminStoreHalal.cantApprove' })).toBeNull();
    fireEvent.click(approve);
    fireEvent.click(
      await screen.findByRole('button', { name: 'adminHalalEdit.review.approveConfirm.confirm' }),
    );

    await waitFor(() =>
      expect(mockToast.success).toHaveBeenCalledWith('adminHalalEdit.review.approved'),
    );
    const body = patchBodies()[0];
    expect(body.reviewStatus).toBe('approved');
    // Nothing was changed on the page, so no answer is rewritten.
    expect(body.halal.storeAnswers).toEqual({});
    // The food keys are not sent for a store.
    expect(body.halal).not.toHaveProperty('noAlcohol');
  });

  it('answering the last open question in the page enables approve', async () => {
    mockRequests(
      storeRow({ store_providers: { ...allYes(CLOTHING), modest_clothing: null } }),
      CLOTHING,
    );
    renderPage();

    expect(await approveButton()).toBeDisabled();
    fireEvent.click(
      within(questionGroup('modest_clothing')).getByRole('radio', {
        name: 'halal.attestation.answer.yes',
      }),
    );
    await waitFor(async () => expect(await approveButton()).toBeEnabled());
  });

  it('approving after answering one question sends only that answer', async () => {
    mockRequests(
      storeRow({ store_providers: { ...allYes(CLOTHING), modest_clothing: null } }),
      CLOTHING,
    );
    renderPage();

    await screen.findByRole('radiogroup', { name: 'adminStoreHalal.q.modest_clothing' });
    fireEvent.click(
      within(questionGroup('modest_clothing')).getByRole('radio', {
        name: 'halal.attestation.answer.yes',
      }),
    );
    const approve = await approveButton();
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    fireEvent.click(
      await screen.findByRole('button', { name: 'adminHalalEdit.review.approveConfirm.confirm' }),
    );

    await waitFor(() => expect(patchBodies()).toHaveLength(1));
    expect(patchBodies()[0].halal.storeAnswers).toEqual({ modest_clothing: true });
  });

  it('when the server still refuses with HALAL_GATE, the moderator sees the named questions, not a generic error', async () => {
    mockRequests(
      storeRow(),
      GROCERY,
      () =>
        new Response(
          JSON.stringify({
            error:
              'Cannot approve: halal attestation incomplete. denied=[halal_meat_only], unanswered=[no_riba]',
            denied: ['halal_meat_only'],
            unanswered: ['no_riba'],
          }),
          { status: 422 },
        ),
    );
    renderPage();

    const approve = await approveButton();
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    fireEvent.click(
      await screen.findByRole('button', { name: 'adminHalalEdit.review.approveConfirm.confirm' }),
    );

    const list = await screen.findByRole('list', { name: 'adminStoreHalal.cantApprove' });
    expect(within(list).getByText(/adminStoreHalal\.q\.halal_meat_only/)).toBeInTheDocument();
    expect(within(list).getByText(/adminStoreHalal\.q\.no_riba/)).toBeInTheDocument();
    expect(mockToast.success).not.toHaveBeenCalled();
  });

  it('an approved store not checked under the new rules shows the flag and its contact details, and stays approvable', async () => {
    mockRequests(
      storeRow({
        review_status: 'approved',
        store_providers: { ...allYes(GROCERY), store_rules_checked_at: null },
      }),
      GROCERY,
    );
    renderPage();

    expect(await screen.findByText('adminStoreHalal.notCheckedBody')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'shop@example.com' })).toHaveAttribute(
      'href',
      'mailto:shop@example.com',
    );
    expect(screen.getByRole('link', { name: '+49 30 1234567' })).toHaveAttribute(
      'href',
      'tel:+49301234567',
    );
    const site = screen.getByRole('link', { name: 'https://shop.example.com' });
    expect(site).toHaveAttribute('href', 'https://shop.example.com');
    expect(site).toHaveAttribute('target', '_blank');
    // Re-approving records the check, so approve is enabled on an approved but unchecked store.
    await waitFor(async () => expect(await approveButton()).toBeEnabled());
  });

  it('the flag leaves out missing contact fields and says so when there are none', async () => {
    mockRequests(
      storeRow({
        review_status: 'approved',
        contact_email: null,
        contact_phone: null,
        social_website: null,
        store_providers: null,
      }),
      BASE,
    );
    renderPage();

    expect(await screen.findByText('adminStoreHalal.noContact')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /example/ })).toBeNull();
  });

  it('after approving the flagged store with all answers yes, it is checked: no flag, approve disabled again', async () => {
    mockRequests(
      storeRow({
        review_status: 'approved',
        store_providers: { ...allYes(GROCERY), store_rules_checked_at: '2026-12-31T10:00:00Z' },
      }),
      GROCERY,
    );
    renderPage();

    expect(await approveButton()).toBeDisabled();
    expect(screen.queryByText('adminStoreHalal.notCheckedBody')).toBeNull();
  });

  it('a store with a certificate on file: one certificate card in its section, with the note once; not needed for approval', async () => {
    mockRequests(
      storeRow({
        store_providers: {
          ...allYes(GROCERY),
          has_certificate: true,
          certificate_url: 'https://cdn.test/cert.pdf',
        },
      }),
      GROCERY,
    );
    renderPage();

    const card = await screen.findByText('adminHalalEdit.existingCertificate');
    const notes = screen.getAllByText('adminStoreHalal.certificateOptional');
    expect(notes).toHaveLength(1);
    expect(card.compareDocumentPosition(notes[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // No second "uploaded · View" line, so one link to the certificate.
    expect(screen.queryByText('adminStoreHalal.certificateUploaded')).toBeNull();
    expect(
      screen
        .getAllByRole('link')
        .filter((a) => a.getAttribute('href') === `/api/providers/${VALID_ID}/certificate`),
    ).toHaveLength(1);
    await waitFor(async () => expect(await approveButton()).toBeEnabled());
  });

  it('removing the certificate card also removes its note', async () => {
    mockRequests(
      storeRow({
        store_providers: {
          ...allYes(GROCERY),
          has_certificate: true,
          certificate_url: 'https://cdn.test/cert.pdf',
        },
      }),
      GROCERY,
    );
    renderPage();

    const card = await screen.findByText('adminHalalEdit.existingCertificate');
    const remove = card.closest('div.rounded-2xl')?.querySelector('button');
    expect(remove).toBeTruthy();
    fireEvent.click(remove as HTMLButtonElement);
    await waitFor(() =>
      expect(screen.queryByText('adminStoreHalal.certificateOptional')).toBeNull(),
    );
  });

  it('a store without a certificate shows no certificate note and can still be approved', async () => {
    mockRequests(storeRow(), GROCERY);
    renderPage();

    const approve = await approveButton();
    await waitFor(() => expect(approve).toBeEnabled());
    expect(screen.queryByText('adminStoreHalal.certificateOptional')).toBeNull();
  });

  it('each store question card has an anchor, and a #halal-q-<question> link scrolls to that card', async () => {
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.id);
    };
    window.history.replaceState(null, '', '#halal-q-modest_clothing');
    try {
      mockRequests(
        storeRow({ store_providers: { ...allYes(CLOTHING), modest_clothing: null } }),
        CLOTHING,
      );
      renderPage();

      await screen.findByRole('radiogroup', { name: 'adminStoreHalal.q.modest_clothing' });
      expect(questionGroup('modest_clothing').closest('#halal-q-modest_clothing')).not.toBeNull();
      await waitFor(() => expect(scrolled).toContain('halal-q-modest_clothing'));
    } finally {
      Element.prototype.scrollIntoView = original;
      window.history.replaceState(null, '', window.location.pathname);
    }
  });

  it('saving without touching an answer stores no store answers in the draft (absent keys are not sent)', async () => {
    mockRequests(storeRow(), GROCERY);
    renderPage();

    await screen.findByRole('radiogroup', { name: 'adminStoreHalal.q.no_riba' });
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));

    // Save is async (a staged certificate uploads first): wait for the draft to land.
    await waitFor(() =>
      expect(localStorage.getItem(`admin_edit_halal_${VALID_ID}`)).not.toBeNull(),
    );
    const draft = JSON.parse(localStorage.getItem(`admin_edit_halal_${VALID_ID}`) as string);
    expect(draft.storeAnswers ?? {}).toEqual({});
  });

  it('saving after changing one answer stores only that answer in the draft', async () => {
    mockRequests(storeRow(), GROCERY);
    renderPage();

    await screen.findByRole('radiogroup', { name: 'adminStoreHalal.q.no_riba' });
    fireEvent.click(
      within(questionGroup('no_riba')).getByRole('radio', { name: 'halal.attestation.answer.no' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));

    // Save is async (a staged certificate uploads first): wait for the draft to land.
    await waitFor(() =>
      expect(localStorage.getItem(`admin_edit_halal_${VALID_ID}`)).not.toBeNull(),
    );
    const draft = JSON.parse(localStorage.getItem(`admin_edit_halal_${VALID_ID}`) as string);
    expect(draft.storeAnswers).toEqual({ no_riba: false });
  });
});

describe('#1319 halal page states and one blocking list for stores', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('while loading, shows skeleton rows, no food questions, and Save is disabled', async () => {
    mockFetch.mockImplementation(() => new Promise(() => {}));
    const { container } = renderPage();

    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).not.toBeNull());
    expect(screen.queryByText('halal.attestation.noAlcohol.label')).toBeNull();
    expect(screen.getByRole('button', { name: 'common.save' })).toBeDisabled();
  });

  it('after a failed load, shows an inline error with Retry, no food questions; Retry loads the store', async () => {
    let fail = true;
    mockFetch.mockImplementation((url: string) => {
      if (url === `/api/admin/providers/${VALID_ID}` && fail) {
        return Promise.resolve(new Response('{}', { status: 500 }));
      }
      if (url === `/api/admin/providers/${VALID_ID}`) {
        return Promise.resolve(
          new Response(JSON.stringify({ data: storeRow(), storeHalalQuestions: GROCERY }), {
            status: 200,
          }),
        );
      }
      return Promise.resolve(new Response(JSON.stringify({ data: [] }), { status: 200 }));
    });
    renderPage();

    const retry = await screen.findByRole('button', { name: 'common.retry' });
    expect(screen.queryByText('halal.attestation.noAlcohol.label')).toBeNull();
    expect(screen.getByRole('button', { name: 'common.save' })).toBeDisabled();
    fail = false;
    fireEvent.click(retry);

    expect(
      await screen.findByRole('radiogroup', { name: 'adminStoreHalal.q.no_riba' }),
    ).toBeInTheDocument();
  });

  it('a failed store-question lookup shows an inline error with Retry, never the food questions', async () => {
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve(
        new Response(
          JSON.stringify(
            url === `/api/admin/providers/${VALID_ID}`
              ? { data: storeRow(), storeHalalQuestions: null, storeHalalError: true }
              : { data: [] },
          ),
          { status: 200 },
        ),
      ),
    );
    renderPage();

    expect(await screen.findByText('adminStoreHalal.loadError')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'common.retry' })).toBeInTheDocument();
    expect(screen.queryByText('halal.attestation.noAlcohol.label')).toBeNull();
    expect(await approveButton()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'common.save' })).toBeDisabled();
  });

  it('a blocked store shows the blocking questions once, without the food-only copy', async () => {
    mockRequests(
      storeRow({ store_providers: { ...allYes(GROCERY), no_riba: false, halal_meat_only: null } }),
      GROCERY,
    );
    renderPage();

    await screen.findByRole('list', { name: 'adminStoreHalal.cantApprove' });
    expect(screen.getAllByRole('list', { name: 'adminStoreHalal.cantApprove' })).toHaveLength(1);
    expect(screen.queryByText('adminHalalEdit.attestationWarning')).toBeNull();
    expect(screen.queryByText('adminHalalEdit.autoRejectedTitle')).toBeNull();
    expect(screen.queryByText('adminHalalEdit.derivedTierInfo')).toBeNull();
    expect(screen.queryByText(/halal\.admin\.unanswered/)).toBeNull();
  });

  it('the blocking list is in the page content, not in the fixed footer', async () => {
    mockRequests(storeRow({ store_providers: null }), BASE);
    renderPage();

    const list = await screen.findByRole('list', { name: 'adminStoreHalal.cantApprove' });
    const approve = await approveButton();
    // The footer holds the approve button; the list must not share that pinned container.
    expect(approve.closest('footer, [class*="fixed"]')?.contains(list) ?? false).toBe(false);
  });

  it('a HALAL_GATE refusal shows the list once and no generic toast', async () => {
    mockRequests(
      storeRow(),
      GROCERY,
      () =>
        new Response(JSON.stringify({ denied: ['halal_meat_only'], unanswered: [] }), {
          status: 422,
        }),
    );
    renderPage();
    const approve = await approveButton();
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    fireEvent.click(
      await screen.findByRole('button', { name: 'adminHalalEdit.review.approveConfirm.confirm' }),
    );

    await screen.findByRole('list', { name: 'adminStoreHalal.cantApprove' });
    expect(screen.getAllByRole('list', { name: 'adminStoreHalal.cantApprove' })).toHaveLength(1);
    expect(mockToast.error).not.toHaveBeenCalled();
  });

  it('a 422 whose questions cannot be read shows a clear error', async () => {
    mockRequests(
      storeRow(),
      GROCERY,
      () =>
        new Response(JSON.stringify({ error: 'x', denied: [], unanswered: [] }), { status: 422 }),
    );
    renderPage();
    const approve = await approveButton();
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    fireEvent.click(
      await screen.findByRole('button', { name: 'adminHalalEdit.review.approveConfirm.confirm' }),
    );

    expect(await screen.findByText('adminHalalEdit.review.gateBlocked')).toBeInTheDocument();
  });

  it('saving a store draft stores no food answers', async () => {
    mockRequests(storeRow(), GROCERY);
    renderPage();

    await screen.findByRole('radiogroup', { name: 'adminStoreHalal.q.no_riba' });
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
    await waitFor(() =>
      expect(localStorage.getItem(`admin_edit_halal_${VALID_ID}`)).not.toBeNull(),
    );
    const draft = JSON.parse(localStorage.getItem(`admin_edit_halal_${VALID_ID}`) as string);
    expect(draft).not.toHaveProperty('noAlcohol');
    expect(draft).not.toHaveProperty('noPork');
    expect(draft).not.toHaveProperty('noGambling');
  });
});

describe('#1319 review round 2: the reason for a disabled approve is next to the questions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('the blocking list comes right after the store questions, before the verification method', async () => {
    mockRequests(storeRow({ store_providers: { ...allYes(GROCERY), no_riba: false } }), GROCERY);
    renderPage();

    const list = await screen.findByRole('list', { name: 'adminStoreHalal.cantApprove' });
    const lastQuestion = questionGroup('no_pork_products');
    const verification = screen.getByText('createHalal.verificationTitle');
    expect(
      lastQuestion.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      list.compareDocumentPosition(verification) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('blocking question cards are marked as soon as the page loads, not only after a refusal', async () => {
    mockRequests(
      storeRow({ store_providers: { ...allYes(GROCERY), no_riba: false, halal_meat_only: null } }),
      GROCERY,
    );
    renderPage();

    await screen.findByRole('radiogroup', { name: 'adminStoreHalal.q.no_riba' });
    expect(questionGroup('no_riba')).toHaveAttribute('aria-invalid', 'true');
    expect(questionGroup('halal_meat_only')).toHaveAttribute('aria-invalid', 'true');
    expect(questionGroup('no_gambling_products')).not.toHaveAttribute('aria-invalid');
    // Visible too, not only for screen readers.
    expect(questionGroup('no_riba').parentElement).toHaveClass('border-red-300');
    expect(questionGroup('no_gambling_products').parentElement).not.toHaveClass('border-red-300');
  });

  it('after a HALAL_GATE refusal, approve stays off until an answer changes, and the refusal is in a live region', async () => {
    mockRequests(
      storeRow(),
      GROCERY,
      () =>
        new Response(JSON.stringify({ denied: ['no_pork_products'], unanswered: [] }), {
          status: 422,
        }),
    );
    renderPage();
    const approve = await approveButton();
    await waitFor(() => expect(approve).toBeEnabled());
    fireEvent.click(approve);
    fireEvent.click(
      await screen.findByRole('button', { name: 'adminHalalEdit.review.approveConfirm.confirm' }),
    );

    const list = await screen.findByRole('list', { name: 'adminStoreHalal.cantApprove' });
    expect(list.closest('[aria-live="polite"]')).not.toBeNull();
    await waitFor(async () => expect(await approveButton()).toBeDisabled());
    fireEvent.click(
      within(questionGroup('no_pork_products')).getByRole('radio', {
        name: 'halal.attestation.answer.yes',
      }),
    );
    await waitFor(async () => expect(await approveButton()).toBeEnabled());
  });

  it('reject on a store whose question lookup failed sends no food answers', async () => {
    mockFetch.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        return Promise.resolve(new Response(JSON.stringify({ data: {} }), { status: 200 }));
      }
      return Promise.resolve(
        new Response(
          JSON.stringify(
            url === `/api/admin/providers/${VALID_ID}`
              ? { data: storeRow(), storeHalalQuestions: null, storeHalalError: true }
              : { data: [] },
          ),
          { status: 200 },
        ),
      );
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'adminHalalEdit.review.reject' }));
    fireEvent.change(
      await screen.findByPlaceholderText('adminHalalEdit.review.rejectConfirm.reasonPlaceholder'),
      { target: { value: 'duplicate listing' } },
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'adminHalalEdit.review.rejectConfirm.confirm' }),
    );

    await waitFor(() => expect(patchBodies()).toHaveLength(1));
    const { halal } = patchBodies()[0];
    expect(halal).not.toHaveProperty('noAlcohol');
    expect(halal).not.toHaveProperty('noPork');
    expect(halal).not.toHaveProperty('noGambling');
  });
});

describe('#1319 food providers keep their screen', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('a food provider shows the three food questions and no store questions or store flag', async () => {
    mockRequests(
      {
        ...storeRow(),
        listing_type: 'food',
        review_status: 'approved',
        store_providers: null,
        food_providers: { no_alcohol: true, no_pork: true, no_gambling: true },
      },
      null,
    );
    renderPage();

    expect(await screen.findByText('halal.attestation.noAlcohol.label')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: /adminStoreHalal/ })).toBeNull();
    expect(screen.queryByText('adminStoreHalal.notCheckedBody')).toBeNull();
    expect(await approveButton()).toBeDisabled();
  });
});
