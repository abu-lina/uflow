// @vitest-environment jsdom
/**
 * #1278: every listing link and share URL uses the readable address (part 3 of #921).
 * Approved listings with an address link straight to it; everything else keeps the ID form.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import React from 'react';

const ID = '11111111-1111-4111-8111-111111111111';
const CS_ID = '22222222-2222-4222-8222-222222222222';
const PENDING_ID = '33333333-3333-4333-8333-333333333333';

const { mockPush, mockPrefetch, providersRead } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockPrefetch: vi.fn(),
  providersRead: {
    calls: [] as { table: string; ops: unknown[][] }[],
    result: { data: [] as unknown[] | null, error: null as unknown },
  },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, prefetch: mockPrefetch, replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock('@/lib/supabase/client', () => {
  const from = (table: string) => {
    const call = { table, ops: [] as unknown[][] };
    providersRead.calls.push(call);
    const builder: Record<string, unknown> = {};
    for (const op of ['select', 'in', 'eq', 'not', 'is']) {
      builder[op] = (...args: unknown[]) => {
        call.ops.push([op, ...args]);
        return builder;
      };
    }
    builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(providersRead.result).then(resolve, reject);
    return builder;
  };
  const auth = {
    getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    getUser: vi.fn().mockResolvedValue({ data: { user: null }, error: null }),
    onAuthStateChange: vi
      .fn()
      .mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
  };
  const supabase = { from, auth };
  return { supabase, createClient: () => supabase };
});

vi.mock('@/features/providers/components/ProviderCard', () => ({
  ProviderCard: (props: { provider_name?: string }) => <span>{props.provider_name}</span>,
}));

vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ t: (k: string) => k, language: 'en' }),
}));

vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const { mockLogApp } = vi.hoisted(() => ({ mockLogApp: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logApp: mockLogApp }));

import { listingHref } from '@/lib/listing-address';
import { useListingPaths } from '@/hooks/useListingPaths';
import { fetchListingPaths } from '@/services/listingPaths';
import { DiscoveryResultsGrid } from '@/features/search/components/DiscoveryResultsGrid';
import { HomeNearMeList } from '@/features/search/components/HomeNearMeList';
import { ChatMessage } from '@/features/chat/components/ChatMessage';
import { ProfileProviderDetailButtons } from '@/features/providers/pages/ProfileProviderDetailButtons';

function Wrapper({ children }: { children: React.ReactNode }) {
  // One client per mounted wrapper: rerender must keep the cache, as the app's provider does.
  const [client] = React.useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function approvedRows() {
  return [
    { provider_id: ID, listing_type: 'food', listing_address: 'antep-sofrasi-stuttgart' },
    { provider_id: CS_ID, listing_type: 'ummah', listing_address: 'tafel-stuttgart' },
  ];
}

beforeEach(() => {
  mockLogApp.mockReset();
  mockPush.mockReset();
  mockPrefetch.mockReset();
  providersRead.calls.length = 0;
  providersRead.result = { data: approvedRows(), error: null };
});

describe('when a listing has no address (pending, rejected, draft) or its address is unknown, its link keeps the ID form', () => {
  it('pending, rejected and draft listings link by ID even if an old address is stored', () => {
    for (const review_status of ['pending', 'rejected', 'draft']) {
      expect(
        listingHref({
          provider_id: ID,
          listing_type: 'food',
          listing_address: 'old-name-berlin',
          review_status,
        }),
      ).toBe(`/p/${ID}`);
    }
  });

  it('a stored address that is not address-shaped is not used (ID form instead)', () => {
    for (const listing_address of ['Bad Address', '../admin', ID, 'x'.repeat(101), 'trailing-']) {
      expect(
        listingHref({
          provider_id: ID,
          listing_type: 'food',
          listing_address,
          review_status: 'approved',
        }),
      ).toBe(`/p/${ID}`);
    }
  });

  it('an approved listing without an address links by ID', () => {
    expect(
      listingHref({
        provider_id: ID,
        listing_type: 'food',
        listing_address: null,
        review_status: 'approved',
      }),
    ).toBe(`/p/${ID}`);
    expect(
      listingHref({ provider_id: CS_ID, listing_type: 'ummah', review_status: 'approved' }),
    ).toBe(`/community-services/${CS_ID}`);
  });

  it('links stay in ID form until the address read returns, and when it fails (error logged, user sees nothing)', async () => {
    providersRead.result = { data: null, error: { message: 'boom' } };
    const { result } = renderHook(() => useListingPaths([ID]), { wrapper: Wrapper });
    expect(result.current(ID, 'food')).toBe(`/p/${ID}`);
    await waitFor(() => expect(mockLogApp).toHaveBeenCalledWith('error', expect.anything()));
    expect(result.current(ID, 'food')).toBe(`/p/${ID}`);
  });

  it('a failed read is not kept: the next mount reads again and gets the address', async () => {
    const client = new QueryClient();
    const shared = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    providersRead.result = { data: null, error: { message: 'boom' } };
    const first = renderHook(() => useListingPaths([ID]), { wrapper: shared });
    await waitFor(() => expect(mockLogApp).toHaveBeenCalled());
    first.unmount();
    providersRead.result = { data: approvedRows(), error: null };
    const second = renderHook(() => useListingPaths([ID]), { wrapper: shared });
    await waitFor(() => expect(second.result.current(ID)).toBe('/p/antep-sofrasi-stuttgart'));
  });

  it('the address read only asks for approved listings, so a pending one never gets an address link', async () => {
    providersRead.result = { data: [], error: null };
    const { result } = renderHook(() => useListingPaths([PENDING_ID]), { wrapper: Wrapper });
    await waitFor(() => expect(providersRead.calls).toHaveLength(1));
    expect(providersRead.calls[0].ops).toContainEqual(['eq', 'review_status', 'approved']);
    expect(result.current(PENDING_ID, 'ummah')).toBe(`/community-services/${PENDING_ID}`);
  });
});

describe('when more results load (infinite scroll), cards already on screen keep their address link', () => {
  it('keeps known addresses while the next read runs, and reads only the new IDs', async () => {
    providersRead.result = { data: [approvedRows()[0]], error: null };
    const { result, rerender } = renderHook(({ ids }) => useListingPaths(ids), {
      wrapper: Wrapper,
      initialProps: { ids: [ID] },
    });
    await waitFor(() => expect(result.current(ID)).toBe('/p/antep-sofrasi-stuttgart'));

    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const rows = approvedRows();
    providersRead.result = {
      then: (resolve: (v: unknown) => unknown) =>
        gate.then(() => resolve({ data: rows, error: null })),
    } as never;
    rerender({ ids: [ID, CS_ID] });
    expect(result.current(ID)).toBe('/p/antep-sofrasi-stuttgart');
    await waitFor(() => expect(providersRead.calls).toHaveLength(2));
    expect(providersRead.calls[1].ops).toContainEqual(['in', 'provider_id', [CS_ID]]);
    release();
    await waitFor(() => expect(result.current(CS_ID)).toBe('/community-services/tafel-stuttgart'));
    expect(result.current(ID)).toBe('/p/antep-sofrasi-stuttgart');
  });
});

describe('addresses found once stay known past the default 5-minute cache cleanup', () => {
  it('after 6 minutes the address link is still there, with no second read', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      providersRead.result = { data: [approvedRows()[0]], error: null };
      const { result, rerender } = renderHook(({ ids }) => useListingPaths(ids), {
        wrapper: Wrapper,
        initialProps: { ids: [ID] },
      });
      await waitFor(() => expect(result.current(ID)).toBe('/p/antep-sofrasi-stuttgart'));
      rerender({ ids: [ID] });
      await vi.advanceTimersByTimeAsync(6 * 60 * 1000);
      rerender({ ids: [ID] });
      expect(result.current(ID)).toBe('/p/antep-sofrasi-stuttgart');
      expect(providersRead.calls).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('long lists (saved, profile) read addresses in chunks so the request URL stays short', () => {
  it('reads 250 IDs in requests of at most 100 and returns an entry for every ID', async () => {
    providersRead.result = { data: [], error: null };
    const ids = Array.from(
      { length: 250 },
      (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    );
    const paths = await fetchListingPaths(ids);
    const inArgs = providersRead.calls.map(
      (c) => (c.ops.find((op) => op[0] === 'in') as [string, string, string[]])[2],
    );
    expect(inArgs.map((a) => a.length)).toEqual([100, 100, 50]);
    expect(inArgs.flat().sort()).toEqual([...ids].sort());
    expect(paths.size).toBe(250);
  });
});

describe('when a community service is linked, the link uses /community-services/<address>; restaurants use /p/<address>', () => {
  it('builds the address path per listing type', () => {
    expect(
      listingHref({
        provider_id: CS_ID,
        listing_type: 'ummah',
        listing_address: 'tafel-stuttgart',
        review_status: 'approved',
      }),
    ).toBe('/community-services/tafel-stuttgart');
    expect(
      listingHref({
        provider_id: ID,
        listing_type: 'food',
        listing_address: 'antep-sofrasi-stuttgart',
        review_status: 'approved',
      }),
    ).toBe('/p/antep-sofrasi-stuttgart');
  });

  it('the batched read returns the type with the address, so the prefix is right even if the caller guessed wrong', async () => {
    const { result } = renderHook(() => useListingPaths([ID, CS_ID]), { wrapper: Wrapper });
    await waitFor(() =>
      expect(result.current(CS_ID, 'food')).toBe('/community-services/tafel-stuttgart'),
    );
    expect(result.current(ID)).toBe('/p/antep-sofrasi-stuttgart');
    expect(providersRead.calls).toHaveLength(1);
    expect(providersRead.calls[0].table).toBe('providers');
  });
});

describe('when I click an approved listing anywhere in the app, the browser goes straight to the new address', () => {
  it('search grid card', async () => {
    render(
      <DiscoveryResultsGrid
        headerOffset={0}
        isLoading={false}
        items={[
          {
            id: ID,
            provider_id: ID,
            provider_name: 'Antep Sofrasi',
            provider_images: null,
            category_id: null,
            address_city: 'Stuttgart',
            listing_type: 'food',
          },
        ]}
        openNow={false}
      />,
      { wrapper: Wrapper },
    );
    const card = screen.getByRole('button', { name: /Antep Sofrasi/ });
    await waitFor(() => {
      fireEvent.click(card);
      expect(mockPush).toHaveBeenLastCalledWith('/p/antep-sofrasi-stuttgart');
    });
  });

  it('near me list card', async () => {
    render(
      <HomeNearMeList
        error={null}
        headerOffset={0}
        isLoading={false}
        results={[{ provider_id: ID, provider_name: 'Antep Sofrasi', distance_km: 1 } as never]}
        onRetry={() => {}}
      />,
      { wrapper: Wrapper },
    );
    const card = screen.getByRole('button', { name: /Antep Sofrasi/ });
    await waitFor(() => {
      fireEvent.click(card);
      expect(mockPush).toHaveBeenLastCalledWith('/p/antep-sofrasi-stuttgart');
    });
  });

  it('chat result link', async () => {
    render(
      <ChatMessage
        content=""
        results={[
          {
            provider_id: CS_ID,
            provider_name: 'Tafel',
            listing_type: 'ummah',
            address_city: 'Stuttgart',
          } as never,
        ]}
        role="assistant"
      />,
      { wrapper: Wrapper },
    );
    await waitFor(() =>
      expect(screen.getByRole('link', { name: /Tafel/ })).toHaveAttribute(
        'href',
        '/community-services/tafel-stuttgart',
      ),
    );
  });
});

describe('when I use a share button on an approved listing, the shared link is the full new address', () => {
  it('profile listing share copies the absolute address URL', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    window.matchMedia = vi
      .fn()
      .mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    render(<ProfileProviderDetailButtons providerId={ID} />, { wrapper: Wrapper });
    await waitFor(() => expect(providersRead.calls.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));
    fireEvent.click(screen.getByRole('button', { name: 'Weitere Aktionen' }));
    fireEvent.click(screen.getByRole('button', { name: /Teilen/ }));
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/p/antep-sofrasi-stuttgart`),
    );
    // Let the menu's 300 ms close timer finish inside this test, not after the environment is gone.
    await waitFor(() => expect(screen.queryByRole('button', { name: /Teilen/ })).toBeNull());
  });
});

describe('links are built in one helper: no hand-built /p/${id} or /community-services/${id} remains', () => {
  const SRC = join(process.cwd(), 'src');
  const SEG = '(p|community-services|providers)';
  // A listing segment right after a non-route character (start, quote, `}`), then an interpolation or a concat.
  const AFTER_ROOT = new RegExp(`(^|[^\\w/-])\\/${SEG}\\/(\\$\\{|['"\`]\\s*\\+)`);
  // '/p' + '/' + id
  const SPLIT_CONCAT = new RegExp(`['"\`]\\/${SEG}['"\`]\\s*\\+`);
  // ['', 'p', id].join('/')
  const JOINED = new RegExp(`['"\`]${SEG}['"\`]\\s*,.*\\.join\\(\\s*['"\`]\\/['"\`]\\s*\\)`);
  const isHandBuilt = (line: string) =>
    AFTER_ROOT.test(line) || SPLIT_CONCAT.test(line) || JOINED.test(line);

  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory())
        return name === '__tests__' || name === '__mocks__' ? [] : files(path);
      return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });
  }

  it.each([
    'const shareUrl = `${window.location.origin}/p/${provider.provider_id}`;',
    'return `${base}/community-services/${id}`;',
    'router.push(`/providers/${id}`);',
    "href={'/p/' + id}",
    "const url = '/p' + '/' + id;",
    "const url = ['', 'p', id].join('/');",
    'router.push(`/p/${id}`)',
  ])('the guard flags %s', (line) => {
    expect(isHandBuilt(line)).toBe(true);
  });

  it.each([
    'router.push(`/profile/providers/${providerId}/edit`);',
    'fetch(`/api/admin/community-services/${id}`);',
    'router.push(`/dashboard/community-services/${id}/edit`);',
    'href={listingPath(listingType, current)}',
  ])('the guard leaves %s alone', (line) => {
    expect(isHandBuilt(line)).toBe(false);
  });

  it('no source file outside the helper builds a listing path by hand', () => {
    const offenders = files(SRC)
      .filter((f) => !f.endsWith(join('lib', 'listing-address.ts')))
      .flatMap((f) =>
        readFileSync(f, 'utf8')
          .split('\n')
          .map((line, i) =>
            isHandBuilt(line) ? `${relative(SRC, f)}:${i + 1}: ${line.trim()}` : null,
          )
          .filter(Boolean),
      );
    expect(offenders).toEqual([]);
  });
});
