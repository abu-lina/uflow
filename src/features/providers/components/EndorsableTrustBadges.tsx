'use client';

import { useCallback, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';

import { Skeleton } from '@/components/ui/skeleton/Skeleton';
import {
  EndorseBadgeButton,
  type EndorsementResult,
} from '@/features/providers/components/EndorseBadgeButton';
import { TrustBadgesSection } from '@/features/providers/components/TrustBadgesSection';
import { useMyBadgeConfirmations } from '@/hooks/useMyBadgeConfirmations';
import { getEndorseEligibility } from '@/lib/badges/endorse-eligibility';
import { useAuth } from '@/providers/auth-provider';
import { useLanguage } from '@/providers/LanguageProvider';
import type { BadgeWithConfirmationStatus, ProviderBadgeWithType } from '@/types/badges';

const LoginModal = dynamic(
  () =>
    import('@/features/auth/components/LoginModal').then((mod) => ({ default: mod.LoginModal })),
  { ssr: false },
);

type Badge = BadgeWithConfirmationStatus | ProviderBadgeWithType;

interface EndorsableTrustBadgesProps {
  badges: Badge[];
  isLoading: boolean;
  provider: {
    provider_owner_id?: string | null;
    user_created_id?: string | null;
  };
}

/**
 * Trust badges with the endorse button: signed-in non-owners and signed-out visitors see it,
 * the listing owner never does. Counts and levels shown after a change come from the server response.
 */
export function EndorsableTrustBadges({ badges, isLoading, provider }: EndorsableTrustBadgesProps) {
  const { user, isLoading: isAuthLoading } = useAuth();
  const { language } = useLanguage();
  const [showLogin, setShowLogin] = useState(false);
  const [changes, setChanges] = useState<Record<string, EndorsementResult>>({});

  const userId = user?.id ?? null;
  const badgeIds = useMemo(() => badges.map((b) => b.id), [badges]);
  const mine = useMyBadgeConfirmations(userId, badgeIds);

  // The same two columns the badge_confirmations trigger treats as "the owner".
  const isOwner =
    userId !== null &&
    (provider.provider_owner_id === userId || provider.user_created_id === userId);
  const eligibility = useMemo(() => getEndorseEligibility(user), [user]);

  const shown = useMemo(
    () =>
      badges.map((b) =>
        changes[b.id]
          ? ({
              ...b,
              confirmation_count: changes[b.id].confirmation_count,
              trust_level: changes[b.id].trust_level,
            } as Badge)
          : b,
      ),
    [badges, changes],
  );

  const openLogin = useCallback(() => setShowLogin(true), []);

  const renderEndorsement = (badge: Badge) => {
    if (isAuthLoading) return null;
    if (userId && mine.isLoading) return <Skeleton className="h-11 w-40" />;
    const name = badge.badge_type?.labels?.[language === 'de' ? 'de' : 'en'] ?? '';
    return (
      <EndorseBadgeButton
        badgeId={badge.id}
        badgeName={name}
        eligibility={eligibility}
        isConfirmed={changes[badge.id]?.confirmed ?? mine.data.has(badge.id)}
        isOwner={isOwner}
        isSignedIn={userId !== null}
        onChange={(result) => setChanges((prev) => ({ ...prev, [badge.id]: result }))}
        onLoginRequired={openLogin}
      />
    );
  };

  return (
    <>
      <TrustBadgesSection
        badges={shown}
        isLoading={isLoading}
        renderEndorsement={renderEndorsement}
      />
      {showLogin && <LoginModal onClose={() => setShowLogin(false)} />}
    </>
  );
}
