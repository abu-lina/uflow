import type { Metadata } from 'next';
import { Suspense, cache } from 'react';
import { notFound } from 'next/navigation';

import { getCommunityServiceById } from '@/services/communityServices.server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { listingPath, resolveListingId } from '@/lib/listing-address';
import { ListingJsonLd } from '@/features/providers/components/ListingJsonLd';
import { de } from '@/translations/de';

import { CommunityServiceDetailPageClient } from './CommunityServiceDetailPageClient';
import { ImagePreloader } from '@/components/community-services/ImagePreloader';
import { isAllowedImageUrl } from '@/utils/imageUtils';

const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://ummahflow.com').replace(/\/+$/, '');

// #1277 — the segment is an address or an ID (the middleware already redirected stale ones).
const getCommunityServiceId = cache(async (key: string) =>
  resolveListingId(createSupabaseServerClient(), key),
);
const getCommunityService = cache(async (key: string) => {
  const id = await getCommunityServiceId(key);
  return id ? getCommunityServiceById(id) : null;
});

// Metadata is rendered on the server, which cannot see the visitor's language (it lives in localStorage), so it
// uses the site's default locale, like the root metadata.
const copy = de.communityServicePage;
const fill = (text: string, vars: Record<string, string>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => vars[k] ?? '');

// Helper function to get first image URL for preloading
function getFirstImageUrl(communityService: {
  community_service_images?: string[] | null;
}): string | null {
  const firstImage = communityService.community_service_images?.[0];
  return isAllowedImageUrl(firstImage) ? firstImage : null;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ community_service_id: string }>;
}): Promise<Metadata> {
  const cs = await getCommunityService((await params).community_service_id);

  // Missing, hidden or not yet addressed: never indexed, no canonical.
  if (!cs || cs.review_status !== 'approved' || !cs.listing_address) {
    return {
      title: { absolute: copy.notFoundTitle },
      robots: { index: false, follow: false },
    };
  }

  const canonical = `${siteUrl}${listingPath('ummah', cs.listing_address)}`;
  const name = cs.community_service_name;
  const title = cs.address_city ? fill(copy.titleInCity, { name, city: cs.address_city }) : name;
  const description = cs.community_service_description || fill(copy.descriptionFallback, { name });

  return {
    title,
    alternates: { canonical },
    openGraph: { title, description, url: canonical, siteName: 'Ummah Flow', type: 'website' },
  };
}

export default async function CommunityServiceDetailPage({
  params,
}: {
  params: Promise<{ community_service_id: string }>;
}) {
  const { community_service_id } = await params;

  // An address that resolves to nothing is a plain not-found (the client cannot fetch by address).
  if (!(await getCommunityServiceId(community_service_id))) notFound();

  // Fetch the community service — pass nullable result to client (Plan 082: M1)
  // Do NOT call notFound() here; the client component handles null gracefully via
  // React Query, allowing re-fetch and proper loading/error states.
  const communityService = await getCommunityService(community_service_id);

  // Only preload the first image if we have data (ImagePreloader requires non-null)
  const firstImageUrl = communityService ? getFirstImageUrl(communityService) : null;

  return (
    <>
      {communityService?.review_status === 'approved' && communityService.listing_address && (
        <ListingJsonLd
          name={communityService.community_service_name}
          url={`${siteUrl}${listingPath('ummah', communityService.listing_address)}`}
        />
      )}
      {firstImageUrl && <ImagePreloader imageUrl={firstImageUrl} />}
      <Suspense
        fallback={<div className="h-screen-fix flex items-center justify-center">Loading...</div>}
      >
        <CommunityServiceDetailPageClient
          communityServiceId={communityService?.community_service_id ?? community_service_id}
          initialData={communityService}
        />
      </Suspense>
    </>
  );
}
