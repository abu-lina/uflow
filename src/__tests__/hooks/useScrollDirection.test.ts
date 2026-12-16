// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useScrollDirection } from '@/hooks/useScrollDirection';

// #1123: pages scroll inside <main> or an inner div, never the window.
function scroller(parent: HTMLElement = document.body): HTMLDivElement {
  const el = document.createElement('div');
  parent.appendChild(el);
  return el;
}

function hiddenAfterScrollDown() {
  const main = scroller();
  const hook = renderHook(({ key }) => useScrollDirection(key), { initialProps: { key: '/a' } });
  scrollTo(main, 100);
  scrollTo(main, 300);
  expect(hook.result.current.isVisible).toBe(false);
  return { main, hook };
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
    const {
      main,
      hook: { result },
    } = hiddenAfterScrollDown();
    scrollTo(main, 200);
    expect(result.current.isVisible).toBe(true);
  });

  it('at the top of the page the header is shown', () => {
    const {
      main,
      hook: { result },
    } = hiddenAfterScrollDown();
    scrollTo(main, 10);
    expect(result.current.isVisible).toBe(true);
  });

  it('tiny scroll movements do not toggle the header', () => {
    const {
      main,
      hook: { result },
    } = hiddenAfterScrollDown();
    scrollTo(main, 296);
    expect(result.current.isVisible).toBe(false);
  });

  it('horizontal scrolling of another container does not show the header', () => {
    const chips = scroller();
    const {
      hook: { result },
    } = hiddenAfterScrollDown();
    act(() => {
      chips.scrollLeft = 50;
      chips.dispatchEvent(new Event('scroll'));
    });
    expect(result.current.isVisible).toBe(false);
  });

  it('slowly scrolling back above 64px shows the header even in steps under 8px', () => {
    const main = scroller();
    const { result } = renderHook(() => useScrollDirection('/a'));
    scrollTo(main, 30);
    scrollTo(main, 70);
    expect(result.current.isVisible).toBe(false);
    scrollTo(main, 63);
    expect(result.current.isVisible).toBe(true);
  });

  it('a container first seen part-way down does not hide the header when I scroll it up', () => {
    const main = scroller();
    const { result } = renderHook(() => useScrollDirection('/a'));
    scrollTo(main, 500);
    expect(result.current.isVisible).toBe(true);
    scrollTo(main, 490);
    expect(result.current.isVisible).toBe(true);
  });

  for (const [name, attr, value] of [
    ['a dialog', 'role', 'dialog'],
    ['a listbox', 'role', 'listbox'],
    ['the desktop header', 'data-desktop-header', ''],
  ]) {
    it(`scrolling inside ${name} does not move the header`, () => {
      const box = document.createElement('div');
      box.setAttribute(attr, value);
      document.body.appendChild(box);
      const inner = scroller(box);
      const { result } = renderHook(() => useScrollDirection('/a'));
      scrollTo(inner, 100);
      scrollTo(inner, 300);
      expect(result.current.isVisible).toBe(true);
    });
  }

  it('after I navigate to another page, the header shows again', () => {
    const { hook } = hiddenAfterScrollDown();
    hook.rerender({ key: '/b' });
    expect(hook.result.current.isVisible).toBe(true);
  });
});
