// @vitest-environment jsdom
/**
 * #1278 review round 1: a detail view already has its own listing_address and review_status, so its share
 * button copies the address on the first click, with no address read for its own ID.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '../utils/test-utils';
import { ProviderDetailModal } from '@/features/providers/pages/ProviderDetailModal';
import { CommunityServiceDetailModal } from '@/components/community-services/CommunityServiceDetailModal';
import { mockProviders } from '../mocks/providerData';
import type { CommunityService } from '@/services/communityServices';

const { mockFetchListingPaths } = vi.hoisted(() => ({
  // Never resolves: anything the share needs must already be on the record.
  mockFetchListingPaths: vi.fn(() => new Promise<never>(() => {})),
}));
vi.mock('@/services/listingPaths', () => ({ fetchListingPaths: mockFetchListingPaths }));
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const writeText = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem('preferred-language', 'en');
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
});

/** The share button is icon-only (no accessible name, pre-existing); it sits right after Save. */
function shareButton(): HTMLElement {
  const save = screen.getAllByRole('button', { name: /^(Save|Saved|Speichern|Gespeichert)$/ })[0];
  const next = save.nextElementSibling;
  if (!(next instanceof HTMLElement)) throw new Error('no button after Save');
  return next;
}

function readsFor(id: string): number {
  return mockFetchListingPaths.mock.calls.filter((call) =>
    (call as unknown as [string[]])[0].includes(id),
  ).length;
}

describe('a detail view shares its own address on the first click, with no read', () => {
  it('provider detail modal', async () => {
    const provider = {
      ...mockProviders[0],
      listing_type: 'food' as const,
      listing_address: 'antep-sofrasi-stuttgart',
      review_status: 'approved' as const,
    };
    render(<ProviderDetailModal provider={provider} onClose={vi.fn()} />);
    fireEvent.click(shareButton());
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/p/antep-sofrasi-stuttgart`),
    );
    expect(readsFor(provider.provider_id)).toBe(0);
  });

  it('community service detail modal', async () => {
    const communityService = {
      community_service_id: 'cs-001',
      community_service_name: 'Zakat Foundation',
      community_service_images: [],
      review_status: 'approved',
      listing_address: 'zakat-foundation-stuttgart',
      created_at: '2024-01-01T00:00:00Z',
      updated_at: '2024-01-01T00:00:00Z',
    } as unknown as CommunityService;
    render(<CommunityServiceDetailModal communityService={communityService} onClose={vi.fn()} />);
    fireEvent.click(shareButton());
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/community-services/zakat-foundation-stuttgart`,
      ),
    );
    expect(readsFor('cs-001')).toBe(0);
  });
});
