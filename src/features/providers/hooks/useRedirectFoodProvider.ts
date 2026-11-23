'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { supabase } from '@/lib/supabase/client';

/** Food providers have no offers or needs (#1038): send them from the profile
 * offers/needs editors back to their edit page. */
export function useRedirectFoodProvider(providerId: string) {
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    void supabase
      .from('providers')
      .select('listing_type')
      .eq('provider_id', providerId)
      .single()
      .then(({ data }) => {
        if (!cancelled && data?.listing_type === 'food') {
          router.replace(`/profile/providers/${providerId}/edit`);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [providerId, router]);
}
