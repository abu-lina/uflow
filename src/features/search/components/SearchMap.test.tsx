// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, screen, fireEvent, act } from '@testing-library/react';
import { SearchMap } from './SearchMap';
import fs from 'node:fs';
import path from 'node:path';
import { logApp } from '@/lib/logger';

const mockPush = vi.fn();
let capturedClickHandler: (() => void) | undefined;
const markerClickHandlers: Array<() => void> = [];
let markerElement: HTMLElement | undefined;
const mapHandlers = new Map<string, () => void>();

const mapRoot = path.resolve(__dirname, '../../../..');

vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({
    language: 'en',
    t: (key: string) => key,
  }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
  }),
}));

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        not: vi.fn(() => ({
          not: vi.fn(() => ({
            eq: vi.fn(() => ({
              eq: vi.fn(async () => ({
                data: [
                  {
                    provider_id: 'p1',
                    location_latitude: 52.52,
                    location_longitude: 13.405,
                    providers: {
                      provider_name: 'Test Restaurant',
                    },
                  },
                ],
                error: null,
              })),
            })),
          })),
        })),
      })),
    })),
  },
}));

vi.mock('leaflet', () => {
  const markerInstance = {
    addTo: vi.fn().mockReturnThis(),
    bindPopup: vi.fn().mockReturnThis(),
    remove: vi.fn(),
    setIcon: vi.fn().mockReturnThis(),
    getElement: vi.fn(() => {
      if (!markerElement) {
        markerElement = document.createElement('div');
        markerElement.tabIndex = 0; // Leaflet markers are focusable
        document.body.appendChild(markerElement);
      }
      return markerElement;
    }),
    on: vi.fn((event: string, handler: () => void) => {
      if (event === 'click') {
        capturedClickHandler = handler;
        markerClickHandlers.push(handler);
      }
      return markerInstance;
    }),
  };
  const mapInstance = {
    setView: vi.fn().mockReturnThis(),
    fitBounds: vi.fn().mockReturnThis(),
    getCenter: vi.fn(() => ({ lat: 52.5, lng: 13.4 })),
    getZoom: vi.fn(() => 6),
    getSize: vi.fn(() => ({ x: 400, y: 800 })),
    latLngToContainerPoint: vi.fn(() => ({ x: 100, y: 300 })),
    panBy: vi.fn().mockReturnThis(),
    on: vi.fn((event: string, handler: () => void) => {
      mapHandlers.set(event, handler);
      return mapInstance;
    }),
    remove: vi.fn(),
  };
  const tileLayerInstance = { addTo: vi.fn() };

  return {
    default: {
      map: vi.fn(() => mapInstance),
      latLngBounds: vi.fn((points: unknown) => ({ points })),
      tileLayer: vi.fn(() => tileLayerInstance),
      marker: vi.fn(() => markerInstance),
      icon: vi.fn(() => ({})),
      divIcon: vi.fn((options: unknown) => options),
      Marker: { prototype: { options: {} } },
    },
  };
});

vi.mock('@/lib/logger', () => ({
  logApp: vi.fn(),
}));

describe('SearchMap', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedClickHandler = undefined;
    markerClickHandlers.length = 0;
    mapHandlers.clear();
    markerElement = undefined;
  });

  it('renders map container after data loads', async () => {
    const { container } = render(<SearchMap pins={[]} />);

    await waitFor(() => {
      expect(container.querySelector('.overflow-hidden')).toBeInTheDocument();
    });
  });

  // #1249: a pin tap shows the preview card; it no longer navigates (see the #1249 block below).
  it('does not navigate on marker click', async () => {
    const pins = [
      { providerId: 'p1', providerName: 'Test Restaurant', href: '/p/p1', lat: 52.52, lng: 13.405 },
    ];
    render(<SearchMap pins={pins} />);
    await waitFor(() => expect(capturedClickHandler).toBeDefined());
    act(() => capturedClickHandler?.());
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('[pre-fix FAILS / post-fix PASSES] pans map when userCoords is provided', async () => {
    const pins: never[] = [];
    render(<SearchMap pins={pins} userCoords={{ lat: 52.52, lon: 13.405 }} />);

    const leaflet = await import('leaflet');
    const mapFn = vi.mocked(leaflet.default.map);
    const mapInstance = mapFn.mock.results[0]?.value;

    await waitFor(() => {
      expect(mapInstance.setView).toHaveBeenCalledWith([52.52, 13.405], 14);
    });
  });

  it('[pre-fix FAILS / post-fix PASSES] does not call setView again when rerendered with unchanged coords', async () => {
    const pins: never[] = [];
    const { rerender } = render(<SearchMap pins={pins} userCoords={{ lat: 52.52, lon: 13.405 }} />);

    const leaflet = await import('leaflet');
    const mapFn = vi.mocked(leaflet.default.map);
    const mapInstance = mapFn.mock.results[0]?.value;

    await waitFor(() => {
      expect(mapInstance.setView).toHaveBeenCalledWith([52.52, 13.405], 14);
    });

    rerender(<SearchMap pins={pins} userCoords={{ lat: 52.52, lon: 13.405 }} />);

    // One init setView + one near-me setView; unchanged rerender must not add another call.
    expect(mapInstance.setView).toHaveBeenCalledTimes(2);
  });

  it('[pre-fix FAILS / post-fix PASSES] SearchMap source does not call getCurrentPosition', () => {
    const source = fs.readFileSync(
      path.join(mapRoot, 'src/features/search/components/SearchMap.tsx'),
      'utf8',
    );
    expect(source).not.toContain('getCurrentPosition');
  });

  it('[pre-fix FAILS / post-fix PASSES] logs setView executed when userCoords is provided and map is initialized', async () => {
    const pins: never[] = [];
    render(<SearchMap pins={pins} userCoords={{ lat: 52.52, lon: 13.405 }} />);

    await waitFor(() => {
      expect(logApp).toHaveBeenCalledWith(
        'info',
        expect.objectContaining({
          event: 'searchmap_setview_executed',
          lat: 52.52,
          lon: 13.405,
          zoom: 14,
        }),
      );
    });
  });

  it('[pre-fix FAILS / post-fix PASSES] logs setView skipped when mapRef is null', async () => {
    const L = await import('leaflet');
    const mapFn = vi.mocked(L.default.map);
    mapFn.mockReturnValueOnce(null as never);

    const pins: never[] = [];
    render(<SearchMap pins={pins} userCoords={{ lat: 52.52, lon: 13.405 }} />);

    await waitFor(() => {
      expect(logApp).toHaveBeenCalledWith(
        'info',
        expect.objectContaining({
          event: 'searchmap_setview_skipped',
          lat: 52.52,
          lon: 13.405,
          zoom: 14,
          reason: 'mapRef null',
        }),
      );
    });
  });
});

describe('#674 SearchMap zooms to the focused city', () => {
  const pins = [
    { providerId: 'p1', providerName: 'A', href: '/p/p1', lat: 53.55, lng: 9.99 },
    { providerId: 'p2', providerName: 'B', href: '/p/p2', lat: 53.6, lng: 10.05 },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  async function mapInstance() {
    const L = await import('leaflet');
    return vi.mocked(L.default.map).mock.results[0]?.value as {
      setView: ReturnType<typeof vi.fn>;
      fitBounds: ReturnType<typeof vi.fn>;
    };
  }

  it('centers the map on the city center at city zoom when the city has coordinates', async () => {
    render(<SearchMap focus={{ key: 'Hamburg', center: { lat: 53.55, lng: 10.0 } }} pins={pins} />);

    const map = await mapInstance();
    await waitFor(() => expect(map.setView).toHaveBeenCalledWith([53.55, 10.0], 12));
    expect(map.fitBounds).not.toHaveBeenCalled();
  });

  it('fits the map to the city pins when the city has no coordinates', async () => {
    render(<SearchMap focus={{ key: 'Hamburg', center: null }} pins={pins} />);

    const map = await mapInstance();
    await waitFor(() => expect(map.fitBounds).toHaveBeenCalledTimes(1));
    expect(map.fitBounds.mock.calls[0]?.[0]).toEqual({
      points: [
        [53.55, 9.99],
        [53.6, 10.05],
      ],
    });
  });

  it('focuses once per city, so later pin updates do not undo the user panning', async () => {
    const { rerender } = render(
      <SearchMap focus={{ key: 'Hamburg', center: { lat: 53.55, lng: 10.0 } }} pins={pins} />,
    );
    rerender(
      <SearchMap focus={{ key: 'Hamburg', center: { lat: 53.55, lng: 10.0 } }} pins={[...pins]} />,
    );

    const map = await mapInstance();
    const cityCalls = map.setView.mock.calls.filter(([, zoom]) => zoom === 12);
    expect(cityCalls).toHaveLength(1);
  });

  it('keeps the saved or default view when no city is focused', async () => {
    render(<SearchMap pins={pins} />);

    const map = await mapInstance();
    await waitFor(() => expect(map.setView).toHaveBeenCalledWith([51.1657, 10.4515], 6));
    expect(map.fitBounds).not.toHaveBeenCalled();
  });
});

describe('#1249 pin preview card', () => {
  const pins = [
    { providerId: 'p1', providerName: 'Alpha Grill', href: '/p/alpha', lat: 52.5, lng: 13.4 },
    { providerId: 'p2', providerName: 'Beta Bakery', href: '/p/beta', lat: 52.6, lng: 13.5 },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    markerClickHandlers.length = 0;
    mapHandlers.clear();
    markerElement = undefined;
    sessionStorage.clear();
  });

  async function renderMap() {
    const view = render(<SearchMap pins={pins} />);
    await waitFor(() => expect(markerClickHandlers).toHaveLength(2));
    return view;
  }

  it('tapping a pin shows its card and keeps the user on the map', async () => {
    await renderMap();
    act(() => markerClickHandlers[0]?.());
    expect(screen.getByRole('region', { name: 'Alpha Grill' })).toBeInTheDocument();
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('tapping the card opens the place page', async () => {
    await renderMap();
    act(() => markerClickHandlers[0]?.());
    fireEvent.click(screen.getByRole('button', { name: /Alpha Grill/ }));
    expect(mockPush).toHaveBeenCalledWith('/p/alpha');
  });

  it('tapping another pin switches the card to that place', async () => {
    await renderMap();
    act(() => markerClickHandlers[0]?.());
    act(() => markerClickHandlers[1]?.());
    expect(screen.queryByRole('region', { name: 'Alpha Grill' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Beta Bakery' })).toBeInTheDocument();
  });

  it('tapping empty map closes the card', async () => {
    await renderMap();
    act(() => markerClickHandlers[0]?.());
    act(() => mapHandlers.get('click')?.());
    expect(screen.queryByRole('region', { name: 'Alpha Grill' })).not.toBeInTheDocument();
  });

  it('the close button closes the card', async () => {
    await renderMap();
    act(() => markerClickHandlers[0]?.());
    fireEvent.click(screen.getByRole('button', { name: 'common.close' }));
    expect(screen.queryByRole('region', { name: 'Alpha Grill' })).not.toBeInTheDocument();
  });

  it('Escape on the map closes the card and focus goes back to the pin', async () => {
    const { container } = await renderMap();
    act(() => markerClickHandlers[0]?.());
    // Escape outside the map (a portal dialog, say) must not close the card (#1176).
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByRole('region', { name: 'Alpha Grill' })).toBeInTheDocument();
    fireEvent.keyDown(container.querySelector('.uflow-map-tiles') as Element, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Alpha Grill' })).not.toBeInTheDocument();
    const L = await import('leaflet');
    const marker = vi.mocked(L.default.marker).mock.results[0]?.value as {
      getElement: ReturnType<typeof vi.fn>;
    };
    const el = marker.getElement.mock.results.at(-1)?.value as HTMLElement;
    expect(document.activeElement).toBe(el);
  });

  describe('selected pin: soft ring at the base', () => {
    async function leaflet() {
      const L = (await import('leaflet')).default;
      return {
        marker: vi.mocked(L.marker),
        instance: vi.mocked(L.marker).mock.results[0]?.value as {
          remove: ReturnType<typeof vi.fn>;
          setIcon: ReturnType<typeof vi.fn>;
        },
      };
    }

    function ringCalls(marker: { mock: { calls: unknown[][] } }) {
      return marker.mock.calls.filter(
        ([, options]) => (options as { keyboard?: boolean } | undefined)?.keyboard === false,
      );
    }

    it('keeps the selected pin at its normal size and colour', async () => {
      await renderMap();
      const { instance } = await leaflet();
      act(() => markerClickHandlers[0]?.());
      expect(instance.setIcon).not.toHaveBeenCalled();
    });

    it('draws one ring centred on the pin coordinate, behind the pins and out of the way of clicks', async () => {
      await renderMap();
      const { marker } = await leaflet();
      act(() => markerClickHandlers[0]?.());
      const rings = ringCalls(marker);
      expect(rings).toHaveLength(1);
      // The marker sits on the pin's coordinate (its tip); the icon is anchored on its own centre,
      // in pixels, so the ring stays under the tip at every zoom.
      expect(rings[0]?.[0]).toEqual([52.5, 13.4]);
      expect(rings[0]?.[1]).toMatchObject({ interactive: false, keyboard: false });
      expect((rings[0]?.[1] as { zIndexOffset: number }).zIndexOffset).toBeLessThan(0);
      expect((rings[0]?.[1] as { icon: unknown }).icon).toMatchObject({
        className: 'uflow-pin-ring-icon',
        iconSize: [40, 40],
        iconAnchor: [20, 20],
      });
    });

    it('moves the ring to the next pin on a switch and removes it when the card closes', async () => {
      await renderMap();
      const { marker, instance } = await leaflet();
      act(() => markerClickHandlers[0]?.());
      act(() => markerClickHandlers[1]?.());
      const rings = ringCalls(marker);
      expect(rings).toHaveLength(2);
      expect(rings[1]?.[0]).toEqual([52.6, 13.5]);
      const removedBefore = instance.remove.mock.calls.length;
      act(() => mapHandlers.get('click')?.());
      expect(instance.remove.mock.calls.length).toBe(removedBefore + 1);
    });

    it('exposes the selected pin as pressed, and only while its card is open', async () => {
      await renderMap();
      act(() => markerClickHandlers[0]?.());
      expect(markerElement?.getAttribute('aria-pressed')).toBe('true');
      act(() => mapHandlers.get('click')?.());
      expect(markerElement?.getAttribute('aria-pressed')).not.toBe('true');
    });

    it('pulses once, and only when motion is allowed', () => {
      const { container } = render(<SearchMap pins={[]} />);
      const css = container.querySelector('style')?.textContent ?? '';
      expect(css).toMatch(/prefers-reduced-motion: no-preference[^}]*\{[^}]*uflow-pin-ring-icon/);
      expect(css).toMatch(/animation:[^;]*600ms[^;]*\b1\b/);
    });
  });

  it('a pin list without the selected place closes the card', async () => {
    const { rerender } = render(<SearchMap pins={pins} />);
    await waitFor(() => expect(markerClickHandlers).toHaveLength(2));
    act(() => markerClickHandlers[0]?.());
    rerender(<SearchMap pins={pins.slice(1)} />);
    expect(screen.queryByRole('region', { name: 'Alpha Grill' })).not.toBeInTheDocument();
  });

  it('keeps the zoom buttons clear of the card: the card never spans the start edge', () => {
    // The buttons sit at the start edge on sm+; the card is a centred fixed-width panel there (md:w-[26.5rem]).
    const source = fs.readFileSync(
      path.join(mapRoot, 'src/features/search/components/PinPreviewCard.tsx'),
      'utf8',
    );
    expect(source).toMatch(/md:w-\[/);
    expect(source).toMatch(/pointer-events-none/);
  });

  describe('centres the selected pin', () => {
    async function panBy() {
      const L = await import('leaflet');
      const map = vi.mocked(L.default.map).mock.results[0]?.value as {
        panBy: ReturnType<typeof vi.fn>;
      };
      return map.panBy;
    }

    it('pans the map without zooming when a pin opens the card', async () => {
      await renderMap();
      act(() => markerClickHandlers[0]?.());
      const pan = await panBy();
      expect(pan).toHaveBeenCalledTimes(1);
      const [offset, options] = pan.mock.calls[0] as [[number, number], { animate: boolean }];
      expect(offset).toHaveLength(2);
      expect(options.animate).toBe(true);
      const L = await import('leaflet');
      const map = vi.mocked(L.default.map).mock.results[0]?.value as {
        setView: ReturnType<typeof vi.fn>;
      };
      // Only the initial view; the pan changes no zoom.
      expect(map.setView).toHaveBeenCalledTimes(1);
    });

    it('pans again when the card switches to another pin, and not when it closes', async () => {
      await renderMap();
      act(() => markerClickHandlers[0]?.());
      act(() => markerClickHandlers[1]?.());
      const pan = await panBy();
      expect(pan).toHaveBeenCalledTimes(2);
      act(() => mapHandlers.get('click')?.());
      expect(pan).toHaveBeenCalledTimes(2);
    });

    it('jumps with no animation under prefers-reduced-motion', async () => {
      const original = window.matchMedia;
      window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as never;
      await renderMap();
      act(() => markerClickHandlers[0]?.());
      const pan = await panBy();
      expect((pan.mock.calls[0] as [unknown, { animate: boolean }])[1].animate).toBe(false);
      window.matchMedia = original;
    });

    it('keeps the card open while the map moves', async () => {
      await renderMap();
      act(() => markerClickHandlers[0]?.());
      act(() => mapHandlers.get('moveend')?.());
      expect(screen.getByRole('region', { name: 'Alpha Grill' })).toBeInTheDocument();
    });
  });

  describe('announces the card to screen readers when it opens by tap', () => {
    const tiered = [
      {
        providerId: 'p1',
        providerName: 'Alpha Grill',
        href: '/p/alpha',
        lat: 52.5,
        lng: 13.4,
        listing_type: 'food' as const,
        halal_tier: 'gold' as const,
      },
      { providerId: 'p2', providerName: 'Beta Bakery', href: '/p/beta', lat: 52.6, lng: 13.5 },
    ];

    async function open() {
      render(<SearchMap pins={tiered} />);
      await waitFor(() => expect(markerClickHandlers).toHaveLength(2));
    }

    it('has a polite live region that is empty while no card is open', async () => {
      await open();
      const region = screen.getByRole('status');
      expect(region).toHaveAttribute('aria-live', 'polite');
      expect(region).toHaveTextContent('');
    });

    it('says the place name and the seal level when a card opens by pointer (no focus move)', async () => {
      await open();
      act(() => markerClickHandlers[0]?.());
      expect(screen.getByRole('status')).toHaveTextContent(
        'Alpha Grill. providerDetail.proofTier.sealAltGold',
      );
      expect(document.activeElement).not.toBe(screen.getByRole('button', { name: /Alpha Grill/ }));
    });

    it('says the new place on a switch, and clears when the card closes', async () => {
      await open();
      act(() => markerClickHandlers[0]?.());
      act(() => markerClickHandlers[1]?.());
      expect(screen.getByRole('status')).toHaveTextContent(/^Beta Bakery$/);
      act(() => mapHandlers.get('click')?.());
      expect(screen.getByRole('status')).toHaveTextContent('');
    });
  });

  it('centres the pin on the card, not on the map, when the card is off-centre', async () => {
    const original = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const isCard = this.getAttribute('data-testid') === 'pin-preview-card';
      return (
        isCard ? { left: 150, width: 200, right: 350, x: 150 } : { left: 0, width: 0 }
      ) as DOMRect;
    });
    await renderMap();
    act(() => markerClickHandlers[0]?.());
    const L = await import('leaflet');
    const map = vi.mocked(L.default.map).mock.results[0]?.value as {
      panBy: ReturnType<typeof vi.fn>;
    };
    // The mocked pin is at x 100; the map is 400 wide (centre 200) but the card's centre is 250.
    expect((map.panBy.mock.calls[0] as [[number, number]])[0][0]).toBe(100 - 250);
    HTMLElement.prototype.getBoundingClientRect = original;
    vi.restoreAllMocks();
  });

  it('draws the ring from the brand colour token, not a hard-coded colour', () => {
    const { container } = render(<SearchMap pins={[]} />);
    const css = container.querySelector('style')?.textContent ?? '';
    expect(css).toContain('var(--color-primary)');
    expect(css).not.toMatch(/rgba\(88/);
  });

  describe('keyboard: Leaflet 1.9 turns no key into a click, so the pin handles its own keys', () => {
    const one = [
      {
        providerId: 'p1',
        providerName: 'Alpha Grill',
        href: '/p/alpha',
        lat: 52.5,
        lng: 13.4,
        listing_type: 'food' as const,
        halal_tier: 'gold' as const,
      },
    ];

    async function renderOne() {
      render(<SearchMap pins={one} />);
      await waitFor(() => expect(markerElement).toBeDefined());
    }

    it.each(['Enter', ' '])(
      'key %j on a focused pin opens the card and moves focus into it',
      async (key) => {
        await renderOne();
        act(() => {
          fireEvent.keyDown(markerElement as HTMLElement, { key });
        });
        const open = screen.getByRole('button', { name: /Alpha Grill/ });
        expect(screen.getByRole('region', { name: 'Alpha Grill' })).toBeInTheDocument();
        await waitFor(() => expect(document.activeElement).toBe(open));
      },
    );

    it('does not open on other keys, and does not scroll the page on Space', async () => {
      await renderOne();
      fireEvent.keyDown(markerElement as HTMLElement, { key: 'a' });
      expect(screen.queryByRole('region', { name: 'Alpha Grill' })).not.toBeInTheDocument();
      const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
      act(() => {
        (markerElement as HTMLElement).dispatchEvent(space);
      });
      expect(space.defaultPrevented).toBe(true);
    });

    it('keeps the live region silent when the card took focus, and speaks on a tap', async () => {
      await renderOne();
      act(() => {
        fireEvent.keyDown(markerElement as HTMLElement, { key: 'Enter' });
      });
      expect(screen.getByRole('status')).toHaveTextContent('');
      // A later tap (no focus move) is announced.
      act(() => mapHandlers.get('click')?.());
      act(() => markerClickHandlers[0]?.());
      expect(screen.getByRole('status')).toHaveTextContent('Alpha Grill');
    });
  });
});
