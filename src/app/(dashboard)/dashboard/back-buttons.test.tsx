// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import ProviderReviewPage from './providers/review/page';
import HalalReviewPage from './halal-review/page';
import EnrichmentPage from './enrichment/page';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/providers/LanguageProvider', () => ({ useLanguage: () => ({ t: (k: string) => k }) }));
vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({ onBack }: { onBack: () => void }) => (
    <button type="button" onClick={onBack}>
      header back
    </button>
  ),
}));
vi.mock('@/features/admin/components/ProviderReviewQueue', () => ({
  ProviderReviewQueue: ({ onBack }: { onBack: () => void }) => (
    <button type="button" onClick={onBack}>
      queue back
    </button>
  ),
}));
vi.mock('@/features/admin/components/HalalReviewQueue', () => ({ HalalReviewQueue: () => null }));
vi.mock('@/features/admin/components/EnrichmentReviewPanel', () => ({
  EnrichmentReviewPanel: () => null,
}));

afterEach(() => {
  cleanup();
  push.mockReset();
});

// Pages that exist: `/` (home) and the review queue. `/dashboard` itself only redirects.
describe('#1376 admin back buttons land on an existing page', () => {
  it('when I click back on the review page (mobile header), I land on the home page', () => {
    render(<ProviderReviewPage />);
    fireEvent.click(screen.getByText('header back'));
    expect(push).toHaveBeenCalledWith('/');
  });

  it('when I click back on the review page (desktop queue), I land on the home page', () => {
    render(<ProviderReviewPage />);
    fireEvent.click(screen.getByText('queue back'));
    expect(push).toHaveBeenCalledWith('/');
  });

  it('when I click back on the halal review page, I land on the review queue', () => {
    render(<HalalReviewPage />);
    fireEvent.click(screen.getByText('header back'));
    expect(push).toHaveBeenCalledWith('/dashboard/providers/review');
  });

  it('when I click back on the enrichment page, I land on the review queue', () => {
    render(<EnrichmentPage />);
    fireEvent.click(screen.getByText('header back'));
    expect(push).toHaveBeenCalledWith('/dashboard/providers/review');
  });
});
