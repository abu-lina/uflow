import type { Metadata } from 'next';
import { cache } from 'react';
import { Suspense } from 'react';
import { notFound } from 'next/navigation';
import { getProviderById } from '@/services/providers';
import { createSupabaseCallerClient } from '@/lib/supabase/server';
import { getCommunityServicesForProvider } from '@/services/communityServices';
import { ProviderDetailPageClient } from './ProviderDetailPageClient';
import { ProviderScreeningPanelSkeleton } from '@/features/admin/components/ProviderScreeningPanel';
import { ProviderScreeningSection } from '@/features/admin/components/ProviderScreeningSection';
import { canViewScreenings } from '@/features/admin/services/provider-screenings.server';
import { listingPath, resolveListingId } from '@/lib/listing-address';
import { ListingJsonLd } from '@/features/providers/components/ListingJsonLd';
import { getFirstImageUrl, isAllowedImageUrl, PLACEHOLDER_IMAGE } from '@/utils/imageUtils';

// Issue 533 — /p/<id> used to render a not-found page under HTTP 200 with
// `index, follow`: the route never called notFound() server-side (the only
// notFound() was inside the client component, which can set neither the
// status nor the robots meta). Resolve the provider once per request and
// share the result between generateMetadata and the page — React `cache`
// dedupes it, getProviderById fans out to several queries.
//
// Issue 547 — the fetch runs as the CALLER, not anon: the providers SELECT
// policy (provider_is_visible) grants creators/owners/admins their
// non-approved rows, and the middleware guard applies the same predicate to
// the same identity. Anon and unrelated users get a row-less result and
// notFound() — indistinguishable from a nonexistent id.
const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://ummahflow.com';

// #1277 — the segment is an address or an ID (the middleware already redirected stale ones).
const getProviderId = cache(async (key: string) =>
  resolveListingId(await createSupabaseCallerClient(), key),
);

const getProvider = cache(async (id: string) =>
  getProviderById(id, await createSupabaseCallerClient()),
);

/** Canonical, og:url and JSON-LD: the readable address, the ID only while there is none. */
function canonicalFor(
  provider: { listing_address?: string | null; listing_type?: string | null },
  id: string,
): string {
  return `${siteUrl.replace(/\/+$/, '')}${listingPath(provider.listing_type, provider.listing_address ?? id)}`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const id = await getProviderId((await params).id);
  const provider = id ? await getProvider(id) : null;

  // Unknown provider: the page 404s, so don't advertise an indexable route.
  // Without this the root metadata's `index, follow` ships on a not-found body.
  // Non-approved rows render only for the creator/owner/admin (#547) and
  // must stay out of the index for exactly the same reason.
  if (!id || !provider) {
    return {
      title: { absolute: 'Provider not found | Ummah Flow' },
      robots: { index: false, follow: false },
    };
  }

  if (provider.review_status !== 'approved') {
    return {
      title: { absolute: 'Listing under review | Ummah Flow' },
      robots: { index: false, follow: false },
    };
  }

  const canonical = canonicalFor(provider, id);
  const title = `${provider.provider_name}${provider.address_city ? ` in ${provider.address_city}` : ''}`;
  const description = provider.description || `${provider.provider_name} on Ummah Flow`;
  const imageUrl = getFirstImageUrl(provider.provider_images);
  const defaultIcon = `${siteUrl}/icons/icon-512x512.png`;
  const ogImage =
    imageUrl !== PLACEHOLDER_IMAGE && isAllowedImageUrl(imageUrl) ? imageUrl : defaultIcon;

  return {
    title,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
      siteName: 'Ummah Flow',
      type: 'website',
      images: [{ url: ogImage }],
    },
  };
}

/**
 * Server component that fetches initial data and passes it to client component
 *
 * Benefits:
 * - SSR for initial load (SEO, fast first paint)
 * - Client-side caching for subsequent navigations (instant)
 * - Prefetching support for hover/optimistic loading
 * - Parallel data fetching for better performance
 */
export default async function ProviderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const id = await getProviderId((await params).id);
  if (!id) notFound();

  // Fetch provider and community services in parallel for better performance
  // This eliminates the client-side waterfall and improves Time to Interactive
  const [provider, communityServices] = await Promise.all([
    getProvider(id),
    getCommunityServicesForProvider(id).catch(() => []), // Gracefully handle errors
  ]);

  if (!provider) {
    notFound();
  }

  // Pending listings only; the role check runs before the Suspense boundary so
  // non-admins (creators, owners) never see a skeleton for a panel they can't get.
  const showScreening = provider.review_status === 'pending' && (await canViewScreenings());

  const page = (
    <ProviderDetailPageClient
      key={id}
      initialCommunityServices={communityServices}
      initialData={provider}
      providerId={id}
      screeningSlot={
        showScreening ? (
          <Suspense fallback={<ProviderScreeningPanelSkeleton />}>
            <ProviderScreeningSection providerId={id} />
          </Suspense>
        ) : undefined
      }
    />
  );
  if (provider.review_status !== 'approved') return page;

  return (
    <>
      <ListingJsonLd name={provider.provider_name} url={canonicalFor(provider, id)} />
      {page}
    </>
  );
}
