// @vitest-environment jsdom
// #1319: a pending store in the review queue is approved on its halal page (its questions depend
// on the category), so the row links there instead of showing the three food answers. Food rows
// keep their screen. A failed reject shows an error for both.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';

import { ProviderReviewQueue } from '../ProviderReviewQueue';

vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ t: (key: string) => key }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const fetchMock = vi.fn();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const row = (listing_type: string) => ({
  provider_id: `${listing_type}-1`,
  provider_name: `${listing_type} row`,
  address_city: 'Berlin',
  created_at: '2026-01-01T00:00:00Z',
  review_status: 'pending',
  screening_status: 'clear',
  screening_flags: [],
  enrichment_links: [],
  listing_type,
});

function queueWith(listingType: string) {
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') return Promise.resolve(json({ error: 'boom' }, 500));
    return Promise.resolve(
      json({
        data: [row(listingType)],
        pagination: { total: 1, limit: 50, offset: 0, hasMore: false },
      }),
    );
  });
  render(<ProviderReviewQueue />);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ProviderReviewQueue store/food split (#1319)', () => {
  it('a store row links to its halal page and shows no food answers and no approve', async () => {
    queueWith('store');
    fireEvent.click(await screen.findByText('store row'));

    expect(screen.getByRole('link', { name: 'adminStoreHalal.openReview' })).toHaveAttribute(
      'href',
      '/dashboard/providers/store-1/edit/halal',
    );
    expect(screen.queryByText('providerReview.halalAttestation')).toBeNull();
    expect(screen.queryByRole('button', { name: 'providerReview.approve' })).toBeNull();
    expect(screen.getByRole('button', { name: 'providerReview.reject' })).toBeTruthy();
  });

  it('a food row keeps the three food answers and approve', async () => {
    queueWith('food');
    fireEvent.click(await screen.findByText('food row'));

    expect(screen.getByText('providerReview.halalAttestation')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'providerReview.approve' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'adminStoreHalal.openReview' })).toBeNull();
  });

  it.each(['store', 'food'])('a failed reject on a %s row shows an error', async (type) => {
    queueWith(type);
    fireEvent.click(await screen.findByText(`${type} row`));
    fireEvent.click(screen.getByRole('button', { name: 'providerReview.reject' }));
    fireEvent.change(screen.getByLabelText('providerReview.rejectPlaceholder'), {
      target: { value: 'not halal' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'providerReview.submitReject' }));

    expect(await screen.findByText('providerReview.actionError')).toBeTruthy();
  });
});
