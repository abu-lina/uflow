'use client';

import { use, useCallback, useEffect, useState, useId } from 'react';
import { StreetPublicNote } from '@/features/providers/components/StreetPublicNote';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';

import { PageHeader } from '@/components/layout/PageHeader';
import { ListingAddressField } from '@/features/admin/components/ListingAddressField';
import { useLanguage } from '@/providers/LanguageProvider';
import { listingHref } from '@/lib/listing-address';
import type { z } from 'zod';
import type { communityServiceEditUpdateSchema } from '@/lib/validations/adminSchemas';
import type { AdminCommunityServiceRow } from '@/services/admin/communityServiceEdit';

type EditRequest = z.input<typeof communityServiceEditUpdateSchema>;
const FORM_FIELDS = [
  'name',
  'description',
  'street',
  'zip',
  'city',
  'country',
  'email',
  'phone',
  'website',
  'instagram',
] as const;
type FormField = (typeof FORM_FIELDS)[number];
type FormValues = Record<FormField, string>;
const EMPTY_FORM = Object.fromEntries(FORM_FIELDS.map((field) => [field, ''])) as FormValues;

function formFromRow(cs: AdminCommunityServiceRow): FormValues {
  return {
    name: cs.provider_name ?? '',
    description: cs.provider_description ?? '',
    street: cs.address_street ?? '',
    zip: cs.address_zip ?? '',
    city: cs.address_city ?? '',
    country: cs.address_country ?? '',
    email: cs.contact_email ?? '',
    phone: cs.contact_phone ?? '',
    website: cs.social_website ?? '',
    instagram: cs.social_instagram ?? '',
  };
}

// `satisfies` makes a request field the schema doesn't know a type error (the #1285 drift).
function toEditFields(f: FormValues) {
  return {
    serviceName: f.name.trim(),
    serviceDescription: f.description.trim() || null,
    addressStreet: f.street.trim() || null,
    addressZip: f.zip.trim() || null,
    addressCity: f.city.trim() || null,
    addressCountry: f.country.trim() || null,
    contactEmail: f.email.trim() || null,
    contactPhone: f.phone.trim() || null,
    socialWebsite: f.website.trim() || null,
    socialInstagram: f.instagram.trim() || null,
  } satisfies Omit<EditRequest, 'communityServiceId'>;
}

// Only what the admin changed: re-sending stored values would re-clean them and re-validate legacy data.
function changedFields(form: FormValues, stored: FormValues) {
  const next = toEditFields(form);
  const before = toEditFields(stored);
  return Object.fromEntries(
    Object.entries(next).filter(([key, value]) => value !== before[key as keyof typeof before]),
  ) as Partial<typeof next>;
}

interface AdminCommunityServiceEditPageProps {
  params: Promise<{ id: string }>;
}

export default function AdminCommunityServiceEditPage({
  params,
}: AdminCommunityServiceEditPageProps) {
  const streetNoteId = useId();
  const { id: communityServiceId } = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const { t } = useLanguage();
  const [communityService, setCommunityService] = useState<AdminCommunityServiceRow | null>(null);
  const listingLink = listingHref({
    provider_id: communityServiceId,
    listing_type: 'ummah',
    listing_address: communityService?.listing_address,
    review_status: communityService?.review_status,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canEditListingAddress, setCanEditListingAddress] = useState(false);
  const [rejectFeedback, setRejectFeedback] = useState('');
  const [showRejectModal, setShowRejectModal] = useState(false);

  const [form, setForm] = useState<FormValues>(EMPTY_FORM);
  const setField = (field: FormField) => (value: string) =>
    setForm((prev) => ({ ...prev, [field]: value }));

  useEffect(() => {
    async function loadCommunityService() {
      try {
        const response = await fetch(`/api/admin/community-services/${communityServiceId}`);
        if (!response.ok) {
          if (response.status === 404) {
            setError('Community service not found');
          } else if (response.status === 403) {
            setError('Access denied');
          } else {
            setError('Failed to load community service');
          }
          return;
        }
        const data = await response.json();
        const cs = (data.data || data) as AdminCommunityServiceRow;
        setCommunityService(cs);
        setCanEditListingAddress(data.canEditListingAddress === true);
        setForm(formFromRow(cs));
      } catch {
        setError('Failed to load community service');
      } finally {
        setLoading(false);
      }
    }

    loadCommunityService();
  }, [communityServiceId]);

  const handleSave = useCallback(async () => {
    if (!communityService) return;
    if (!form.name.trim()) {
      toast.error('Name is required');
      return;
    }

    const changed = changedFields(form, formFromRow(communityService));
    if (Object.keys(changed).length === 0) {
      router.push(listingLink);
      return;
    }

    setSaving(true);
    try {
      const response = await fetch('/api/admin/edit-community-service', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ communityServiceId, ...changed } satisfies EditRequest),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        toast.error(errorData.error || 'Failed to save');
        return;
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['community-service', communityServiceId] }),
        queryClient.invalidateQueries({ queryKey: ['community-services'] }),
      ]);

      toast.success('Community service updated');
      router.push(listingLink);
    } catch {
      toast.error('Failed to save community service');
    } finally {
      setSaving(false);
    }
  }, [communityServiceId, communityService, form, queryClient, router, listingLink]);

  const handleBack = () => {
    router.push(listingLink);
  };

  const handleReview = useCallback(
    async (reviewStatus: 'approved' | 'rejected' | 'needs_revision', feedback?: string) => {
      setReviewing(true);
      try {
        const response = await fetch('/api/admin/review-community-service', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            communityServiceId,
            reviewStatus,
            reviewFeedback: feedback ?? null,
          }),
        });

        if (!response.ok) {
          const errorData = (await response.json().catch(() => ({}))) as { error?: string };
          toast.error(errorData.error || 'Review action failed');
          return;
        }

        const responseData = (await response.json()) as { data?: { review_status?: string } };
        setCommunityService((prev) =>
          prev
            ? {
                ...prev,
                review_status: responseData.data
                  ?.review_status as AdminCommunityServiceRow['review_status'],
              }
            : prev,
        );

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['community-service', communityServiceId] }),
          queryClient.invalidateQueries({ queryKey: ['community-services'] }),
        ]);

        toast.success(
          reviewStatus === 'approved'
            ? 'Community service approved'
            : reviewStatus === 'rejected'
              ? 'Community service rejected'
              : 'Revision requested',
        );
        setShowRejectModal(false);
        setRejectFeedback('');
      } catch {
        toast.error('Review action failed');
      } finally {
        setReviewing(false);
      }
    },
    [communityServiceId, queryClient],
  );

  if (loading) {
    return (
      <div className="h-screen-fix flex flex-col">
        <PageHeader title={t('editProvider.title')} variant="back-and-title" onBack={handleBack} />
        <main className="flex flex-1 items-center justify-center md:pt-[calc(var(--desktop-header-height)+theme(height.header-spacing-md))]">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </main>
      </div>
    );
  }

  if (error || !communityService) {
    return (
      <div className="h-screen-fix flex flex-col">
        <PageHeader title={t('editProvider.title')} variant="back-and-title" onBack={handleBack} />
        <main className="flex flex-1 flex-col items-center justify-center gap-4 px-6 md:pt-[calc(var(--desktop-header-height)+theme(height.header-spacing-md))]">
          <p className="text-center text-gray-500">{error || 'Community service not found'}</p>
          <button
            className="rounded-lg bg-primary px-4 py-2 text-white"
            type="button"
            onClick={handleBack}
          >
            Back
          </button>
        </main>
      </div>
    );
  }

  return (
    <div className="h-screen-fix flex flex-col">
      <PageHeader title={t('editProvider.title')} variant="back-and-title" onBack={handleBack} />
      <main className="flex flex-1 flex-col overflow-y-auto px-6 pb-24 pt-[calc(env(safe-area-inset-top)+24px+40px)] md:pt-[calc(var(--desktop-header-height)+theme(height.header-spacing-md))]">
        <div className="mx-auto w-full max-w-lg space-y-6">
          {/* Status badge */}
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-gray-500">Status:</span>
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                communityService.review_status === 'approved'
                  ? 'bg-green-100 text-green-800'
                  : communityService.review_status === 'rejected'
                    ? 'bg-red-100 text-red-800'
                    : 'bg-yellow-100 text-yellow-800'
              }`}
            >
              {communityService.review_status || 'pending'}
            </span>
          </div>

          {/* Name */}
          <div>
            <label className="mb-1 block text-sm font-medium text-gray-700" htmlFor="cs-name">
              Name *
            </label>
            <input
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              id="cs-name"
              type="text"
              value={form.name}
              onChange={(e) => setField('name')(e.target.value)}
            />
          </div>

          {/* Description */}
          <div>
            <label
              className="mb-1 block text-sm font-medium text-gray-700"
              htmlFor="cs-description"
            >
              {t('editProvider.description')}
            </label>
            <textarea
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              id="cs-description"
              rows={4}
              value={form.description}
              onChange={(e) => setField('description')(e.target.value)}
            />
          </div>

          {/* Address section */}
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-gray-700">
              {t('editProvider.location')}
            </legend>
            <div className="space-y-3">
              <div className="flex flex-col gap-1">
                <input
                  aria-describedby={streetNoteId}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  placeholder={t('editProvider.street')}
                  type="text"
                  value={form.street}
                  onChange={(e) => setField('street')(e.target.value)}
                />
                <StreetPublicNote id={streetNoteId} />
              </div>
              <div className="flex gap-2">
                <input
                  className="w-24 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  placeholder={t('editProvider.zipCode')}
                  type="text"
                  value={form.zip}
                  onChange={(e) => setField('zip')(e.target.value)}
                />
                <input
                  className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                  placeholder={t('editProvider.city')}
                  type="text"
                  value={form.city}
                  onChange={(e) => setField('city')(e.target.value)}
                />
              </div>
              <input
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                placeholder={t('editProvider.country')}
                type="text"
                value={form.country}
                onChange={(e) => setField('country')(e.target.value)}
              />
            </div>
          </fieldset>

          {/* Contact section */}
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-gray-700">
              {t('editProvider.contact')}
            </legend>
            <div className="space-y-3">
              <input
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                placeholder="Email"
                type="email"
                value={form.email}
                onChange={(e) => setField('email')(e.target.value)}
              />
              <input
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                placeholder={t('editProvider.phone')}
                type="tel"
                value={form.phone}
                onChange={(e) => setField('phone')(e.target.value)}
              />
            </div>
          </fieldset>

          {/* Social section */}
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-gray-700">Social</legend>
            <div className="space-y-3">
              <input
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                placeholder="Website (https://...)"
                type="url"
                value={form.website}
                onChange={(e) => setField('website')(e.target.value)}
              />
              <input
                className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
                placeholder="Instagram"
                type="text"
                value={form.instagram}
                onChange={(e) => setField('instagram')(e.target.value)}
              />
            </div>
          </fieldset>

          {/* Its own section, outside the form: the main Save does not save the address (admins only). */}
          {canEditListingAddress && (
            <section className="border-t border-gray-200 pt-6">
              <ListingAddressField
                canEdit
                listingAddress={communityService.listing_address}
                listingType="ummah"
                providerId={communityServiceId}
                onSaved={(listing_address) =>
                  setCommunityService((prev) => (prev ? { ...prev, listing_address } : prev))
                }
              />
            </section>
          )}
        </div>
      </main>

      {/* Reject feedback modal */}
      {showRejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl">
            <h2 className="mb-3 text-base font-semibold text-gray-900">
              {t('providerReview.reject')}
            </h2>
            <textarea
              autoFocus
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
              placeholder={t('providerReview.rejectPlaceholder')}
              rows={4}
              value={rejectFeedback}
              onChange={(e) => setRejectFeedback(e.target.value)}
            />
            <div className="mt-4 flex gap-2">
              <button
                className="flex-1 rounded-xl border border-gray-300 py-2 text-sm font-medium text-gray-700 disabled:opacity-50"
                disabled={reviewing}
                type="button"
                onClick={() => {
                  setShowRejectModal(false);
                  setRejectFeedback('');
                }}
              >
                {t('common.cancel')}
              </button>
              <button
                className="flex-1 rounded-xl bg-red-600 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                disabled={reviewing || !rejectFeedback.trim()}
                type="button"
                onClick={() => handleReview('rejected', rejectFeedback)}
              >
                {reviewing ? '…' : t('providerReview.reject')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Sticky save + review footer */}
      <div className="sticky bottom-0 space-y-2 border-t border-gray-200 bg-white px-6 py-3 pb-[calc(env(safe-area-inset-bottom)+12px)]">
        <button
          className="w-full rounded-xl bg-primary py-3 font-medium text-white transition-colors hover:bg-primary-dark active:bg-primary-darker disabled:opacity-50"
          disabled={saving || !form.name.trim()}
          type="button"
          onClick={handleSave}
        >
          {saving ? t('actions.saving') : t('actions.save')}
        </button>
        <div className="flex gap-2">
          <button
            className="flex-1 rounded-xl bg-green-600 px-2 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
            disabled={reviewing || communityService?.review_status === 'approved'}
            type="button"
            onClick={() => handleReview('approved')}
          >
            {reviewing ? '…' : t('providerReview.approve')}
          </button>
          <button
            className="flex-1 rounded-xl bg-yellow-500 px-2 py-2 text-sm font-medium text-white hover:bg-yellow-600 disabled:opacity-50"
            disabled={reviewing}
            type="button"
            onClick={() => handleReview('needs_revision')}
          >
            {t('providerReview.requestRevision')}
          </button>
          <button
            className="flex-1 rounded-xl bg-red-600 px-2 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
            disabled={reviewing}
            type="button"
            onClick={() => setShowRejectModal(true)}
          >
            {t('providerReview.reject')}
          </button>
        </div>
      </div>
    </div>
  );
}
