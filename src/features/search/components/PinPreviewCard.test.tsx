// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within, cleanup } from '@testing-library/react';
import { PinPreviewCard } from './PinPreviewCard';
import type { MapPin } from './SearchMap';

let openStatus: {
  visible: boolean;
  isOpen: boolean;
  nextChangeTime: string | null;
  nextChangeDay: string | null;
} = { visible: true, isOpen: true, nextChangeTime: '22:00', nextChangeDay: null };

vi.mock('@/utils/openStatus', () => ({
  getOpenStatus: () => openStatus,
}));

vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({
    language: 'en',
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${Object.values(params).join(',')}` : key,
  }),
}));

const pin: MapPin = {
  providerId: 'p1',
  providerName: 'Beirut Grill',
  lat: 52.5,
  lng: 13.4,
  href: '/p/beirut-grill',
  listing_type: 'food',
  address_street: 'Hauptstr. 1',
  address_city: 'Berlin',
  halal_tier: 'silver',
  provider_images: { urls: ['https://example.com/a.jpg'] },
  opening_hours: {},
  category: { name_de: 'Libanesisch', name_en: 'Lebanese' },
};

function setup(overrides: Partial<MapPin> = {}) {
  const onOpen = vi.fn();
  const onClose = vi.fn();
  render(<PinPreviewCard pin={{ ...pin, ...overrides }} onClose={onClose} onOpen={onOpen} />);
  return { onOpen, onClose };
}

describe('#1249 PinPreviewCard', () => {
  beforeEach(() => {
    openStatus = { visible: true, isOpen: true, nextChangeTime: '22:00', nextChangeDay: null };
  });

  it('shows name, cuisine, open state, street and city, and the Halal Check level', () => {
    setup();
    expect(screen.getByText('Beirut Grill')).toBeInTheDocument();
    expect(screen.getByText('Lebanese')).toBeInTheDocument();
    expect(screen.getByText('providerDetail.openStatus.open')).toBeInTheDocument();
    expect(screen.getByText('Hauptstr. 1, Berlin')).toBeInTheDocument();
    const seal = screen.getByRole('img', { name: 'providerDetail.proofTier.sealAltSilver' });
    expect(decodeURIComponent(seal.getAttribute('src') ?? '')).toContain(
      '/images/seals/seal-silver',
    );
  });

  it('shows the closed state when the place is closed', () => {
    openStatus = { visible: true, isOpen: false, nextChangeTime: '09:00', nextChangeDay: null };
    setup();
    expect(screen.getByText('providerDetail.openStatus.closed')).toBeInTheDocument();
  });

  it('leaves out the Halal Check level for places outside food', () => {
    setup({ listing_type: 'ummah' });
    expect(screen.queryByRole('img', { name: /map\.halalCheck/ })).not.toBeInTheDocument();
  });

  it('stays complete with no photo, no hours, no address and no level: placeholder, no blank or "null" lines', () => {
    openStatus = { visible: false, isOpen: false, nextChangeTime: null, nextChangeDay: null };
    const { container } = render(
      <PinPreviewCard
        pin={{
          providerId: 'p2',
          providerName: 'Bare Place',
          lat: 1,
          lng: 1,
          href: '/p/p2',
          listing_type: 'food',
          address_street: null,
          address_city: null,
          halal_tier: null,
          provider_images: null,
        }}
        onClose={vi.fn()}
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText('Bare Place')).toBeInTheDocument();
    expect(decodeURIComponent(container.querySelector('img')?.getAttribute('src') ?? '')).toContain(
      '/images/placeholder.jpg',
    );
    expect(container.textContent).not.toMatch(/null|undefined/);
    expect(screen.queryByText(/openStatus/)).not.toBeInTheDocument();
    expect(screen.queryByRole('img', { name: /map\.halalCheck/ })).not.toBeInTheDocument();
  });

  it('shows only the city when the street is missing', () => {
    setup({ address_street: null });
    expect(screen.getByText('Berlin')).toBeInTheDocument();
  });

  it('swaps a broken photo for the placeholder', () => {
    const { container } = render(<PinPreviewCard pin={pin} onClose={vi.fn()} onOpen={vi.fn()} />);
    const img = container.querySelector('img') as HTMLImageElement;
    fireEvent.error(img);
    expect(decodeURIComponent((container.querySelector('img') as HTMLImageElement).src)).toContain(
      '/images/placeholder.jpg',
    );
  });

  it('opens the place page when the card is pressed', () => {
    const { onOpen } = setup();
    fireEvent.click(screen.getByRole('button', { name: /Beirut Grill/ }));
    expect(onOpen).toHaveBeenCalledWith('/p/beirut-grill');
  });

  it('closes from the close button, which is named for screen readers', () => {
    const { onClose, onOpen } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('closes on Escape from inside the card', () => {
    const { onClose } = setup();
    fireEvent.keyDown(screen.getByRole('button', { name: /Beirut Grill/ }), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('is a labelled region named after the place, not a modal dialog', () => {
    setup();
    expect(screen.getByRole('region', { name: 'Beirut Grill' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  describe('values and amenities chips', () => {
    const all = ['muslim', 'spenden', 'solidaritaet', 'parken', 'gebet'];

    it('shows each amenity with the filter label', () => {
      setup({ amenities: ['gebet', 'parken'] });
      expect(screen.getByText('suchen.filter.items.gebet.title')).toBeInTheDocument();
      expect(screen.getByText('suchen.filter.items.parken.title')).toBeInTheDocument();
    });

    it('has no chips row without amenities', () => {
      setup({ amenities: [] });
      expect(screen.queryByTestId('pin-card-chips')).not.toBeInTheDocument();
      setup({ amenities: undefined });
      expect(screen.queryByTestId('pin-card-chips')).not.toBeInTheDocument();
    });

    it('shows what fits in one row, then +N', () => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(60);
      setup({ amenities: all });
      expect(screen.getByText('+3')).toBeInTheDocument();
      expect(screen.getByText('suchen.filter.items.muslim.title')).toBeInTheDocument();
      expect(screen.queryByText('suchen.filter.items.gebet.title')).not.toBeInTheDocument();
      vi.restoreAllMocks();
    });
  });

  it.each(['bronze', 'silver', 'gold'] as const)(
    'shows the real %s seal as a medallion, with no text badge',
    (tier) => {
      setup({ halal_tier: tier });
      const seal = within(screen.getByTestId('pin-card-seal')).getByRole('img', {
        name: `providerDetail.proofTier.sealAlt${tier[0].toUpperCase()}${tier.slice(1)}`,
      });
      expect(decodeURIComponent(seal.getAttribute('src') ?? '')).toContain(
        `/images/seals/seal-${tier}`,
      );
      expect(screen.queryByTestId('pin-card-tier')).not.toBeInTheDocument();
    },
  );

  it('has no seal column when there is no level', () => {
    setup({ halal_tier: null });
    expect(screen.queryByTestId('pin-card-seal')).not.toBeInTheDocument();
  });

  it('separates cuisine and open state with a dot, only when both show', () => {
    setup();
    expect(screen.getByTestId('pin-card-dot')).toBeInTheDocument();
    cleanup();
    setup({ category: undefined });
    expect(screen.queryByTestId('pin-card-dot')).not.toBeInTheDocument();
  });

  it('fills the row: a chip that only half fits is shown cut, before +N', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
    setup({ amenities: ['muslim', 'spenden', 'solidaritaet', 'parken', 'gebet'] });
    const cut = screen.getByText('suchen.filter.items.spenden.title').closest('[data-chip]');
    expect((cut as HTMLElement).style.maxWidth).toBe('62px');
    expect(screen.getByText('+3')).toBeInTheDocument();
    vi.restoreAllMocks();
  });

  it('has no visible close button: it is screen-reader only until keyboard focus', () => {
    setup();
    const close = screen.getByRole('button', { name: 'common.close' });
    expect(close.className).toContain('sr-only');
    expect(close.className).toContain('focus-visible:not-sr-only');
  });

  it('the focused close button closes the card and asks for focus to go back to the pin', () => {
    const { onClose } = setup();
    const close = screen.getByRole('button', { name: 'common.close' });
    close.focus();
    // A keyboard activation reports click detail 0.
    fireEvent.click(close, { detail: 0 });
    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('gives the seal one fixed size, whatever the name length', () => {
    setup({ providerName: 'Kurz', halal_tier: 'gold' });
    const short = screen.getByTestId('pin-card-seal');
    expect(short.className).toMatch(/\bh-16\b/);
    expect(short.className).toMatch(/\bw-16\b/);
    expect(short.getAttribute('style') ?? '').not.toMatch(/height|width/);
    cleanup();
    setup({
      providerName: 'Ein sehr langer Name, der sicher in zwei Zeilen umbrochen werden muss',
      halal_tier: 'gold',
    });
    const long = screen.getByTestId('pin-card-seal');
    expect(long.className).toBe(short.className);
  });

  it('starts the amenity chips at the text edge: the row bleeds out by the chip padding', () => {
    setup({ amenities: ['gebet'] });
    expect(screen.getByTestId('pin-card-chips').className).toMatch(/-ms-2/);
  });

  it('shows Delivery only plus the city, not the street, for a virtual venue (#953)', () => {
    setup({ virtual_venue: true, address_street: 'Virtual Venue 3', address_city: 'Köln' });
    expect(screen.getByTestId('pin-card-address')).toHaveTextContent(
      'providers.deliveryOnly, Köln',
    );
    expect(screen.queryByText(/Virtual Venue/)).not.toBeInTheDocument();
  });

  it('shows just Delivery only when a virtual venue has no city', () => {
    setup({ virtual_venue: true, address_street: 'Virtual Venue 3', address_city: null });
    expect(screen.getByTestId('pin-card-address')).toHaveTextContent(/^providers\.deliveryOnly$/);
  });

  it('lets Latin text in a right-to-left card truncate on the right side (dir=auto)', () => {
    setup({ amenities: ['gebet'] });
    expect(screen.getByTestId('pin-card-name')).toHaveAttribute('dir', 'auto');
    expect(screen.getByTestId('pin-card-address')).toHaveAttribute('dir', 'auto');
    const label = screen.getByText('suchen.filter.items.gebet.title');
    expect(label).toHaveAttribute('dir', 'auto');
  });

  it('keeps the zoom buttons clear on the same physical side in both directions (sm:pl, not sm:ps)', () => {
    const { container } = render(<PinPreviewCard pin={pin} onClose={vi.fn()} onOpen={vi.fn()} />);
    const wrapper = (container.firstElementChild as HTMLElement).className;
    expect(wrapper).toMatch(/sm:pl-16/);
    expect(wrapper).not.toMatch(/sm:ps-16/);
  });

  describe('review polish (no visual change)', () => {
    it('keeps "+N" reading left to right inside a right-to-left row', () => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(60);
      setup({ amenities: ['muslim', 'spenden', 'solidaritaet', 'parken', 'gebet'] });
      expect(screen.getByText('+3')).toHaveAttribute('dir', 'ltr');
      vi.restoreAllMocks();
    });

    it('moves a chip into +N when it could show fewer than about four characters', () => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(190);
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);
      setup({ amenities: ['muslim', 'spenden', 'solidaritaet', 'parken', 'gebet'] });
      // 190 - 100 - 4 - 34 = 52 left: a stub, so no cut chip and four chips go into +N.
      expect(screen.queryByText('suchen.filter.items.spenden.title')).not.toBeInTheDocument();
      expect(screen.getByText('+4')).toBeInTheDocument();
      vi.restoreAllMocks();
    });

    it('keeps the thin frame visible round the placeholder photo, not round a real photo', () => {
      setup({ provider_images: null });
      expect(screen.getByTestId('pin-card-photo').className).toContain('border-border');
      cleanup();
      setup();
      expect(screen.getByTestId('pin-card-photo').className).not.toContain('border-border');
    });

    it('has no dead background class on the chips', () => {
      setup({ amenities: ['gebet'] });
      expect(screen.getByTestId('pin-card-chips').innerHTML).not.toContain(
        'bg-background-selection',
      );
    });
  });

  it('lets the cuisine label truncate on the right side in RTL (dir=auto)', () => {
    setup();
    expect(screen.getByTestId('pin-card-category')).toHaveAttribute('dir', 'auto');
  });
});
