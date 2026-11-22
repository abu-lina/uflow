// @vitest-environment jsdom
/**
 * #996: browser back/forward changes ?view= and the map/list view follows it.
 * The URL is the source of truth; toggling keeps writing via replace().
 */

import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useMapDiscovery, type ViewMode } from '@/features/search/hooks/useMapDiscovery';

vi.mock('@/services/providers', () => ({
  getMapLocations: vi.fn(async () => []),
}));

describe('#996 useMapDiscovery follows ?view= on back/forward', () => {
  let mockReplace: Mock<(url: string, options?: { scroll?: boolean }) => void>;
  const geo = { status: 'idle', coords: null };

  beforeEach(() => {
    mockReplace = vi.fn();
  });

  afterEach(() => {
    cleanup();
  });

  // Simulates the /food page: default view is list, the URL feeds options.view.
  function renderFood(initialView: string | null) {
    return renderHook(
      ({ view }: { view: string | null }) =>
        useMapDiscovery(
          geo,
          'list' as ViewMode,
          null,
          {
            searchParams: new URLSearchParams(view ? `view=${view}` : ''),
            pathname: '/food',
            replace: mockReplace,
          },
          { view },
        ),
      { initialProps: { view: initialView } },
    );
  }

  it('when the view search param changes to map, viewMode flips to map', () => {
    const { result, rerender } = renderFood(null);
    expect(result.current.viewMode).toBe('list');

    rerender({ view: 'map' });

    expect(result.current.viewMode).toBe('map');
  });

  it('when the view search param is removed, viewMode returns to the default view', () => {
    const { result, rerender } = renderFood('map');
    expect(result.current.viewMode).toBe('map');

    rerender({ view: null });

    expect(result.current.viewMode).toBe('list');
  });

  it('a URL-driven view change does not write the URL back (no loop)', () => {
    const { rerender } = renderFood(null);

    rerender({ view: 'map' });
    rerender({ view: null });
    rerender({ view: 'map' });

    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('toggling still writes the URL via replace, once, and the echoed URL does not write again', () => {
    const { result, rerender } = renderFood(null);

    act(() => result.current.toggleViewMode());
    expect(mockReplace).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledWith('/food?view=map', { scroll: false });

    // Router delivers the replaced URL back to the page.
    rerender({ view: 'map' });

    expect(result.current.viewMode).toBe('map');
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });
});
