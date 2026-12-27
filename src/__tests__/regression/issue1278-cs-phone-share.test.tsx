// @vitest-environment jsdom
/**
 * #1278 review round 2: on a phone, a community service renders through ProviderDetailPage via
 * buildProviderShapeFromCommunityService. The share there must copy /community-services/<address>, so the
 * adapter has to carry listing_type, listing_address and review_status.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Suspense } from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '../utils/test-utils';
import type { CommunityServiceDetailPageClient as Client } from '@/app/(public)/community-services/[community_service_id]/CommunityServiceDetailPageClient';

const CS = {
  community_service_id: '22222222-2222-4222-8222-222222222222',
  community_service_name: 'Zakat Foundation',
  community_service_images: [],
  review_status: 'approved',
  listing_address: 'zakat-foundation-stuttgart',
  created_at: '2024-01-01T00:00:00Z',
  updated_at: '2024-01-01T00:00:00Z',
};

// Never resolves: the share must not depend on the batched read.
vi.mock('@/services/listingPaths', () => ({
  fetchListingPaths: () => new Promise<never>(() => {}),
}));
vi.mock('@/hooks/useIsAdmin', () => ({ useIsAdmin: () => ({ isAdmin: false }) }));
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => true }));
vi.mock('@/hooks/useCommunityServices', () => ({
  useCommunityService: () => ({ data: CS, isLoading: false, error: null }),
  useCommunityServicesForProvider: () => ({ data: [], isLoading: false }),
}));
vi.mock('@/components/community-services/CommunityServiceDetailModal', () => ({
  CommunityServiceDetailModal: () => null,
}));
vi.mock('next/dynamic', () => ({
  default: (loader: () => Promise<{ default: React.ComponentType }>) => {
    let Component: React.ComponentType | null = null;
    const promise = loader().then((mod) => {
      Component = mod.default;
    });
    const DynamicComponent = (props: Record<string, unknown>) => {
      if (!Component) throw promise;
      return <Component {...props} />;
    };
    return DynamicComponent;
  },
}));

let CommunityServiceDetailPageClient: typeof Client;
const writeText = vi.fn().mockResolvedValue(undefined);

beforeAll(async () => {
  // Load the heavy page module here, so the dynamic() shim resolves at once inside the test.
  await import('@/features/providers/pages/ProviderDetailPage');
  CommunityServiceDetailPageClient = (
    await import('@/app/(public)/community-services/[community_service_id]/CommunityServiceDetailPageClient')
  ).CommunityServiceDetailPageClient;
}, 60_000);

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.setItem('preferred-language', 'en');
  // Phone width: the modal branch stays closed, the full page renders.
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
});

describe('phone view of a community service', () => {
  it('share copies /community-services/<address> on the first click', async () => {
    render(
      <Suspense fallback={null}>
        <CommunityServiceDetailPageClient communityServiceId={CS.community_service_id} />
      </Suspense>,
    );
    const share = (
      await screen.findAllByRole(
        'button',
        { name: /^(Share provider|Provider teilen|Share|Teilen)$/ },
        { timeout: 10_000 },
      )
    )[0];
    fireEvent.click(share);
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(
        `${window.location.origin}/community-services/zakat-foundation-stuttgart`,
      ),
    );
  });
});
