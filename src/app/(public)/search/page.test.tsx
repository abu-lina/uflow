// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { stubViewport } from '@/__tests__/utils/viewport';
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import SearchPage from './page';
import { supabase } from '@/lib/supabase/client';
import {
  fetchAvailableFilters,
  fetchPopularCities,
  fetchProviderCities,
} from '@/services/providers';
import { renderToString } from 'react-dom/server';

let mockSection: 'food' | 'ummah' | 'store' | 'business' | '' = 'food';
let mockExtraParams = '';
let mockPathname = '/search';
const mockPush = vi.fn();
const mockReplace = vi.fn();
const mockBack = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    push: mockPush,
    back: mockBack,
    replace: mockReplace,
  }),
  useSearchParams: () => new URLSearchParams(`section=${mockSection}${mockExtraParams}`),
}));

vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({
    t: (key: string, params?: Record<string, string | number>) => {
      if (key === 'suchen.cityNotRecognized') {
        return `City not recognized: ${String(params?.city ?? '')}`;
      }
      if (key === 'suchen.accordions.wo') {
        return 'Wo';
      }
      if (key === 'suchen.accordions.woEmpty') {
        return 'Wo?';
      }
      if (key === 'suchen.accordions.was') {
        return 'Was';
      }
      if (key === 'suchen.was.searchPlaceholder') {
        return 'Angebote suchen';
      }
      if (key === 'suchen.was.ummah.searchPlaceholder') {
        return 'Welchen Dienst suchst du?';
      }
      if (key === 'suchen.accordions.wer') {
        return 'Wer';
      }
      if (key === 'suchen.accordions.filter') {
        return 'Values & Amenities';
      }
      if (key === 'suchen.citySearchPlaceholder') {
        return 'Search city';
      }
      if (key === 'suchen.searchCityPrompt') {
        return 'Search for a city';
      }
      if (key === 'suchen.clearAll') {
        return 'Clear all';
      }
      if (key === 'suchen.wo.loading') {
        return 'Searching...';
      }
      if (key === 'suchen.wo.searchError') {
        return 'Search unavailable';
      }
      if (key === 'suchen.wo.providerCount') {
        return `${params?.count ?? 0} Anbieter`;
      }
      if (key === 'suchen.wo.popularLabel') {
        return 'BELIEBT';
      }
      if (key === 'suchen.wo.recentLabel') {
        return 'ZULETZT GESUCHT';
      }
      if (key === 'suchen.wo.selectionLabel') {
        return 'AUSWAHL';
      }
      if (key === 'suchen.wo.removeSelection') {
        return 'Auswahl entfernen';
      }
      if (key === 'suchen.wo.noResults') {
        return 'Keine Staedte gefunden';
      }
      if (key === 'suchen.searchButton') {
        return 'Search';
      }
      if (key === 'suchen.nearMe.chipLabel') {
        return 'In der Nähe';
      }
      if (key === 'suchen.nearMe.radiusLabel') {
        return 'Radius:';
      }
      if (key === 'suchen.nearMe.permissionDenied') {
        return 'Standort nicht verfügbar';
      }
      if (key === 'suchen.openNow.chipLabel') {
        return 'Jetzt geöffnet';
      }
      if (key === 'suchen.wer.forMe') {
        return 'For me';
      }
      if (key === 'suchen.wer.subtitle') {
        return 'Passende Angebote anzeigen';
      }
      if (key === 'suchen.wer.maennerLabel') {
        return 'Männer';
      }
      if (key === 'suchen.wer.frauenLabel') {
        return 'Frauen';
      }
      if (key === 'suchen.wer.kinderLabel') {
        return 'Kinder';
      }
      if (key === 'suchen.wer.decrementAriaLabel') {
        return `${String(params?.audience ?? '')} verringern`;
      }
      if (key === 'suchen.wer.incrementAriaLabel') {
        return `${String(params?.audience ?? '')} erhöhen`;
      }
      if (key === 'suchen.filter.items.muslim.title') {
        return 'Inhaber ist Muslim';
      }
      if (key === 'suchen.filter.items.muslim.subtitle') {
        return 'Muslimischer Inhaber';
      }
      if (key === 'suchen.filter.items.spenden.title') {
        return 'Spendet fuer Gute Zwecke';
      }
      if (key === 'suchen.filter.items.spenden.subtitle') {
        return 'Spendet fuer Gute Zwecke';
      }
      if (key === 'suchen.filter.items.solidaritaet.title') {
        return 'Unterstuetzt Muslime';
      }
      if (key === 'suchen.filter.items.solidaritaet.subtitle') {
        return 'Solidaritaet mit der Ummah';
      }
      if (key === 'suchen.filter.items.parken.title') {
        return 'Bietet Parkmoeglichkeiten';
      }
      if (key === 'suchen.filter.items.parken.subtitle') {
        return 'Parkplaetze vorhanden';
      }
      if (key === 'suchen.filter.items.gebet.title') {
        return 'Bietet Gebetsmoeglichkeiten';
      }
      if (key === 'suchen.filter.items.gebet.subtitle') {
        return 'Gebetsraum vorhanden';
      }
      if (key === 'suchen.title') {
        return 'Search Page';
      }
      if (key === 'common.loading') {
        return 'Wird geladen';
      }
      return key;
    },
  }),
}));

vi.mock('@/services/providers', () => ({
  fetchProviderCities: vi.fn(async () => ['Berlin', 'Frankfurt', 'Stuttgart']),
  fetchPopularCities: vi.fn(async () => [
    { city: 'Berlin', provider_count: 10 },
    { city: 'Frankfurt', provider_count: 6 },
    { city: 'Stuttgart', provider_count: 4 },
  ]),
  checkCityExists: vi.fn(async () => true),
  fetchAvailableFilters: vi.fn(async () => [
    { key: 'muslim', count: 5 },
    { key: 'spenden', count: 3 },
    { key: 'solidaritaet', count: 2 },
  ]),
}));

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: null } })),
    },
    rpc: vi.fn(async () => ({ data: [], error: null })),
    from: vi.fn(() => {
      throw new Error('unexpected supabase.from in search page test');
    }),
  },
}));

vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({ title, onBack }: { title: string; onBack?: () => void }) => (
    <div>
      {title}
      <button aria-label="page back" onClick={onBack} />
    </div>
  ),
}));

vi.mock('@/components/layout/ScrollablePageLayout', () => ({
  ScrollablePageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/components/layout/PageContent', () => ({
  PageContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('@/features/search/components/SectionSelector', () => ({
  SectionSelector: ({
    onSectionChange,
  }: {
    onSectionChange: (section: 'food' | 'ummah' | 'store') => void;
  }) => (
    <div>
      <button type="button" onClick={() => onSectionChange('food')}>
        Section food
      </button>
      <button type="button" onClick={() => onSectionChange('ummah')}>
        Section ummah
      </button>
      <button type="button" onClick={() => onSectionChange('store')}>
        Section store
      </button>
    </div>
  ),
}));

vi.mock('@/components/ui/ExpandSection', () => ({
  ExpandSection: ({
    title,
    children,
    isOpen,
    onToggle,
  }: {
    title: string;
    children: React.ReactNode;
    isOpen?: boolean;
    onToggle?: (next: boolean) => void;
  }) => (
    <section>
      <button type="button" onClick={() => onToggle?.(!isOpen)}>
        <h3>{title}</h3>
      </button>
      {isOpen ? <div>{children}</div> : null}
    </section>
  ),
}));

vi.mock('@/components/ui/Button', () => ({
  Button: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
    <button onClick={onClick}>{children}</button>
  ),
}));

vi.mock('@/features/search/components/EmptyCityCard', () => ({
  EmptyCityCard: ({ cityName }: { cityName: string }) => <div>Empty city: {cityName}</div>,
}));

describe('Search page Wo defaults and selection behavior', () => {
  const openWoAccordion = () => {
    const woHeading = screen.getByRole('heading', { name: /^Wo/ });
    const woToggle = woHeading.closest('button');

    if (!woToggle) {
      throw new Error('Wo accordion toggle button not found');
    }

    fireEvent.click(woToggle);
  };

  beforeEach(() => {
    // jsdom 31 matchMedia reports 1024px; this suite tests the mobile page (#1029)
    stubViewport(375);
    vi.clearAllMocks();
    mockSection = 'food';
    mockExtraParams = '';
    localStorage.clear();
    sessionStorage.clear();
  });

  // Wer accordion is behind enableWerFilter feature flag (disabled by default)
  it.skip('shows Wer accordion when inactive section resolves to food', async () => {
    mockSection = 'business';

    render(<SearchPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Wer: For me' })).toBeInTheDocument();
    });
  });

  it.skip('keeps Wer accordion open when switching from food to inactive section', async () => {
    const { rerender } = render(<SearchPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Wer: For me' }));
    expect(screen.getByRole('button', { name: 'Männer erhöhen' })).toBeInTheDocument();

    mockSection = 'business';
    rerender(<SearchPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Wer: For me' })).toBeInTheDocument();
    });
  });

  describe('back button (#995)', () => {
    let historyLength: ReturnType<typeof vi.spyOn> | undefined;

    // A normal tab counts the new-tab page, so history.length is 2 even on a direct link.
    beforeEach(() => {
      historyLength = vi.spyOn(window.history, 'length', 'get').mockReturnValue(2);
    });

    afterEach(() => {
      historyLength?.mockRestore();
      mockPathname = '/search';
    });

    // The hook tracks the entry page in module state; load a fresh hook and page per test.
    async function renderEnteredFrom(entry: string) {
      vi.resetModules();
      const { useTrackInAppNavigation } = await import('@/hooks/useBackOrFallback');
      mockPathname = entry;
      const tracker = renderHook(() => useTrackInAppNavigation());
      mockPathname = '/search';
      tracker.rerender();
      const { default: Page } = await import('./page');
      render(<Page />);
    }

    it('opened by direct link, back or close lands on /', async () => {
      await renderEnteredFrom('/search');

      fireEvent.click(screen.getByRole('button', { name: 'page back' }));

      expect(mockReplace).toHaveBeenCalledWith('/');
      expect(mockBack).not.toHaveBeenCalled();
    });

    it('reached from inside the app, back or close returns to the previous page', async () => {
      await renderEnteredFrom('/food');

      fireEvent.click(screen.getByRole('button', { name: 'page back' }));

      expect(mockBack).toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalledWith('/');
    });

    it('changing a filter does not add a history entry', async () => {
      mockExtraParams = '&city=Berlin&open=wo';
      render(<SearchPage />);
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: 'Wo: Berlin' })).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Auswahl entfernen' }));
      fireEvent.click(screen.getByRole('button', { name: 'Values & Amenities' }));
      fireEvent.click(await screen.findByRole('checkbox', { name: /Inhaber ist Muslim/i }));

      expect(mockReplace).toHaveBeenCalledWith(expect.stringMatching(/^\/search\?/));
      expect(mockPush).not.toHaveBeenCalled();
    });
  });

  it('uses onboarding selectedCity as active Wo selection without requiring typing', async () => {
    localStorage.setItem('selectedCity', 'Berlin');

    render(<SearchPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Wo: Berlin' })).toBeInTheDocument();
    });

    openWoAccordion();
    await screen.findByLabelText('Search city');

    // Selection should be visible immediately, matching Was UX (no typing needed).
    expect(screen.getByLabelText('Search city')).toHaveValue('');
    expect(screen.getByText('AUSWAHL')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Auswahl entfernen' })).toBeInTheDocument();
  });

  it('closes Wo city options after selecting a city and shows selection clear action', async () => {
    localStorage.setItem('selectedCity', 'Berlin');
    render(<SearchPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Wo: Berlin' })).toBeInTheDocument();
    });

    openWoAccordion();
    expect(screen.getByText('AUSWAHL')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Auswahl entfernen' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Wo: Berlin' })).toBeInTheDocument();
  });

  it('clear all resets Wo selected state and header', async () => {
    localStorage.setItem('selectedCity', 'Berlin');

    render(<SearchPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Wo: Berlin' })).toBeInTheDocument();
    });

    expect(screen.getByRole('heading', { name: 'Wo: Berlin' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));

    expect(screen.getByRole('heading', { name: 'Wo?' })).toBeInTheDocument();
    expect(screen.queryByText('AUSWAHL')).not.toBeInTheDocument();
  });

  it.skip('clear all resets Wer title and counters to default', async () => {
    render(<SearchPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Wer: For me' }));
    fireEvent.click(screen.getByRole('button', { name: 'Frauen erhöhen' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Wer: Männer, Frauen' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));

    expect(screen.getByRole('button', { name: 'Wer: For me' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Wer: For me' }));
    expect(screen.getAllByText('1')).toHaveLength(1);
    expect(screen.getAllByText('0')).toHaveLength(2);
  });

  it('keeps only one accordion open at a time', async () => {
    localStorage.removeItem('selectedCity');
    render(<SearchPage />);

    // Wait for async fetchAvailableFilters to resolve
    await waitFor(() => {
      expect(screen.getByLabelText('Angebote suchen')).toBeInTheDocument();
    });

    openWoAccordion();
    expect(screen.getByLabelText('Search city')).toBeInTheDocument();
    expect(screen.queryByLabelText('Angebote suchen')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Values & Amenities' }));
    expect(screen.getByRole('checkbox', { name: /Inhaber ist Muslim/i })).toBeInTheDocument();
    expect(screen.queryByLabelText('Search city')).not.toBeInTheDocument();

    openWoAccordion();
    expect(screen.getByLabelText('Search city')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /Inhaber ist Muslim/i })).not.toBeInTheDocument();
  });

  it('shows filter count in title and clears it with clear all', async () => {
    render(<SearchPage />);

    // Wait for async fetchAvailableFilters to resolve
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Values & Amenities' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Values & Amenities' }));

    fireEvent.click(screen.getByRole('checkbox', { name: /Inhaber ist Muslim/i }));

    expect(screen.getByRole('heading', { name: 'Values & Amenities: 1' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));

    expect(screen.getByRole('heading', { name: 'Values & Amenities' })).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Values & Amenities: 1' }),
    ).not.toBeInTheDocument();
  });

  it('[Plan 196 — corrected placement] does not render the near-me/open-now chip row on the filter page', () => {
    render(<SearchPage />);

    expect(screen.queryByRole('button', { name: /In der Nähe/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Jetzt geöffnet/i })).not.toBeInTheDocument();
  });

  it('[#945 AC1] hydrates city from URL param and shows clear button', async () => {
    mockExtraParams = '&city=Berlin&open=wo';

    render(<SearchPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Wo: Berlin' })).toBeInTheDocument();
    });

    expect(screen.getByText('AUSWAHL')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Auswahl entfernen' })).toBeInTheDocument();
  });

  it('[#945 AC2] deselecting city from URL param removes city from URL', async () => {
    mockExtraParams = '&city=Berlin&open=wo';

    render(<SearchPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Wo: Berlin' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Auswahl entfernen' }));

    expect(screen.getByRole('heading', { name: 'Wo?' })).toBeInTheDocument();
    expect(mockReplace).toHaveBeenCalledWith(expect.stringMatching(/^\/search\?/));
    const replacedUrl = mockReplace.mock.calls[0][0] as string;
    expect(new URLSearchParams(replacedUrl.split('?')[1]).has('city')).toBe(false);
  });

  it('[#945 AC3] after clearing city the selection is gone and popular cities return', async () => {
    mockExtraParams = '&city=Berlin&open=wo';

    render(<SearchPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Wo: Berlin' })).toBeInTheDocument();
    });

    expect(screen.getByText('AUSWAHL')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Auswahl entfernen' }));

    expect(screen.queryByText('AUSWAHL')).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('BELIEBT')).toBeInTheDocument();
    });
  });

  it('[#945 AC4] city deselection does not inject near_me param', async () => {
    mockExtraParams = '&city=Berlin&open=wo';

    render(<SearchPage />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Wo: Berlin' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Auswahl entfernen' }));

    const replacedUrl = mockReplace.mock.calls[0][0] as string;
    expect(new URLSearchParams(replacedUrl.split('?')[1]).has('near_me')).toBe(false);
  });
});

describe('desktop redirect (#1029)', () => {
  const redirectedTo = () =>
    mockReplace.mock.calls
      .map(([url]) => url as string)
      .filter((url) => !url.startsWith('/search'));

  beforeEach(() => {
    vi.clearAllMocks();
    mockSection = '';
    mockExtraParams = '';
    window.history.replaceState(null, '', '/search');
  });

  afterEach(() => vi.restoreAllMocks());

  // The page reads the live URL at redirect time, so keep window.location in step with the mock.
  const openSearch = (query: string) => {
    window.history.replaceState(null, '', `/search?${query}`);
    const [section, ...rest] = query.split('&');
    mockSection = section.replace('section=', '') as typeof mockSection;
    mockExtraParams = rest.length ? `&${rest.join('&')}` : '';
    render(<SearchPage />);
  };

  it('when I open /search at 768px and wider, I land on /food with replace, not push', async () => {
    stubViewport(768);
    openSearch('section=');
    await waitFor(() => expect(redirectedTo()).toEqual(['/food']));
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('when I open /search?section=store at 1280px while Stores is inactive, I land on /food like the mobile Search button', async () => {
    stubViewport(1280);
    openSearch('section=store');
    await waitFor(() => expect(redirectedTo()).toEqual(['/food']));
  });

  it('when I open /search?section=ummah&q=pizza&city=Berlin at 1280px, I land on results with q and city kept (Ummah inactive, so Food)', async () => {
    stubViewport(1280);
    openSearch('section=ummah&q=pizza&city=Berlin&open=wo');
    await waitFor(() => expect(redirectedTo()).toEqual(['/food/berlin?q=pizza']));
  });

  it('trims q before building the results URL', async () => {
    stubViewport(1280);
    openSearch('section=food&q=%20%20pizza%20%20');
    await waitFor(() => expect(redirectedTo()).toEqual(['/food?q=pizza']));
  });

  it('drops a city that slugifies to nothing instead of producing /food/', async () => {
    stubViewport(1280);
    openSearch('section=food&city=%21%21%21&q=pizza');
    await waitFor(() => expect(redirectedTo()).toEqual(['/food?q=pizza']));
  });

  it('keeps hostile city and q input inside the path segment and the q param', async () => {
    stubViewport(1280);
    openSearch('section=food&city=..%2F..%2Fadmin&q=pizza%26filters%3Dx');
    await waitFor(() => expect(redirectedTo()).toEqual(['/food/admin?q=pizza%26filters%3Dx']));
  });

  it('when I open /search at 375px, I stay on /search', async () => {
    stubViewport(375);
    openSearch('section=');
    await screen.findByRole('heading', { name: 'Wo?' });
    expect(redirectedTo()).toEqual([]);
  });

  it('when I open /search at 767px, I stay on /search', async () => {
    stubViewport(767);
    openSearch('section=');
    await screen.findByRole('heading', { name: 'Wo?' });
    expect(redirectedTo()).toEqual([]);
  });

  it('when I widen the window from 375px to 1280px, I am redirected once', async () => {
    const viewport = stubViewport(375);
    openSearch('section=food&q=pizza');
    await screen.findByRole('heading', { name: 'Wo?' });
    expect(redirectedTo()).toEqual([]);

    act(() => viewport.resize(1280));
    await waitFor(() => expect(redirectedTo()).toEqual(['/food?q=pizza']));

    act(() => viewport.resize(375));
    act(() => viewport.resize(1280));
    expect(redirectedTo()).toEqual(['/food?q=pizza']);
    expect(mockPush).not.toHaveBeenCalled();
  });

  it('after I leave /search, widening the window does not redirect', async () => {
    const viewport = stubViewport(375);
    openSearch('section=');
    await screen.findByRole('heading', { name: 'Wo?' });
    cleanup();
    act(() => viewport.resize(1280));
    expect(redirectedTo()).toEqual([]);
  });

  describe('mobile page skips its data requests on desktop (#1112)', () => {
    it('when I open /search at 1280px, the mobile page makes no Supabase requests before the redirect', async () => {
      stubViewport(1280);
      openSearch('section=food&q=pizza');
      await waitFor(() => expect(redirectedTo()).toEqual(['/food?q=pizza']));
      // Outlast the 250 ms search debounce so a leaked delayed call is caught too.
      await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
      expect(supabase.auth.getUser).not.toHaveBeenCalled();
      expect(supabase.rpc).not.toHaveBeenCalled();
      expect(supabase.from).not.toHaveBeenCalled();
      expect(fetchPopularCities).not.toHaveBeenCalled();
      expect(fetchProviderCities).not.toHaveBeenCalled();
      expect(fetchAvailableFilters).not.toHaveBeenCalled();
    });

    it('when I open /search at 375px, requests and layout are unchanged', async () => {
      stubViewport(375);
      openSearch('section=food&q=pizza');
      await screen.findByRole('heading', { name: 'Wo?' });
      await waitFor(() => expect(supabase.auth.getUser).toHaveBeenCalled());
      expect(fetchPopularCities).toHaveBeenCalled();
      expect(fetchProviderCities).toHaveBeenCalled();
      expect(fetchAvailableFilters).toHaveBeenCalled();
      // The three debounced food searches (concepts, categories, menu items).
      await waitFor(() => expect(supabase.rpc).toHaveBeenCalledTimes(3));
      expect(redirectedTo()).toEqual([]);
    });

    it('when I open /search at 375px, the server HTML already shows the mobile page (no blank first paint)', () => {
      mockSection = 'food';
      expect(renderToString(<SearchPage />)).toContain('Wo?');
    });

    it('when I widen from 375px to 1280px after load, I am still redirected to the results page', async () => {
      const viewport = stubViewport(375);
      openSearch('section=food&q=pizza');
      await screen.findByRole('heading', { name: 'Wo?' });
      act(() => viewport.resize(1280));
      await waitFor(() => expect(redirectedTo()).toEqual(['/food?q=pizza']));
    });
  });

  it('the only exposed loading status announces the localized common.loading text', () => {
    stubViewport(1280);
    openSearch('section=');
    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]).toHaveTextContent('Wird geladen');
  });
});
