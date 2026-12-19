'use client';

import { useMemo, useState, type ComponentType, type ReactNode, type SVGProps } from 'react';
import { useRouter } from 'next/navigation';
import {
  CircleParking,
  HandHeart,
  HeartHandshake,
  MapPin,
  Moon,
  Store,
  Tag,
  UtensilsCrossed,
  Users,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';

import { EndorsableTrustBadges } from '@/features/providers/components/EndorsableTrustBadges';
import { ExpandSection } from '@/components/ui/ExpandSection';
import { ProofTierCard, computeSealTier } from '@/features/providers/components/ProofTierCard';
import { PrayerRug } from '@/components/icons/PrayerRug';
import { supabase } from '@/lib/supabase/client';
import { useLanguage } from '@/providers/LanguageProvider';
import { useIsAdmin } from '@/hooks/useIsAdmin';
import type { Provider } from '@/services/providers';
import type { OpeningHours } from '@/types/openingHours';
import type { BadgeWithConfirmationStatus, ProviderBadgeWithType } from '@/types/badges';
import type { Location } from '@/types/location';

interface ProviderDetailSectionsProps {
  provider: Provider;
  badges: (BadgeWithConfirmationStatus | ProviderBadgeWithType)[];
  isLoadingBadges: boolean;
  locations?: Location[];
  selectedLocationId?: string | null;
  onLocationSelect?: (locationId: string) => void;
}

const DAY_ORDER: Array<{ key: keyof OpeningHours; labelKey: string }> = [
  { key: 'monday', labelKey: 'providerDetail.days.monday' },
  { key: 'tuesday', labelKey: 'providerDetail.days.tuesday' },
  { key: 'wednesday', labelKey: 'providerDetail.days.wednesday' },
  { key: 'thursday', labelKey: 'providerDetail.days.thursday' },
  { key: 'friday', labelKey: 'providerDetail.days.friday' },
  { key: 'saturday', labelKey: 'providerDetail.days.saturday' },
  { key: 'sunday', labelKey: 'providerDetail.days.sunday' },
];

type AmenityItem = {
  enabled: boolean | undefined;
  labelKey: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
};

function buildAmenityLabels(
  provider: Provider,
  t: (key: string) => string,
): Array<{ label: string; Icon: AmenityItem['Icon'] }> {
  const entries: AmenityItem[] = [
    {
      enabled: provider.muslim_owned,
      labelKey: 'providerDetail.amenities.muslimOwned',
      Icon: Moon,
    },
    {
      enabled: provider.has_prayer_space,
      labelKey: 'providerDetail.amenities.prayerSpace',
      Icon: PrayerRug,
    },
    {
      enabled: provider.has_parking,
      labelKey: 'providerDetail.amenities.parking',
      Icon: CircleParking,
    },
    {
      enabled: provider.family_friendly,
      labelKey: 'providerDetail.amenities.familyFriendly',
      Icon: Users,
    },
    {
      enabled: provider.women_friendly,
      labelKey: 'providerDetail.amenities.womenFriendly',
      Icon: Users,
    },
    {
      enabled: provider.children_friendly,
      labelKey: 'providerDetail.amenities.childrenFriendly',
      Icon: Users,
    },
    {
      enabled: provider.makes_donations,
      labelKey: 'providerDetail.amenities.acceptsDonations',
      Icon: HandHeart,
    },
    {
      enabled: provider.economic_solidarity,
      labelKey: 'providerDetail.amenities.solidarityPricing',
      Icon: HeartHandshake,
    },
  ];

  return entries
    .filter((entry) => Boolean(entry.enabled))
    .map((entry) => ({
      label: t(entry.labelKey),
      Icon: entry.Icon,
    }));
}

function renderOpeningHours(
  openingHours: OpeningHours | null | undefined,
  t: (key: string) => string,
) {
  if (!openingHours || typeof openingHours !== 'object') {
    return <p className="text-sm text-[#7a7a7a]">{t('providerDetail.empty.noOpeningHours')}</p>;
  }

  return (
    <div className="space-y-3 pt-3">
      {DAY_ORDER.map(({ key, labelKey }) => {
        const value = openingHours[key];
        const display =
          value && typeof value === 'object' && 'open' in value && 'close' in value
            ? `${value.open} - ${value.close}`
            : t('providerDetail.openStatus.closed');

        return (
          <div key={key} className="flex items-center justify-between gap-4">
            <span className="text-base font-semibold text-content-heading">{t(labelKey)}</span>
            <span className="text-base font-normal text-content">{display}</span>
          </div>
        );
      })}
    </div>
  );
}

function DetailListItem({
  label,
  icon,
  onClick,
  isSelected,
}: {
  label: string;
  icon: ReactNode;
  onClick?: () => void;
  isSelected?: boolean;
}) {
  const Component = onClick ? 'button' : 'div';
  const className = `flex w-full items-center gap-3 rounded-xl p-2${onClick ? ' cursor-pointer' : ''}`;
  return (
    <Component
      className={className}
      type={Component === 'button' ? 'button' : undefined}
      onClick={onClick}
    >
      <span
        className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${isSelected ? 'bg-primary text-white' : 'bg-[#E3F2EF] text-primary'}`}
      >
        {icon}
      </span>
      <span className="text-base font-semibold text-content-heading">{label}</span>
    </Component>
  );
}

export function ProviderDetailSections({
  provider,
  badges,
  isLoadingBadges,
  locations,
  selectedLocationId,
  onLocationSelect,
}: ProviderDetailSectionsProps) {
  const { t } = useLanguage();
  const { isAdmin } = useIsAdmin();
  const [openSection, setOpenSection] = useState<string | null>('halal');
  const router = useRouter();
  const amenities = useMemo(() => buildAmenityLabels(provider, t), [provider, t]);
  const {
    data: nearbyProviders = [],
    isLoading: isLoadingNearbyProviders,
    isFetching: isFetchingNearbyProviders,
  } = useQuery({
    queryKey: [
      'provider-nearby-food',
      provider.provider_id,
      provider.location_latitude,
      provider.location_longitude,
      provider.address_city,
    ],
    queryFn: async () => {
      type NearbyResult = { provider_id: string; provider_name: string; distance_km?: number };

      if (provider.location_latitude != null && provider.location_longitude != null) {
        const { data, error } = await supabase.rpc('find_nearby_food_providers', {
          p_lat: provider.location_latitude,
          p_lon: provider.location_longitude,
          p_exclude_id: provider.provider_id,
          p_radius_km: 10,
          p_limit: 3,
        });

        if (!error && data && data.length > 0) {
          return data as NearbyResult[];
        }
        if (error) {
          console.error('[find_nearby_food_providers] RPC error:', error);
        }
      }

      if (!provider.address_city) return [];

      const { data, error } = await supabase
        .from('providers')
        .select('provider_id, provider_name')
        .eq('address_city', provider.address_city)
        .eq('listing_type', 'food')
        .eq('review_status', 'approved')
        .neq('provider_id', provider.provider_id)
        .limit(3);

      if (error) {
        console.error('[find_nearby_food_providers] Fallback error:', error);
        return [];
      }

      return data ?? [];
    },
    staleTime: 5 * 60 * 1000,
  });

  const sealTier = computeSealTier(
    provider.verification_method,
    provider.has_certificate,
    {
      noAlcohol: provider.no_alcohol,
      noPork: provider.no_pork,
      noGambling: provider.no_gambling,
    },
    provider.certificate_url,
  );

  // #415: distinguish "submitter said no" (false) from "not sure" (null) so
  // reviewers can triage differently. Undefined means the column was not
  // joined for this listing type.
  const halalAttestationRows = (
    [
      { value: provider.no_alcohol, labelKey: 'halal.attestation.noAlcohol.label' },
      { value: provider.no_pork, labelKey: 'halal.attestation.noPork.label' },
      { value: provider.no_gambling, labelKey: 'halal.attestation.noGambling.label' },
    ] as const
  ).filter((r) => r.value !== undefined);
  const deniedAttestations = halalAttestationRows.filter((r) => r.value === false);
  const unansweredAttestations = halalAttestationRows.filter((r) => r.value === null);

  // B2 (#415): verification_method is NOT NULL DEFAULT 'online' on every
  // extension row, so keying on it would flag every food/store provider.
  // Only surface the admin warning when something was actually declared, and
  // distinguish "said no" (false) from "not sure" (null) in the headline.
  const showNotHalal =
    !sealTier &&
    isAdmin &&
    provider.review_status === 'approved' &&
    (deniedAttestations.length > 0 || unansweredAttestations.length > 0);

  return (
    <div className="flex flex-col gap-4 self-stretch">
      {sealTier ? (
        <ExpandSection
          isOpen={openSection === 'halal'}
          title={t('providerDetail.proofTier.sectionTitle')}
          onToggle={(next) => setOpenSection(next ? 'halal' : null)}
        >
          <div className="space-y-3 pt-3">
            <ProofTierCard
              certificateUrl={provider.certificate_url}
              hasCertificate={provider.has_certificate}
              lastVerifiedAt={provider.last_verified_at}
              listingType={provider.listing_type}
              nextAuditDue={provider.next_audit_due}
              noAlcohol={provider.no_alcohol}
              noGambling={provider.no_gambling}
              noPork={provider.no_pork}
              providerId={provider.provider_id}
              reviewStatus={provider.review_status}
              verificationMethod={provider.verification_method}
            />
          </div>
        </ExpandSection>
      ) : showNotHalal ? (
        <ExpandSection
          isOpen={openSection === 'halal'}
          title={t('providerDetail.proofTier.sectionTitle')}
          onToggle={(next) => setOpenSection(next ? 'halal' : null)}
        >
          <div className="space-y-3 pt-3">
            <div className="flex items-center gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
              <span className="text-sm font-medium text-red-700">
                {deniedAttestations.length > 0
                  ? t('halal.admin.declaredNotHalal')
                  : t('halal.admin.attestationIncomplete')}
              </span>
              <span className="ml-auto rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-600">
                {t('halal.admin.adminOnly')}
              </span>
            </div>
            {(deniedAttestations.length > 0 || unansweredAttestations.length > 0) && (
              <div className="flex flex-col gap-1 rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
                {deniedAttestations.length > 0 && (
                  <span className="text-xs text-red-700">
                    {t('halal.admin.declaredNonCompliant')}:{' '}
                    {deniedAttestations.map((r) => t(r.labelKey)).join(', ')}
                  </span>
                )}
                {unansweredAttestations.length > 0 && (
                  <span className="text-xs text-red-700">
                    {t('halal.admin.unanswered')}:{' '}
                    {unansweredAttestations.map((r) => t(r.labelKey)).join(', ')}
                  </span>
                )}
              </div>
            )}
          </div>
        </ExpandSection>
      ) : null}

      <ExpandSection
        isOpen={openSection === 'values'}
        title={t('providerDetail.sections.valuesAmenities')}
        onToggle={(next) => setOpenSection(next ? 'values' : null)}
      >
        <div className="space-y-2 pt-3">
          {amenities.length === 0 ? (
            <p className="text-sm text-[#7a7a7a]">{t('providerDetail.empty.noValuesAmenities')}</p>
          ) : (
            amenities.map((item) => (
              <DetailListItem
                key={item.label}
                icon={<item.Icon aria-hidden={true} className="h-6 w-6" />}
                label={item.label}
              />
            ))
          )}
        </div>
      </ExpandSection>

      {/* Menu (food) — Offers (store) */}
      <ExpandSection
        isOpen={openSection === 'menu-offers'}
        title={t(
          provider.listing_type === 'store'
            ? 'providerDetail.sections.offers'
            : 'providerDetail.sections.menu',
        )}
        onToggle={(next) => setOpenSection(next ? 'menu-offers' : null)}
      >
        <div className="space-y-2 pt-3">
          {(() => {
            if (provider.listing_type === 'food' && provider.food_menu_items?.length) {
              return provider.food_menu_items.map((item, index) => (
                <DetailListItem
                  key={`menu-${index}`}
                  icon={<UtensilsCrossed aria-hidden="true" className="h-6 w-6" />}
                  label={item.name_de}
                />
              ));
            }
            if (provider.offers?.length) {
              return provider.offers.map((offer, index) => (
                <DetailListItem
                  key={`${offer.name_de}-${index}`}
                  icon={
                    provider.listing_type === 'store' ? (
                      <Tag aria-hidden="true" className="h-6 w-6" />
                    ) : (
                      <UtensilsCrossed aria-hidden="true" className="h-6 w-6" />
                    )
                  }
                  label={offer.name_de}
                />
              ));
            }
            return (
              <p className="text-sm text-[#7a7a7a]">
                {t(
                  provider.listing_type === 'store'
                    ? 'providerDetail.empty.noOffers'
                    : 'providerDetail.empty.noMenu',
                )}
              </p>
            );
          })()}
        </div>
      </ExpandSection>

      <ExpandSection
        isOpen={openSection === 'opening-hours'}
        title={t('providerDetail.sections.openingHours')}
        onToggle={(next) => setOpenSection(next ? 'opening-hours' : null)}
      >
        {renderOpeningHours(provider.opening_hours, t)}
      </ExpandSection>

      {(locations?.length ?? 0) > 1 && (
        <div id="standorte-section">
          <ExpandSection
            isOpen={openSection === 'standorte'}
            title={t('providerDetail.sections.furtherLocations')}
            onToggle={(next) => setOpenSection(next ? 'standorte' : null)}
          >
            <div className="space-y-2 pt-3">
              {(locations ?? []).map((loc) => (
                <DetailListItem
                  key={loc.location_id}
                  icon={<Store aria-hidden="true" className="h-6 w-6" />}
                  isSelected={
                    loc.location_id === selectedLocationId ||
                    (!selectedLocationId && loc.is_primary)
                  }
                  label={
                    loc.location_name || loc.address_city || t('providerDetail.locationFallback')
                  }
                  onClick={() => onLocationSelect?.(loc.location_id)}
                />
              ))}
            </div>
          </ExpandSection>
        </div>
      )}

      <EndorsableTrustBadges badges={badges} isLoading={isLoadingBadges} provider={provider} />

      <ExpandSection
        isOpen={openSection === 'nearby'}
        title={t('providerDetail.sections.nearby')}
        onToggle={(next) => setOpenSection(next ? 'nearby' : null)}
      >
        <div className="space-y-2 pt-3">
          {isLoadingNearbyProviders || isFetchingNearbyProviders ? (
            <p className="text-sm text-[#7a7a7a]">{t('providerDetail.loading.nearby')}</p>
          ) : nearbyProviders.length === 0 ? (
            <p className="text-sm text-[#7a7a7a]">{t('providerDetail.empty.noNearby')}</p>
          ) : (
            nearbyProviders.map((nearby) => (
              <DetailListItem
                key={nearby.provider_id}
                icon={<MapPin aria-hidden="true" className="h-6 w-6" />}
                label={nearby.provider_name}
                onClick={() => router.push(`/p/${nearby.provider_id}`)}
              />
            ))
          )}
        </div>
      </ExpandSection>
    </div>
  );
}
