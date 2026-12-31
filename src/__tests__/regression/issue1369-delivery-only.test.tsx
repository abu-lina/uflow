// @vitest-environment jsdom
/**
 * #1369: delivery-only virtual venues (import street "This is a virtual venue") show a
 * "Delivery only" label on the list card and on the place page, and the place page has no
 * address line or navigation button for them. A real street without coordinates is not
 * delivery only. The map side (#1323, no pin) is covered by toMapPin.test.ts.
 */
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render as rtlRender, screen } from '@testing-library/react';
import type { ReactElement } from 'react';

import { mockProviders } from '@/__tests__/mocks/providerData';
import { ProviderCard } from '@/features/providers/components/ProviderCard';
import { ProviderDetailPage } from '@/features/providers/pages/ProviderDetailPage';
import { ProviderDetailModal } from '@/features/providers/pages/ProviderDetailModal';

const { mobile } = vi.hoisted(() => ({ mobile: { value: true } }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/p/loco-chicken-ulm',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => mobile.value }));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ t: (key: string) => key, language: 'en' }),
}));
vi.mock('@/providers/auth-provider', () => ({ useAuth: () => ({ user: null, isLoading: false }) }));
vi.mock('@/hooks/useOptimisticBookmark', () => ({
  useOptimisticBookmark: () => ({ handleBookmark: vi.fn(), isLoading: false }),
}));

const render = (ui: ReactElement) =>
  rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

const locoChicken = {
  ...mockProviders[0],
  provider_id: 'loco-chicken-ulm',
  provider_name: 'Loco Chicken | Ulm',
  address_street: 'This is a virtual venue',
  address_zip: '89073',
  address_city: 'Ulm',
  latitude: null,
  longitude: null,
  locations: [],
};

// Real street, no coordinates (e.g. a bad address): not delivery only.
const fleischgut = {
  ...mockProviders[0],
  provider_id: 'fleischgut-celik-ulm',
  provider_name: 'Fleischgut Celik',
  address_street: 'Karlstraße 10',
  address_zip: '89073',
  address_city: 'Ulm',
  latitude: null,
  longitude: null,
  locations: [],
};

// gradient skips the image skeleton, which never resolves in jsdom.
type CardProps = Parameters<typeof ProviderCard>[0];

describe('#1369 Ulm food list: Loco Chicken shows "Delivery only", Fleischgut Celik does not', () => {
  it('labels the virtual venue card', () => {
    render(<ProviderCard {...(locoChicken as unknown as CardProps)} gradient />);
    expect(screen.getByTestId('delivery-only')).toHaveTextContent('providers.deliveryOnly');
    expect(screen.queryByText(/virtual venue/i)).toBeNull();
  });

  it('shows the real street card without the label', () => {
    render(<ProviderCard {...(fleischgut as unknown as CardProps)} gradient />);
    expect(screen.queryByTestId('delivery-only')).toBeNull();
    expect(screen.getByText(/Karlstraße 10/)).toBeInTheDocument();
  });
});

describe.each([
  ['mobile place page', true],
  ['desktop place page', false],
])(
  '#1369 Loco Chicken %s: "Delivery only" and no "This is a virtual venue" address line',
  (_name, isMobile) => {
    const renderPlace = (provider: typeof locoChicken) => {
      mobile.value = isMobile;
      return isMobile
        ? render(<ProviderDetailPage provider={provider} />)
        : render(<ProviderDetailModal provider={provider} onClose={vi.fn()} />);
    };

    it('shows the label with the city and no navigable address', () => {
      renderPlace(locoChicken);
      const label = screen.getByTestId('delivery-only');
      expect(label).toHaveTextContent('providers.deliveryOnly');
      expect(label).toHaveTextContent('Ulm');
      expect(screen.queryByText(/virtual venue/i)).toBeNull();
      expect(screen.queryByTitle('providerDetail.container.addressTapToNavigate')).toBeNull();
    });

    // Same decision as the card and the map: either street carries the marker.
    it('labels it when only the provider street is the marker and the location is in another city', () => {
      renderPlace({
        ...locoChicken,
        locations: [
          { location_id: 'l-1', is_primary: true, address_street: null, address_city: 'Neu-Ulm' },
        ],
      } as unknown as typeof locoChicken);
      expect(screen.getByTestId('delivery-only')).toHaveTextContent('Neu-Ulm');
      expect(screen.queryByTitle('providerDetail.container.addressTapToNavigate')).toBeNull();
    });

    it('keeps the address line for a real street without coordinates', () => {
      renderPlace(fleischgut);
      expect(screen.queryByTestId('delivery-only')).toBeNull();
      expect(screen.getByTitle('providerDetail.container.addressTapToNavigate')).toHaveTextContent(
        'Karlstraße 10, Ulm',
      );
    });
  },
);
