import { vi } from 'vitest';

type ChangeListener = (event: MediaQueryListEvent) => void;

/**
 * Pins window.matchMedia to a viewport width. jsdom 31 implements matchMedia against a
 * fixed 1024px viewport (changing innerWidth has no effect), so suites that test
 * mobile-only UI must pin the width. resize() fires `change` on lists whose result flips.
 *
 * shortcut: only `(min-width: Npx)` is evaluated; any other query is false. Extend if a
 * component under test needs max-width or other features.
 */
export function stubViewport(initialWidth: number) {
  let width = initialWidth;
  const lists: Array<{ query: string; min: number; listeners: Set<ChangeListener> }> = [];
  const matches = (min: number) => width >= min;

  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
    const min = Number(/min-width:\s*(\d+)px/.exec(query)?.[1] ?? Infinity);
    const entry = { query, min, listeners: new Set<ChangeListener>() };
    lists.push(entry);
    return {
      media: query,
      get matches() {
        return matches(min);
      },
      onchange: null,
      addEventListener: (_type: string, listener: ChangeListener) => entry.listeners.add(listener),
      removeEventListener: (_type: string, listener: ChangeListener) =>
        entry.listeners.delete(listener),
      addListener: (listener: ChangeListener) => entry.listeners.add(listener),
      removeListener: (listener: ChangeListener) => entry.listeners.delete(listener),
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
  });

  return {
    resize(next: number) {
      const before = lists.map((list) => matches(list.min));
      width = next;
      lists.forEach((list, i) => {
        const now = matches(list.min);
        if (now === before[i]) return;
        list.listeners.forEach((listener) =>
          listener({ matches: now, media: list.query } as MediaQueryListEvent),
        );
      });
    },
    listenerCount: (query?: string) =>
      lists
        .filter((list) => query === undefined || list.query === query)
        .reduce((total, list) => total + list.listeners.size, 0),
  };
}
