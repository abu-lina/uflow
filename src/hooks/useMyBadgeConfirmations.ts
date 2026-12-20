import { useQuery } from '@tanstack/react-query';

import { supabase } from '@/lib/supabase/client';

const EMPTY = new Set<string>();

/** Ids of the given badges that the signed-in viewer has confirmed (own rows only; RLS allows the read). */
export function useMyBadgeConfirmations(userId: string | null, badgeIds: string[]) {
  const enabled = Boolean(userId) && badgeIds.length > 0;
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: ['my-badge-confirmations', userId, badgeIds],
    enabled,
    queryFn: async () => {
      const { data: rows, error } = await supabase
        .from('badge_confirmations')
        .select('provider_badge_id')
        .in('provider_badge_id', badgeIds)
        .eq('user_id', userId as string);
      if (error) throw error;
      return new Set((rows ?? []).map((r) => r.provider_badge_id as string));
    },
  });
  // A failed read is reported, not hidden: the modal must not guess "Confirm" when it could be "Remove".
  return {
    data: data ?? EMPTY,
    isLoading: enabled && isLoading,
    isError: enabled && isError,
    isFetching: enabled && isFetching,
    refetch: () => void refetch(),
  };
}
