'use client';

import { use, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';

import {
  ProviderEditForm,
  type ProviderEditFormData,
} from '@/features/providers/pages/ProviderEditForm';
import { PageHeader } from '@/components/layout/PageHeader';
import { HeaderSpacer } from '@/components/layout/HeaderSpacer';
import { Button } from '@/components/ui/Button';
import { DeleteProviderModal } from '@/features/admin/components/DeleteProviderModal';
import { ListingAddressField } from '@/features/admin/components/ListingAddressField';
import { useLanguage } from '@/providers/LanguageProvider';
import { normalizeWebsiteUrl } from '@/utils/navigationUtils';
import type { Provider } from '@/services/providers';
import { listingHref } from '@/lib/listing-address';
import {
  CertificateOnFileMark,
  StoreGateList,
  StoreNotCheckedBanner,
} from '@/features/admin/components/StoreHalalReview';
import { storeHalalUnmet, type UnmetAnswers } from '@/features/admin/utils/storeHalal';

interface AdminProviderEditPageProps {
  params: Promise<{ id: string }>;
}

export default function AdminProviderEditPage({ params }: AdminProviderEditPageProps) {
  const { id: providerId } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { t } = useLanguage();
  const [provider, setProvider] = useState<Provider | null>(null);
  const listingLink = listingHref({ ...provider, provider_id: providerId });
  const [hasPendingHalal, setHasPendingHalal] = useState(false);
  const [canEditListingAddress, setCanEditListingAddress] = useState(false);
  // #1319: store questions that apply (from the database), and the server's gate verdict.
  const [storeQuestions, setStoreQuestions] = useState<string[] | null>(null);
  const [storeGateError, setStoreGateError] = useState<UnmetAnswers | null>(null);
  const [storeHalalError, setStoreHalalError] = useState(false);
  // #1319: Retry re-runs the provider load (same pattern as the halal page).
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteModal, setDeleteModal] = useState<{ isOpen: boolean; isLoading: boolean }>({
    isOpen: false,
    isLoading: false,
  });
  const [actionBar, setActionBar] = useState<{
    busy: boolean;
    rejecting: boolean;
    feedback: string;
    error: string | null;
  }>({ busy: false, rejecting: false, feedback: '', error: null });

  const handleReview = useCallback(
    async (status: 'approved' | 'rejected') => {
      if (status === 'rejected' && !actionBar.feedback.trim()) return;
      setActionBar((prev) => ({ ...prev, busy: true, error: null }));
      setStoreGateError(null);
      try {
        const res = await fetch('/api/admin/review-provider', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            providerId,
            reviewStatus: status,
            ...(status === 'rejected' ? { reviewFeedback: actionBar.feedback.trim() } : {}),
          }),
        });
        if (res.status === 422) {
          const json = (await res.json().catch(() => ({}))) as Partial<UnmetAnswers>;
          const denied = json.denied ?? [];
          const unanswered = json.unanswered ?? [];
          // #1319: a store gets the named questions; an unreadable verdict falls through to the text.
          if (storeQuestions && denied.length + unanswered.length > 0) {
            setStoreGateError({ denied, unanswered });
            setActionBar((prev) => ({ ...prev, busy: false }));
            return;
          }
          setActionBar((prev) => ({ ...prev, busy: false, error: t('providerReview.halalGate') }));
          return;
        }
        if (!res.ok) throw new Error('review failed');
        router.push('/dashboard/providers/review');
      } catch {
        setActionBar((prev) => ({ ...prev, busy: false, error: t('providerReview.actionError') }));
      }
    },
    [providerId, actionBar.feedback, router, t, storeQuestions],
  );

  useEffect(() => {
    async function loadProvider() {
      try {
        // Fetch provider via admin API to bypass RLS for non-approved providers
        const response = await fetch(`/api/admin/providers/${providerId}`);
        if (!response.ok) {
          if (response.status === 404) {
            setError('Provider not found');
          } else if (response.status === 403) {
            setError('Access denied');
          } else {
            setError('Failed to load provider');
          }
          return;
        }
        const data = await response.json();
        setProvider(data.data || data);
        setHasPendingHalal(data.hasPendingHalalCandidates === true);
        setCanEditListingAddress(data.canEditListingAddress === true);
        setStoreQuestions(data.storeHalalQuestions ?? null);
        setStoreHalalError(data.storeHalalError === true);
      } catch {
        setError('Failed to load provider');
      } finally {
        setLoading(false);
      }
    }

    loadProvider();
  }, [providerId, loadAttempt]);

  const saveProviderEdits = useCallback(
    async (formData: ProviderEditFormData) => {
      // Plan 073 M1: Normalise providerImages to avoid contract drift
      // Empty/invalid → omit field (undefined = no DB change in service layer)
      // Valid {urls: string[]} → send as-is
      // Legacy array → wrap in {urls: [...]}
      const normaliseProviderImages = (rawImages: string): string | undefined => {
        // Case 1: Empty/absent → omit field entirely
        if (!rawImages || rawImages === '[]' || rawImages === 'null' || rawImages.trim() === '') {
          return undefined;
        }

        try {
          const parsed = JSON.parse(rawImages);

          // Case 2: Already valid {urls: string[]} with non-empty array
          if (
            parsed &&
            typeof parsed === 'object' &&
            !Array.isArray(parsed) &&
            Array.isArray(parsed.urls) &&
            parsed.urls.length > 0 &&
            parsed.urls.every((u: unknown) => typeof u === 'string')
          ) {
            return rawImages; // Send as-is
          }

          // Case 3: Legacy array format → wrap in {urls: [...]}
          if (
            Array.isArray(parsed) &&
            parsed.length > 0 &&
            parsed.every((u: unknown) => typeof u === 'string')
          ) {
            return JSON.stringify({ urls: parsed });
          }

          // Case 4: Invalid structure → omit
          return undefined;
        } catch {
          // Case 5: Malformed JSON → omit
          return undefined;
        }
      };

      const normalisedImages = normaliseProviderImages(formData.images);

      const requestBody: Record<string, unknown> = {
        providerId,
        providerName: formData.providerName,
        providerDescription: formData.providerDescription || null,
        categoryId: formData.categoryId || undefined,
        listingType: formData.listingType,
        addressStreet: formData.isOnlineBusiness ? null : formData.street || null,
        addressZip: formData.isOnlineBusiness ? null : formData.zipCode || null,
        addressCity: formData.isOnlineBusiness ? null : formData.city || null,
        addressCountry: formData.isOnlineBusiness ? null : formData.country || null,
        contactEmail: formData.email || null,
        contactPhone: formData.phone || null,
        socialWebsite: formData.website || null,
        socialInstagram: formData.instagram || null,
        communityServiceIds:
          formData.selectedCommunityServiceIds && formData.selectedCommunityServiceIds.length > 0
            ? formData.selectedCommunityServiceIds
            : undefined,
        // #254: always send — hydrated from the junction, and an admin
        // clearing every secondary must persist [] rather than be dropped.
        secondaryCategoryIds: formData.secondaryCategoryIds,

        // New fields
        menuItems:
          formData.menuItems && formData.menuItems.length > 0 ? formData.menuItems : undefined,
        deliveryLinks:
          formData.deliveryLinks && formData.deliveryLinks.length > 0
            ? formData.deliveryLinks
            : undefined,
        locations:
          formData.locations && formData.locations.length > 0 ? formData.locations : undefined,
        openingHours: formData.openingHours || null,
        verificationMethod: formData.verificationMethod,
        hasCertificate: formData.hasCertificate,
        certificateUrl: formData.certificateUrl
          ? normalizeWebsiteUrl(formData.certificateUrl)
          : null,
        muslimOwned: formData.muslimOwned,
        hasPrayerSpace: formData.hasPrayerSpace,
        familyFriendly: formData.familyFriendly,
        womenFriendly: formData.womenFriendly,
        childrenFriendly: formData.childrenFriendly,
        makesDonations: formData.makesDonations,
        hasParking: formData.hasParking,
        economicSolidarity: formData.economicSolidarity,
        // #1319: a store has no food answers; it sends only the store answers changed on the halal page.
        ...(formData.listingType === 'store'
          ? {}
          : {
              noAlcohol: formData.noAlcohol,
              noPork: formData.noPork,
              noGambling: formData.noGambling,
            }),
        // #1319: only the store answers changed on the halal page; absent keys keep the stored ones.
        storeAnswers: formData.storeAnswers,
      };

      // Only include providerImages if normalisation returned a value
      if (normalisedImages !== undefined) {
        requestBody.providerImages = normalisedImages;
      }

      const response = await fetch('/api/admin/edit-provider', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        if (response.status === 409) {
          toast.error('This provider was modified by another user. Please refresh.');
        } else {
          toast.error(errorData.details || errorData.error || t('editProvider.errorUpdating'));
        }
        throw new Error(errorData.error || 'Failed to save');
      }

      const responseData = (await response.json()) as {
        data?: {
          updated_at?: string;
          review_status?: string;
        };
      };

      return {
        updatedAt: responseData.data?.updated_at,
        reviewStatus: responseData.data?.review_status,
      };
    },
    [providerId, t],
  );

  const handleDeleteClick = useCallback(() => {
    setDeleteModal({ isOpen: true, isLoading: false });
  }, []);

  const handleDeleteConfirm = useCallback(async () => {
    setDeleteModal((prev) => ({ ...prev, isLoading: true }));
    try {
      const response = await fetch(`/api/admin/providers/${providerId}`, {
        method: 'DELETE',
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        toast.error(errorData.error || 'Failed to delete provider');
        setDeleteModal((prev) => ({ ...prev, isLoading: false }));
        return;
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['provider', providerId] }),
        queryClient.invalidateQueries({ queryKey: ['providers'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-pending-providers'] }),
      ]);

      toast.success('Provider deleted successfully');
      router.push('/food');
    } catch {
      toast.error('Failed to delete provider');
      setDeleteModal((prev) => ({ ...prev, isLoading: false }));
    }
  }, [providerId, queryClient, router]);

  const handleDeleteClose = useCallback(() => {
    if (!deleteModal.isLoading) {
      setDeleteModal({ isOpen: false, isLoading: false });
    }
  }, [deleteModal.isLoading]);

  if (loading) {
    return (
      <div className="h-screen-fix flex flex-col">
        <div className="md:hidden">
          <PageHeader title={t('editProvider.title')} variant="back-and-title" onBack="/food" />
          <HeaderSpacer />
        </div>
        <main className="flex flex-1 items-center justify-center md:pt-[var(--desktop-header-height)]">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </main>
      </div>
    );
  }

  if (error || !provider) {
    return (
      <div className="h-screen-fix flex flex-col">
        <div className="md:hidden">
          <PageHeader title={t('editProvider.title')} variant="back-and-title" onBack="/food" />
          <HeaderSpacer />
        </div>
        <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 md:pt-[var(--desktop-header-height)]">
          <p className="text-center text-gray-500">{error || 'Provider not found'}</p>
          <button
            className="rounded-lg bg-primary px-4 py-2 text-white"
            onClick={() => router.push('/food')}
          >
            {t('editProvider.back')}
          </button>
        </main>
      </div>
    );
  }

  const storeRow = (provider as unknown as { store_providers?: Record<string, unknown> | null })
    .store_providers;
  const storeUnmet = storeQuestions ? storeHalalUnmet(storeQuestions, storeRow) : null;
  const storeBlocked =
    storeGateError ??
    (storeUnmet && storeUnmet.denied.length + storeUnmet.unanswered.length > 0 ? storeUnmet : null);
  const isStore = provider.listing_type === 'store';
  const storeCertificateOnFile = !!storeRow?.has_certificate && !!storeRow.certificate_url;
  const storeNotChecked =
    storeQuestions !== null &&
    provider.review_status === 'approved' &&
    !storeRow?.store_rules_checked_at;

  return (
    <div className="h-screen-fix flex flex-col">
      <div className="md:hidden">
        <PageHeader title={t('editProvider.title')} variant="back-and-title" onBack={`/food`} />
        <HeaderSpacer />
      </div>

      {/* Persistent approve/reject action bar */}
      {/* From md the bar sits below the fixed desktop header, on the same signal PageHeader uses
          (--desktop-header-offset, #1357), so it follows the header when it hides (#1319). */}
      <div className="sticky top-0 z-30 border-b border-neutral-200 bg-white px-4 py-2 shadow-sm md:top-[var(--desktop-header-offset)]">
        {actionBar.error && <p className="mb-1 text-xs text-red-600">{actionBar.error}</p>}
        {actionBar.rejecting ? (
          <div className="flex flex-col gap-2">
            <textarea
              className="w-full rounded border border-gray-300 p-2 text-sm"
              placeholder={t('providerReview.rejectPlaceholder')}
              rows={2}
              value={actionBar.feedback}
              onChange={(e) => setActionBar((prev) => ({ ...prev, feedback: e.target.value }))}
            />
            <div className="flex gap-2">
              <Button
                disabled={actionBar.busy || !actionBar.feedback.trim()}
                size="sm"
                variant="danger"
                onClick={() => handleReview('rejected')}
              >
                {t('providerReview.submitReject')}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  setActionBar((prev) => ({ ...prev, rejecting: false, feedback: '', error: null }))
                }
              >
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2">
            <Button
              disabled={
                actionBar.busy ||
                // Food enrichment suggestions (alcohol/pork) are food logic; stores follow the store gate.
                (hasPendingHalal && !isStore) ||
                (isStore && (storeHalalError || !!storeBlocked))
              }
              size="sm"
              title={hasPendingHalal && !isStore ? t('providerReview.halalGateTooltip') : undefined}
              variant="primary"
              onClick={() => handleReview('approved')}
            >
              {t('providerReview.approve')}
            </Button>
            <Button
              disabled={actionBar.busy}
              size="sm"
              variant="danger"
              onClick={() => setActionBar((prev) => ({ ...prev, rejecting: true, error: null }))}
            >
              {t('providerReview.reject')}
            </Button>
          </div>
        )}
      </div>

      <main className="flex flex-1 flex-col overflow-y-auto px-6 pb-4 md:pt-[calc(var(--desktop-header-height)+16px)]">
        <div className="w-full sm:mx-auto sm:max-w-2xl">
          {/* #1319: store review state in the content, under the sticky approve bar (never pinned). */}
          {isStore &&
            (storeHalalError || storeBlocked || storeNotChecked || storeCertificateOnFile) && (
              <div className="mb-4 flex flex-col gap-3">
                {storeHalalError && (
                  <div
                    className="flex flex-col items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3"
                    role="alert"
                  >
                    <p className="text-sm text-red-800">{t('adminStoreHalal.loadError')}</p>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setStoreHalalError(false);
                        setLoadAttempt((n) => n + 1);
                      }}
                    >
                      {t('common.retry')}
                    </Button>
                  </div>
                )}
                {storeBlocked && (
                  <StoreGateList
                    denied={storeBlocked.denied}
                    unanswered={storeBlocked.unanswered}
                  />
                )}
                {storeNotChecked && (
                  <StoreNotCheckedBanner
                    email={provider.contact_email ?? null}
                    phone={provider.contact_phone ?? null}
                    website={provider.social_website ?? null}
                  />
                )}
                {storeCertificateOnFile && <CertificateOnFileMark providerId={providerId} />}
              </div>
            )}
          <ProviderEditForm
            afterFields={
              canEditListingAddress ? (
                <ListingAddressField
                  canEdit
                  listingAddress={provider.listing_address}
                  listingType={provider.listing_type}
                  providerId={providerId}
                  variant="card"
                  onSaved={(listing_address) =>
                    setProvider((prev) => (prev ? { ...prev, listing_address } : prev))
                  }
                />
              ) : undefined
            }
            cancelUrl={listingLink}
            enableLocalStorage={true}
            hasPendingHalalCandidates={hasPendingHalal}
            localStoragePrefix="admin_"
            provider={provider}
            subPageBaseUrl={`/dashboard/providers/${providerId}/edit`}
            onSubmitForm={async (formData) => {
              const saved = await saveProviderEdits(formData);
              // #1319: the route re-reads the committed status; migration 180 re-checks a store's
              // category or type change at commit and can set needs_revision. Say so.
              if (
                isStore &&
                saved.reviewStatus === 'needs_revision' &&
                provider.review_status !== 'needs_revision'
              ) {
                toast.warning(t('adminStoreHalal.needsRevisionAfterSave'));
              }
              await queryClient.invalidateQueries({ queryKey: ['provider', providerId] });
              router.replace(listingLink);
            }}
          />

          {/* Delete Provider Section */}
          <div className="mb-[calc(5rem+env(safe-area-inset-bottom))] mt-8 border-t border-neutral-200 pt-6">
            <button
              aria-label="Delete provider permanently"
              className="w-full rounded-lg bg-danger px-4 py-3 text-sm font-medium text-white transition-colors hover:bg-danger-dark"
              type="button"
              onClick={handleDeleteClick}
            >
              Delete Provider
            </button>
            <p className="mt-2 text-center text-xs text-content-muted">
              This action cannot be undone. All data associated with this provider will be
              permanently removed.
            </p>
          </div>
        </div>

        <DeleteProviderModal
          isLoading={deleteModal.isLoading}
          isOpen={deleteModal.isOpen}
          providerName={provider.provider_name}
          onClose={handleDeleteClose}
          onConfirm={handleDeleteConfirm}
        />
      </main>
    </div>
  );
}
