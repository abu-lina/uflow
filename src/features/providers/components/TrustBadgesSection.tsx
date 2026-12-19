'use client';

import React from 'react';
import { BadgeLabel, TRUST_LEVEL_KEY } from '@/components/ui/BadgeLabel';
import { Skeleton } from '@/components/ui/skeleton/Skeleton';
import { useLanguage } from '@/providers/LanguageProvider';
import type { BadgeWithConfirmationStatus, ProviderBadgeWithType } from '@/types/badges';
import { TrustLevel } from '@/types/badges';

interface TrustBadgesSectionProps {
  badges: (BadgeWithConfirmationStatus | ProviderBadgeWithType)[];
  isLoading: boolean;
  /** Optional: render endorsement controls per badge */
  renderEndorsement?: (
    badge: BadgeWithConfirmationStatus | ProviderBadgeWithType,
  ) => React.ReactNode;
}

/**
 * TrustBadgesSection
 *
 * Displays trust & verification badges on a provider detail page.
 * Shows badges grouped by trust level with aggregate confirmation counts.
 * Never exposes individual confirmer identities (privacy: F1 gate).
 *
 * Empty state: section is not rendered when no badges exist.
 * Loading state: skeleton placeholder is shown.
 */
export function TrustBadgesSection({
  badges,
  isLoading,
  renderEndorsement,
}: TrustBadgesSectionProps) {
  const { language, t } = useLanguage();

  // Loading state
  if (isLoading) {
    return (
      <div className="rounded-2xl bg-white p-4 shadow-sm lg:p-6" data-testid="trust-badges-loading">
        <Skeleton className="mb-4 h-6 w-48" />
        <div className="space-y-3">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      </div>
    );
  }

  // Empty state: don't render section
  if (!badges || badges.length === 0) {
    return null;
  }

  // Sort badges: UMMAH_FLOW_VERIFIED first, then COMMUNITY_CONFIRMED, then SELF_DECLARED
  const trustOrder: Record<string, number> = {
    [TrustLevel.UMMAH_FLOW_VERIFIED]: 0,
    [TrustLevel.COMMUNITY_CONFIRMED]: 1,
    [TrustLevel.SELF_DECLARED]: 2,
  };

  const sortedBadges = [...badges].sort(
    (a, b) => (trustOrder[a.trust_level] ?? 3) - (trustOrder[b.trust_level] ?? 3),
  );

  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm lg:p-6">
      <h3 className="font-inter-tight text-lg font-semibold text-content-heading lg:text-2xl">
        {t('badgeTrust.sectionTitle')}
      </h3>

      <div className="mt-3 space-y-3 lg:mt-4">
        {sortedBadges.map((badge) => (
          <div
            key={badge.id}
            data-badge-row
            className="flex flex-col items-start gap-2 md:flex-row md:items-center md:justify-between md:gap-3"
          >
            <div className="flex flex-col items-start gap-1 md:flex-row md:items-center md:gap-3">
              <BadgeLabel badge={badge} language={language === 'de' ? 'de' : 'en'} size="md" />
              <div className="flex flex-wrap items-center gap-x-2 text-sm text-content-muted">
                <span>
                  {t(TRUST_LEVEL_KEY[badge.trust_level] ?? TRUST_LEVEL_KEY.SELF_DECLARED)}
                </span>
                {/* Aggregate count only; never who confirmed (privacy F1 gate) */}
                {badge.confirmation_count > 0 && (
                  <span>
                    {t(
                      badge.confirmation_count === 1
                        ? 'badgeTrust.confirmationsOne'
                        : 'badgeTrust.confirmationsOther',
                      { count: badge.confirmation_count },
                    )}
                  </span>
                )}
              </div>
            </div>
            {renderEndorsement && renderEndorsement(badge)}
          </div>
        ))}
      </div>
    </div>
  );
}
