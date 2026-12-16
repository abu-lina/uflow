'use client';

import { useEffect, useState } from 'react';

const SHOW_AT_TOP = 64; // px before the header can hide
const MIN_DELTA = 8; // px; smaller movements are jitter
// Scrollers that are not the page: dialogs, dropdown lists, text fields, the header itself.
const NOT_PAGE =
  '[role="dialog"], [role="listbox"], [role="menu"], textarea, [data-desktop-header]';

// Pages scroll inside <main> or an inner container, not the window (#1123), and scroll events do
// not bubble, so listen in the capture phase and read whichever element scrolled.
// `resetKey` (the pathname) shows the header again after navigation.
export function useScrollDirection(resetKey?: string) {
  const [isVisible, setIsVisible] = useState(true);
  useEffect(() => {
    setIsVisible(true);
    const lastTop = new WeakMap<EventTarget, number>();
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (!target || (target instanceof Element && target.closest(NOT_PAGE))) return;
      const top = target instanceof Element ? target.scrollTop : window.scrollY;
      const last = lastTop.get(target);
      // First event from this scroller only sets the baseline; its start position is unknown.
      if (last === undefined) return void lastTop.set(target, top);
      if (top < SHOW_AT_TOP) {
        lastTop.set(target, top);
        return setIsVisible(true);
      }
      // Horizontal scrolling leaves scrollTop unchanged, so it never toggles the header.
      if (Math.abs(top - last) < MIN_DELTA) return;
      lastTop.set(target, top);
      setIsVisible(top < last);
    };

    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', handleScroll, { capture: true });
  }, [resetKey]);

  return { isVisible };
}
