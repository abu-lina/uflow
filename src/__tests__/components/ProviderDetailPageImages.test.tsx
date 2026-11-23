// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen } from '@testing-library/react';
import { render } from '../utils/test-utils';
import { ProviderDetailPage } from '@/features/providers/pages/ProviderDetailPage';
import { mockProviders } from '../mocks/providerData';
import type { Provider } from '@/services/providers';

const viewport = vi.hoisted(() => ({ isMobile: false }));
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => viewport.isMobile }));

describe('ProviderDetailPage Hero Image Performance', () => {
  const mockProvider = mockProviders[0]; // Bilal Moschee (has 2 images)

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should set sizes attribute on hero image for responsive layout', () => {
    render(<ProviderDetailPage provider={mockProvider} />);

    const heroImage = screen.getByAltText('Bilal Moschee 1');
    expect(heroImage).toHaveAttribute('sizes', '(min-width: 1024px) 50vw, 100vw');
  });

  it('should set priority on the first hero image', () => {
    render(<ProviderDetailPage provider={mockProvider} />);

    const heroImage = screen.getByAltText('Bilal Moschee 1');
    expect(heroImage).toHaveAttribute('data-priority', 'true');
  });

  const renderPage = (provider: Provider) => render(<ProviderDetailPage provider={provider} />);

  describe('#1019 header address', () => {
    // The header address line lives in the mobile layout of the page.
    beforeEach(() => {
      viewport.isMobile = true;
      localStorage.setItem('preferred-language', 'de');
    });
    afterEach(() => {
      viewport.isMobile = false;
      localStorage.removeItem('preferred-language');
    });

    const aliBabaLocation = {
      location_id: 'loc-ali',
      provider_id: 'p-ali',
      location_name: null,
      address_street: null,
      address_zip: null,
      address_city: 'Schwäbisch Gmünd',
      address_country: null,
      location_latitude: null,
      location_longitude: null,
      opening_hours: null,
      show_address: false,
      contact_phone: null,
      is_primary: true,
      created_at: null,
      updated_at: null,
    };
    const withAddress = (over: Partial<Provider>): Provider =>
      ({ ...mockProvider, locations: [], ...over }) as Provider;
    const addressButton = () => screen.queryByTitle('Adresse antippen zum Navigieren');

    it('city-only primary location: header reads "Ledergasse 11, Schwäbisch Gmünd"', () => {
      renderPage(
        withAddress({
          address_street: 'Ledergasse 11',
          address_zip: '73525',
          address_city: 'Schwäbisch Gmünd',
          locations: [aliBabaLocation],
        } as Partial<Provider>),
      );
      expect(addressButton()).toHaveTextContent('Ledergasse 11, Schwäbisch Gmünd');
    });

    it('missing city: "street, zip undefined" never appears', () => {
      renderPage(
        withAddress({ address_street: 'Ledergasse 11', address_zip: '73525', address_city: null }),
      );
      expect(screen.queryByText(/undefined/)).not.toBeInTheDocument();
    });

    it('street only: shows the street', () => {
      renderPage(
        withAddress({ address_street: 'Ledergasse 11', address_zip: null, address_city: null }),
      );
      expect(addressButton()).toHaveTextContent(/^Ledergasse 11$/);
    });

    it('street and city both missing: no empty address button', () => {
      renderPage(withAddress({ address_street: null, address_zip: null, address_city: null }));
      expect(addressButton()).not.toBeInTheDocument();
    });

    it('long street and city wrap instead of overflowing at 320px', () => {
      renderPage(
        withAddress({
          address_street: 'Sehr-lange-Straßenbezeichnung-ohne-Leerzeichen 1234',
          address_city: 'Schwäbisch Gmünd',
        }),
      );
      expect(addressButton()).toHaveClass('break-words', 'max-w-full');
    });
  });
});
