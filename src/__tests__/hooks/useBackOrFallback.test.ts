// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const back = vi.fn();
const push = vi.fn();
const replace = vi.fn();
let pathname = '/p/1';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back, push, replace }),
  usePathname: () => pathname,
}));

// The in-app flag is module state; load a fresh copy per test.
async function load() {
  vi.resetModules();
  return import('@/hooks/useBackOrFallback');
}

describe('useBackOrFallback (#986)', () => {
  beforeEach(() => {
    back.mockClear();
    push.mockClear();
    replace.mockClear();
    pathname = '/p/1';
  });

  afterEach(() => {
    Object.defineProperty(document, 'referrer', { value: '', configurable: true });
  });

  it('direct entry falls back to /food', async () => {
    const { useBackOrFallback, useTrackInAppNavigation } = await load();
    renderHook(() => useTrackInAppNavigation());
    const { result } = renderHook(() => useBackOrFallback());

    result.current();

    expect(replace).toHaveBeenCalledWith('/food');
    expect(back).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('external referrer is not treated as in-app history', async () => {
    Object.defineProperty(document, 'referrer', {
      value: 'https://www.google.com/',
      configurable: true,
    });
    const { useBackOrFallback, useTrackInAppNavigation } = await load();
    renderHook(() => useTrackInAppNavigation());
    const { result } = renderHook(() => useBackOrFallback());

    result.current();

    expect(replace).toHaveBeenCalledWith('/food');
    expect(back).not.toHaveBeenCalled();
  });

  it('in-app entry goes back', async () => {
    pathname = '/food';
    const { useBackOrFallback, useTrackInAppNavigation } = await load();
    const tracker = renderHook(() => useTrackInAppNavigation());
    pathname = '/p/1';
    tracker.rerender();
    const { result } = renderHook(() => useBackOrFallback());

    result.current();

    expect(back).toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('returning to the entry page falls back to /food', async () => {
    const { useBackOrFallback, useTrackInAppNavigation } = await load();
    const tracker = renderHook(() => useTrackInAppNavigation());
    pathname = '/food';
    tracker.rerender();
    pathname = '/p/1';
    tracker.rerender();
    const { result } = renderHook(() => useBackOrFallback());

    result.current();

    expect(replace).toHaveBeenCalledWith('/food');
    expect(back).not.toHaveBeenCalled();
  });

  it('the fallback replaces the abandoned page in history instead of pushing (#995)', async () => {
    const { useBackOrFallback, useTrackInAppNavigation } = await load();
    renderHook(() => useTrackInAppNavigation());
    const { result } = renderHook(() => useBackOrFallback('/'));

    result.current();

    expect(replace).toHaveBeenCalledWith('/');
    expect(push).not.toHaveBeenCalled();
  });

  it.each([
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/\r/evil.example',
    '/\n/evil.example',
    'https://evil.example',
    'javascript:alert(1)',
    '',
  ])(
    'a fallback that is not a same-origin path (%s) goes to / instead (#995)',
    async (fallback) => {
      const { useBackOrFallback, useTrackInAppNavigation } = await load();
      renderHook(() => useTrackInAppNavigation());
      const { result } = renderHook(() => useBackOrFallback(fallback));

      result.current();

      expect(replace).toHaveBeenCalledWith('/');
    },
  );
});

describe('useBackOrParent (#995)', () => {
  beforeEach(() => {
    back.mockClear();
    replace.mockClear();
  });

  it('direct entry on an edit sub-page falls back to its parent edit route', async () => {
    pathname = '/dashboard/providers/p1/edit/hours';
    const { useBackOrParent, useTrackInAppNavigation } = await load();
    renderHook(() => useTrackInAppNavigation());
    const { result } = renderHook(() => useBackOrParent());

    result.current();

    expect(replace).toHaveBeenCalledWith('/dashboard/providers/p1/edit');
    expect(back).not.toHaveBeenCalled();
  });

  it('a trailing slash still falls back to the parent, not the current page', async () => {
    pathname = '/a/b/';
    const { useBackOrParent, useTrackInAppNavigation } = await load();
    renderHook(() => useTrackInAppNavigation());
    const { result } = renderHook(() => useBackOrParent());

    result.current();

    expect(replace).toHaveBeenCalledWith('/a');
  });

  it('a top-level page falls back to /', async () => {
    pathname = '/terms';
    const { useBackOrParent, useTrackInAppNavigation } = await load();
    renderHook(() => useTrackInAppNavigation());
    const { result } = renderHook(() => useBackOrParent());

    result.current();

    expect(replace).toHaveBeenCalledWith('/');
  });

  it('in-app entry on an edit sub-page goes back', async () => {
    pathname = '/dashboard/providers/p1/edit';
    const { useBackOrParent, useTrackInAppNavigation } = await load();
    const tracker = renderHook(() => useTrackInAppNavigation());
    pathname = '/dashboard/providers/p1/edit/hours';
    tracker.rerender();
    const { result } = renderHook(() => useBackOrParent());

    result.current();

    expect(back).toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});
