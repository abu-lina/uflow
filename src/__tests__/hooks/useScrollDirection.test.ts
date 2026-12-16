// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useScrollDirection } from '@/hooks/useScrollDirection';

// #1123: pages scroll inside <main> or an inner div, never the window.
function scroller(): HTMLDivElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

function scrollTo(el: HTMLElement, top: number) {
  act(() => {
    el.scrollTop = top;
    el.dispatchEvent(new Event('scroll'));
  });
}

describe('useScrollDirection (#1123)', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('when I scroll down inside a page container, the header hides', () => {
    const main = scroller();
    const { result } = renderHook(() => useScrollDirection());
    scrollTo(main, 100);
    scrollTo(main, 300);
    expect(result.current.isVisible).toBe(false);
  });

  it('when I scroll back up, the header shows again', () => {
    const main = scroller();
    const { result } = renderHook(() => useScrollDirection());
    scrollTo(main, 300);
    scrollTo(main, 200);
    expect(result.current.isVisible).toBe(true);
  });

  it('at the top of the page the header is shown', () => {
    const main = scroller();
    const { result } = renderHook(() => useScrollDirection());
    scrollTo(main, 300);
    scrollTo(main, 10);
    expect(result.current.isVisible).toBe(true);
  });

  it('tiny scroll movements do not toggle the header', () => {
    const main = scroller();
    const { result } = renderHook(() => useScrollDirection());
    scrollTo(main, 300);
    scrollTo(main, 296);
    expect(result.current.isVisible).toBe(false);
  });

  it('horizontal scrolling of another container does not show the header', () => {
    const main = scroller();
    const chips = scroller();
    const { result } = renderHook(() => useScrollDirection());
    scrollTo(main, 300);
    act(() => {
      chips.scrollLeft = 50;
      chips.dispatchEvent(new Event('scroll'));
    });
    expect(result.current.isVisible).toBe(false);
  });
});
