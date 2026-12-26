import type { Metadata } from 'next';
import { Suspense, cache } from 'react';

import { getCommunityServiceById } from '@/services/communityServices.server';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { listingPath, resolveListingId } from '@/lib/listing-address';
import { ListingJsonLd } from '@/features/providers/components/ListingJsonLd';

import { CommunityServiceDetailPageClient } from './CommunityServiceDetailPageClient';
import { ImagePreloader } from '@/components/community-services/ImagePreloader';
import { isAllowedImageUrl } from '@/utils/imageUtils';

const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || 'https://ummahflow.com').replace(/\/+$/, '');

// #1277 — the segment is an address or an ID (the middleware already redirected stale ones).
const getCommunityService = cache(async (key: string) => {
  const id = await resolveListingId(createSupabaseServerClient(), key);
  return id ? getCommunityServiceById(id) : null;
});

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
      title: { absolute: 'Community service not found | Ummah Flow' },
      robots: { index: false, follow: false },
    };
  }

  const canonical = `${siteUrl}${listingPath('ummah', cs.listing_address)}`;
  const title = `${cs.community_service_name}${cs.address_city ? ` in ${cs.address_city}` : ''}`;
  const description =
    cs.community_service_description || `${cs.community_service_name} on Ummah Flow`;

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
