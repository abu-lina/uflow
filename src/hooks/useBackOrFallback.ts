'use client';

import { useCallback, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';

// Pathname this tab entered the app on (direct link, new tab, external referrer).
// router.back() from there is a no-op or leaves uFlow, so we fall back instead.
// shortcut: a hard reload, a query-only change, or re-entering the entry page in-app falls
// back to the caller's fallback route, and it assumes in-app links push history; move to
// sessionStorage or history.state if those cases matter.
let entryPathname: string | null = null;

/** Mount once in the root layout so useBackOrFallback knows where the tab entered. */
export function useTrackInAppNavigation() {
  const pathname = usePathname();

  useEffect(() => {
    entryPathname ??= pathname;
  }, [pathname]);
}

/**
 * Close/back handler: go back inside uFlow, otherwise replace the current page with
 * `fallback` so browser Back doesn't return to the page the user just left.
 */
export function useBackOrFallback(fallback = '/food') {
  const router = useRouter();
  const pathname = usePathname();

  return useCallback(() => {
    if (entryPathname !== null && pathname !== entryPathname) router.back();
    // Same-origin paths only: '//host', '/\host' and schemes would navigate off uFlow.
    else router.replace(/^\/(?![/\\])/.test(fallback) ? fallback : '/');
  }, [router, pathname, fallback]);
}

/** Edit sub-pages: go back inside uFlow, otherwise up one segment to the parent edit route. */
export function useBackOrParent() {
  const pathname = usePathname();
  return useBackOrFallback(pathname.slice(0, pathname.lastIndexOf('/')) || '/');
}
