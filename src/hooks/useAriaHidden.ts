'use client';

import { RefObject, useEffect } from 'react';

// Stack-safe: several modals can be open at once (a confirm dialog over a pop-up). Each background element keeps the
// aria-hidden it had before ANY modal touched it, plus how many open modals currently need it hidden. It is restored
// only when the last of them lets go, whatever order they close in, so nothing is left hidden from screen readers.
const hidden = new Map<HTMLElement, { original: string | null; holders: number }>();

export function useAriaHidden(containerRef: RefObject<HTMLElement | null>, isOpen: boolean): void {
  useEffect(() => {
    if (!isOpen) return;

    const container = containerRef.current;
    const mine: HTMLElement[] = [];

    for (const sibling of Array.from(document.body.children) as HTMLElement[]) {
      if (sibling === container) continue;
      if (sibling.tagName === 'SCRIPT') continue;
      const entry = hidden.get(sibling) ?? {
        original: sibling.getAttribute('aria-hidden'),
        holders: 0,
      };
      entry.holders += 1;
      hidden.set(sibling, entry);
      sibling.setAttribute('aria-hidden', 'true');
      mine.push(sibling);
    }

    return () => {
      for (const sibling of mine) {
        const entry = hidden.get(sibling);
        if (!entry) continue;
        entry.holders -= 1;
        if (entry.holders > 0) continue;
        hidden.delete(sibling);
        if (entry.original === null) sibling.removeAttribute('aria-hidden');
        else sibling.setAttribute('aria-hidden', entry.original);
      }
    };
  }, [isOpen, containerRef]);
}
