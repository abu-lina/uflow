'use client';

import { useEffect, useState } from 'react';

const SHOW_AT_TOP = 64; // px before the header can hide
const MIN_DELTA = 8; // px; smaller movements are jitter

// Pages scroll inside <main> or an inner container, not the window (#1123), and scroll events do
// not bubble, so listen in the capture phase and read whichever element scrolled.
export function useScrollDirection() {
  const [isVisible, setIsVisible] = useState(true);
  useEffect(() => {
    const lastTop = new WeakMap<EventTarget, number>();
    const handleScroll = (event: Event) => {
      const target = event.target;
      if (!target) return;
      const top = target instanceof Element ? target.scrollTop : window.scrollY;
      const delta = top - (lastTop.get(target) ?? 0);
      // Horizontal scrolling leaves scrollTop unchanged, so it never toggles the header.
      if (Math.abs(delta) < MIN_DELTA) return;
      lastTop.set(target, top);
      setIsVisible(top < SHOW_AT_TOP || delta < 0);
    };

    document.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    return () => document.removeEventListener('scroll', handleScroll, { capture: true });
  }, []);

  return { isVisible };
}
