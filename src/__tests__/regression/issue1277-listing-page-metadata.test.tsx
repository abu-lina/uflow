// @vitest-environment node
/**
 * #1277 AC9 — a listing's page source (canonical, og:url, JSON-LD) uses the readable address,
 * whether the page was opened by address or by ID. The community-service page gets its own canonical
 * and robots rules.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

const UUID = '11111111-2222-3333-4444-555555555555';
const CS_UUID = '99999999-2222-3333-4444-555555555555';
const SITE = 'https://ummahflow.com';

const state = vi.hoisted(() => ({
  provider: null as Record<string, unknown> | null,
  communityService: null as Record<string, unknown> | null,
  resolved: [] as Record<string, unknown>[],
  rpcCalls: [] as unknown[],
  providerIdsFetched: [] as string[],
  csIdsFetched: [] as string[],
  notFound: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ notFound: state.notFound }));
vi.mock('react', async (orig) => ({
  ...(await orig<typeof import('react')>()),
  cache: <T,>(fn: T) => fn,
}));
vi.mock('@/lib/supabase/server', () => {
  const client = {
    rpc: (name: string, args: unknown) => {
      state.rpcCalls.push({ name, args });
      return Promise.resolve({ data: state.resolved, error: null });
    },
  };
  return {
    createSupabaseCallerClient: () => Promise.resolve(client),
    createSupabaseServerClient: () => client,
  };
});
vi.mock('@/services/providers', () => ({
  getProviderById: (id: string) => {
    state.providerIdsFetched.push(id);
    return Promise.resolve(state.provider);
  },
}));
vi.mock('@/services/communityServices', () => ({
  getCommunityServicesForProvider: () => Promise.resolve([]),
}));
vi.mock('@/services/communityServices.server', () => ({
  getCommunityServiceById: (id: string) => {
    state.csIdsFetched.push(id);
    return Promise.resolve(state.communityService);
  },
}));
vi.mock('@/features/admin/services/provider-screenings.server', () => ({
  canViewScreenings: () => Promise.resolve(false),
  getProviderScreenings: vi.fn(),
}));
vi.mock('@/app/(public)/p/[id]/ProviderDetailPageClient', () => ({
  ProviderDetailPageClient: (props: { providerId: string }) => (
    <i data-provider-id={props.providerId} />
  ),
}));
vi.mock(
  '@/app/(public)/community-services/[community_service_id]/CommunityServiceDetailPageClient',
  () => ({
    CommunityServiceDetailPageClient: (props: { communityServiceId: string }) => (
      <i data-cs-id={props.communityServiceId} />
    ),
  }),
);
vi.mock('@/components/community-services/ImagePreloader', () => ({ ImagePreloader: () => null }));

function canonicalOf(m: { alternates?: { canonical?: unknown } | null }): string {
  const c = m.alternates?.canonical;
  return typeof c === 'string' ? c : String((c as { url?: string })?.url ?? c);
}

function jsonLdOf(html: string): { url?: string; '@type'?: string } {
  const match = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/);
  expect(match, 'page renders a JSON-LD script').not.toBeNull();
  return JSON.parse(match?.[1] ?? '{}');
}

const approvedProvider = {
  provider_id: UUID,
  provider_name: 'Antep Sofrasi',
  address_city: 'Stuttgart',
  review_status: 'approved',
  listing_type: 'food',
  listing_address: 'antep-sofrasi-stuttgart',
  provider_images: null,
};

describe('#1277 AC9 — /p/[id] page source uses the readable address', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SITE_URL = SITE;
    state.provider = approvedProvider;
    state.resolved = [
      { provider_id: UUID, listing_address: 'antep-sofrasi-stuttgart', listing_type: 'food' },
    ];
    state.rpcCalls = [];
    state.providerIdsFetched = [];
  });

  it.each([['antep-sofrasi-stuttgart'], [UUID]])(
    'opened as /p/%s: canonical and og:url use /p/<address>',
    async (key) => {
      const { generateMetadata } = await import('@/app/(public)/p/[id]/page');
      const m = await generateMetadata({ params: Promise.resolve({ id: key }) });
      expect(canonicalOf(m)).toBe(`${SITE}/p/antep-sofrasi-stuttgart`);
      expect((m.openGraph as { url?: string }).url).toBe(`${SITE}/p/antep-sofrasi-stuttgart`);
    },
  );

  it('opened by address: the page loads the listing by its ID and hands the ID to the client', async () => {
    const { default: Page } = await import('@/app/(public)/p/[id]/page');
    const html = renderToStaticMarkup(
      (await Page({ params: Promise.resolve({ id: 'antep-sofrasi-stuttgart' }) })) as ReactElement,
    );
    expect(state.rpcCalls).toEqual([
      { name: 'resolve_listing_address', args: { p_key: 'antep-sofrasi-stuttgart' } },
    ]);
    expect(state.providerIdsFetched).toContain(UUID);
    expect(html).toContain(`data-provider-id="${UUID}"`);
  });

  it('a community service opened at /p/<id> gets a /community-services/ canonical', async () => {
    state.provider = {
      ...approvedProvider,
      listing_type: 'ummah',
      listing_address: 'tafel-stuttgart',
    };
    const { generateMetadata } = await import('@/app/(public)/p/[id]/page');
    const m = await generateMetadata({ params: Promise.resolve({ id: UUID }) });
    expect(canonicalOf(m)).toBe(`${SITE}/community-services/tafel-stuttgart`);
  });

  it('JSON-LD url is /p/<address>', async () => {
    const { default: Page } = await import('@/app/(public)/p/[id]/page');
    const html = renderToStaticMarkup(
      (await Page({ params: Promise.resolve({ id: 'antep-sofrasi-stuttgart' }) })) as ReactElement,
    );
    expect(jsonLdOf(html).url).toBe(`${SITE}/p/antep-sofrasi-stuttgart`);
  });

  it('an unknown address loads nothing and the metadata is noindex', async () => {
    state.resolved = [];
    const { generateMetadata } = await import('@/app/(public)/p/[id]/page');
    const m = await generateMetadata({ params: Promise.resolve({ id: 'no-such-place' }) });
    expect(state.providerIdsFetched).toHaveLength(0);
    expect(m.robots).toEqual(expect.objectContaining({ index: false, follow: false }));
  });
});

describe('#1277 AC9 — /community-services/[id] gets its own canonical and robots rules', () => {
  const approvedCs = {
    community_service_id: CS_UUID,
    community_service_name: 'Tafel',
    community_service_description: 'Lebensmittel',
    address_city: 'Stuttgart',
    review_status: 'approved',
    listing_address: 'tafel-stuttgart',
  };

  beforeEach(() => {
    process.env.NEXT_PUBLIC_SITE_URL = SITE;
    state.communityService = approvedCs;
    state.resolved = [
      { provider_id: CS_UUID, listing_address: 'tafel-stuttgart', listing_type: 'ummah' },
    ];
    state.csIdsFetched = [];
  });

  it.each([['tafel-stuttgart'], [CS_UUID]])(
    'opened as /community-services/%s: canonical and og:url use the address',
    async (key) => {
      const { generateMetadata } =
        await import('@/app/(public)/community-services/[community_service_id]/page');
      const m = await generateMetadata({ params: Promise.resolve({ community_service_id: key }) });
      expect(canonicalOf(m)).toBe(`${SITE}/community-services/tafel-stuttgart`);
      expect((m.openGraph as { url?: string }).url).toBe(
        `${SITE}/community-services/tafel-stuttgart`,
      );
      expect(m.robots).toBeUndefined();
    },
  );

  it('opened by address: the page loads it by ID and JSON-LD url is the address', async () => {
    const { default: Page } =
      await import('@/app/(public)/community-services/[community_service_id]/page');
    const html = renderToStaticMarkup(
      (await Page({
        params: Promise.resolve({ community_service_id: 'tafel-stuttgart' }),
      })) as ReactElement,
    );
    expect(state.csIdsFetched).toContain(CS_UUID);
    expect(html).toContain(`data-cs-id="${CS_UUID}"`);
    expect(jsonLdOf(html).url).toBe(`${SITE}/community-services/tafel-stuttgart`);
  });

  it('an address that does not resolve shows not-found, not a client error', async () => {
    state.resolved = [];
    state.notFound.mockClear();
    const { default: Page } =
      await import('@/app/(public)/community-services/[community_service_id]/page');
    await Page({ params: Promise.resolve({ community_service_id: 'no-such-service' }) }).catch(
      () => undefined,
    );
    expect(state.notFound).toHaveBeenCalled();
    expect(state.csIdsFetched).toHaveLength(0);
  });

  it.each([
    ['missing', null],
    ['pending', { ...approvedCs, review_status: 'pending', listing_address: null }],
  ])('a %s community service is noindex, nofollow and has no canonical', async (_label, cs) => {
    state.communityService = cs;
    const { generateMetadata } =
      await import('@/app/(public)/community-services/[community_service_id]/page');
    const m = await generateMetadata({
      params: Promise.resolve({ community_service_id: CS_UUID }),
    });
    expect(m.robots).toEqual(expect.objectContaining({ index: false, follow: false }));
    expect(m.alternates?.canonical).toBeUndefined();
  });
});
