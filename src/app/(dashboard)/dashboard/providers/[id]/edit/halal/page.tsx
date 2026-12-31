'use client';

import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { Icon } from '@iconify/react';
import { toast } from 'sonner';

import { EditSubPageLayout } from '@/components/layout/EditSubPageLayout';
import {
  HalalAttestationFields,
  type HalalAttestationField,
} from '@/components/shared/HalalAttestationFields';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/skeleton/Skeleton';
import { HalalFindingsBanner } from '@/features/admin/components/HalalFindingsBanner';
import { ApproveModal } from '@/features/admin/components/ApproveModal';
import { RejectModal } from '@/features/admin/components/RejectModal';
import { useLanguage } from '@/providers/LanguageProvider';
import {
  mdiCheck,
  mdiClose,
  mdiFileDocumentOutline,
  materialSymbolsSaveOutline,
} from '@/lib/icons';
import { CERTIFICATE_TYPES, validateCertificateFile } from '@/lib/validations/certificate';
import { buildResultsUrl } from '@/features/search/discoveryQuery';
import { useBackOrParent } from '@/hooks/useBackOrFallback';
import {
  CertificateOnFileMark,
  StoreGateList,
  StoreNotCheckedBanner,
} from '@/features/admin/components/StoreHalalReview';
import {
  storeHalalUnmet,
  type StoreHalalAnswers,
  type StoreHalalQuestion,
} from '@/features/admin/utils/storeHalal';

const FIELD_TO_CAMEL = {
  no_alcohol: 'noAlcohol',
  no_pork: 'noPork',
  no_gambling: 'noGambling',
} as const;

const FIELD_TO_LABELKEY: Record<HalalAttestationField, string> = {
  no_alcohol: 'halal.attestation.noAlcohol.label',
  no_pork: 'halal.attestation.noPork.label',
  no_gambling: 'halal.attestation.noGambling.label',
};

// #1319: store questions use their own keys.
const labelKeyFor = (field: string) =>
  FIELD_TO_LABELKEY[field as HalalAttestationField] ?? `adminStoreHalal.q.${field}`;

// #548 review: the decided notice interpolates the status label — it must
// be the localized label key, never the raw enum (an English token inside
// ar/tr/ur/ps RTL sentences was the leak).
const STATUS_TO_LABELKEY: Record<string, string> = {
  rejected: 'adminHalalEdit.review.status.rejected',
  removed_by_owner: 'adminHalalEdit.review.status.removedByOwner',
};

interface HalalData {
  // Tri-state (#415): true=yes, false=submitter said no, null=not sure.
  // NULL must round-trip as NULL or "unknown" silently becomes "declared no".
  noAlcohol: boolean | null;
  noPork: boolean | null;
  noGambling: boolean | null;
  verificationMethod: 'online' | 'onsite' | null;
  hasCertificate: boolean;
  certificateUrl: string | null;
  certificateFile: File | null;
  /** #1319: store answers the admin changed on this page; untouched ones are never sent. */
  storeAnswers?: StoreHalalAnswers;
}

interface ProviderMeta {
  providerName: string;
  reviewStatus: string | null;
  updatedAt: string | null;
  listingType: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  socialWebsite: string | null;
}

/** #1319: a store's applicable questions (from the database) and its stored row. */
interface StoreHalal {
  questions: StoreHalalQuestion[];
  stored: HalalColumns | null;
}

/** GET /api/admin/providers/[id] payload fields this page consumes. */
interface ProviderMetaPayload {
  provider_name?: string | null;
  review_status?: string | null;
  updated_at?: string | null;
  listing_type?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  social_website?: string | null;
  food_providers?: HalalColumns | null;
  store_providers?: HalalColumns | null;
}

interface HalalColumns {
  [storeColumn: string]: unknown;
  store_rules_checked_at?: string | null;
  no_alcohol?: boolean | null;
  no_pork?: boolean | null;
  no_gambling?: boolean | null;
  verification_method?: 'online' | 'onsite' | null;
  has_certificate?: boolean | null;
  certificate_url?: string | null;
}

/** Carries the HTTP status out of the meta fetch so the failure UI can
    split "your session cannot do this" (401/403) from "try again" (#562). */
class MetaFetchError extends Error {
  constructor(public status: number) {
    super(`provider meta ${status}`);
  }
}

interface GateError {
  denied: string[];
  unanswered: string[];
}

/** #548: shared "denied vs unanswered" group list for the red verdict panels
    — a null ("not sure") is not a denial, so admins triage the two groups
    differently (#415). Same rendering for the live local verdict and for the
    server's 422 arrays. */
function AttestationFailureGroups({
  denied,
  unanswered,
  t,
}: {
  denied: string[];
  unanswered: string[];
  t: (key: string) => string;
}) {
  const groups = [
    { fields: denied, groupKey: 'halal.admin.declaredNonCompliant' },
    { fields: unanswered, groupKey: 'halal.admin.unanswered' },
  ] as const;
  return (
    <>
      {groups.map(
        ({ fields, groupKey }) =>
          fields.length > 0 && (
            <div key={groupKey} className="mt-1 flex flex-col gap-1">
              <span className="text-xs font-semibold text-red-700">{t(groupKey)}:</span>
              <ul className="flex flex-col gap-1">
                {fields.map((field) => (
                  <li key={field} className="flex items-center gap-1.5 text-xs text-red-700">
                    <Icon
                      className="h-3.5 w-3.5 flex-shrink-0 text-red-500"
                      icon="material-symbols:close-small"
                    />
                    {t(labelKeyFor(field))}
                  </li>
                ))}
              </ul>
            </div>
          ),
      )}
    </>
  );
}

function getDerivedTier(data: HalalData): { labelKey: string; color: string } | null {
  // Gold needs a real certificate — an existing stored file or one staged
  // for upload on save; a bare toggle does not earn gold (AC6.8).
  const hasRealCertificate =
    data.hasCertificate && (data.certificateUrl != null || data.certificateFile != null);
  if (hasRealCertificate)
    return {
      labelKey: 'adminHalalEdit.tier.gold',
      color: 'bg-yellow-100 text-yellow-800 border-yellow-300',
    };
  if (data.verificationMethod === 'onsite')
    return {
      labelKey: 'adminHalalEdit.tier.silver',
      color: 'bg-gray-100 text-gray-800 border-gray-400',
    };
  if (data.verificationMethod === 'online')
    return {
      labelKey: 'adminHalalEdit.tier.bronze',
      color: 'bg-amber-100 text-amber-800 border-amber-400',
    };
  return null;
}

export default function EditHalalPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const goBack = useBackOrParent();
  const queryClient = useQueryClient();
  const { t } = useLanguage();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const STORAGE_KEY = `admin_edit_halal_${id}`;

  const [data, setData] = useState<HalalData>({
    noAlcohol: null,
    noPork: null,
    noGambling: null,
    verificationMethod: null,
    hasCertificate: false,
    certificateUrl: null,
    certificateFile: null,
  });

  const [isUploading, setIsUploading] = useState(false);
  // #1031: View certificate opens the stored certificate, so it only links when the draft matches it.
  const [savedCertificateUrl, setSavedCertificateUrl] = useState<string | null>(null);
  // #548: provider row meta drives the review footer (status-gated actions)
  // and supplies expectedUpdatedAt for optimistic concurrency.
  const [providerMeta, setProviderMeta] = useState<ProviderMeta | null>(null);
  const [storeHalal, setStoreHalal] = useState<StoreHalal | null>(null);
  // A failed meta fetch used to leave a healthy-looking page whose footer
  // silently had no review actions (evidence rework item 2). #562 splits
  // the failure: 'auth' (401/403 — reload cannot help, re-authenticate)
  // versus 'generic' (network/5xx — reload may work).
  const [metaFailure, setMetaFailure] = useState<'auth' | 'generic' | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [approveModalOpen, setApproveModalOpen] = useState(false);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [gateError, setGateError] = useState<GateError | null>(null);
  // #1319: Retry re-runs the load; a store whose question lookup failed shows an inline error.
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [storeLookupFailed, setStoreLookupFailed] = useState(false);
  const [gateUnreadable, setGateUnreadable] = useState(false);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    attestation: true,
    verification: true,
    certificate: true,
  });

  const toggleSection = (section: string) => {
    setExpandedSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  useEffect(() => {
    // Always fetch: provider meta (review_status, updated_at) drives the
    // review footer even when a localStorage draft supplies the answers.
    let cancelled = false;
    (async () => {
      // The failure boundary is the fetch + parse only (#562 Code Review
      // 2): the catch used to wrap the whole handler, so a throw AFTER
      // setProviderMeta — storage denied in private browsing — flipped
      // metaFailure over healthy data and hid the review actions, the
      // exact failure the silent-loss fix was written to eliminate.
      let p: ProviderMetaPayload | null | undefined;
      let storeQuestions: StoreHalalQuestion[] | null = null;
      try {
        const res = await fetch(`/api/admin/providers/${id}`);
        if (!res.ok) throw new MetaFetchError(res.status);
        const json = (await res.json()) as {
          data?: ProviderMetaPayload | null;
          storeHalalQuestions?: StoreHalalQuestion[] | null;
        };
        p = json.data;
        storeQuestions = json.storeHalalQuestions ?? null;
        if (!cancelled) setStoreLookupFailed(p?.listing_type === 'store' && !storeQuestions);
        if (!p) throw new Error('provider meta empty');
      } catch (err) {
        // Logged, never surfaced verbatim: the client sees a generic
        // localized key — status codes and internals stay out of the
        // user-facing message (org guardrail on client-facing detail).
        const status = err instanceof MetaFetchError ? err.status : undefined;
        console.error('[halal-edit] provider meta fetch failed:', status ?? err);
        if (!cancelled) {
          setMetaFailure(status === 401 || status === 403 ? 'auth' : 'generic');
        }
        return;
      }
      if (cancelled) return;

      setSavedCertificateUrl((p.food_providers ?? p.store_providers)?.certificate_url ?? null);
      setProviderMeta({
        providerName: p.provider_name ?? '',
        reviewStatus: p.review_status ?? null,
        updatedAt: p.updated_at ?? null,
        listingType: p.listing_type ?? null,
        contactEmail: p.contact_email ?? null,
        contactPhone: p.contact_phone ?? null,
        socialWebsite: p.social_website ?? null,
      });
      if (p.listing_type === 'store' && storeQuestions) {
        setStoreHalal({ questions: storeQuestions, stored: p.store_providers ?? null });
      }

      // Draft hydration sits outside the meta failure path: a storage
      // throw degrades to server values, not to the failure UI.
      let draftApplied = false;
      try {
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored) as HalalData;
          setData({ ...parsed, certificateFile: null });
          draftApplied = true;
        }
      } catch {
        /* storage unavailable or corrupt JSON — fall through to server data */
      }

      if (!draftApplied) {
        const extData = p.food_providers ?? p.store_providers;
        if (extData) {
          setData({
            noAlcohol: extData.no_alcohol ?? null,
            noPork: extData.no_pork ?? null,
            noGambling: extData.no_gambling ?? null,
            verificationMethod: extData.verification_method ?? null,
            hasCertificate: extData.has_certificate ?? false,
            certificateUrl: extData.certificate_url ?? null,
            certificateFile: null,
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [STORAGE_KEY, id, loadAttempt]);

  const setAttestation = (field: HalalAttestationField, value: boolean | null) => {
    setData((prev) => ({ ...prev, [FIELD_TO_CAMEL[field]]: value }));
  };

  const retryLoad = () => {
    setMetaFailure(null);
    setStoreLookupFailed(false);
    setProviderMeta(null);
    setStoreHalal(null);
    setLoadAttempt((n) => n + 1);
  };

  const setStoreAnswer = (field: StoreHalalQuestion, value: boolean | null) => {
    setGateUnreadable(false);
    setGateError(null);
    setData((prev) => ({ ...prev, storeAnswers: { ...prev.storeAnswers, [field]: value } }));
  };

  const setVerificationMethod = (method: 'online' | 'onsite') => {
    setData((prev) => ({ ...prev, verificationMethod: method }));
  };

  const toggleCertificate = () => {
    setData((prev) => {
      const newVal = !prev.hasCertificate;
      return {
        ...prev,
        hasCertificate: newVal,
        certificateFile: newVal ? prev.certificateFile : null,
        certificateUrl: newVal ? prev.certificateUrl : null,
      };
    });
    if (!data.hasCertificate && fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleCertificateUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validation = validateCertificateFile(file);
    if (validation !== 'ok') {
      toast.error(
        t(
          validation === 'invalidType'
            ? 'createHalal.certificateInvalidType'
            : 'createHalal.certificateTooLarge',
        ),
      );
      e.target.value = '';
      return;
    }
    setData((prev) => ({ ...prev, certificateFile: file, hasCertificate: true }));
  };

  const removeCertificate = () => {
    setData((prev) => ({ ...prev, certificateFile: null, certificateUrl: null }));
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const derivedTier = getDerivedTier(data);
  // #1319: a store is judged on its applicable questions: stored answers, overlaid with edits.
  const storeCurrent = useMemo<Record<string, unknown> | null>(
    () => (storeHalal ? { ...storeHalal.stored, ...data.storeAnswers } : null),
    [storeHalal, data.storeAnswers],
  );
  const storeUnmet = storeHalal ? storeHalalUnmet(storeHalal.questions, storeCurrent) : null;
  const storeNotChecked =
    storeHalal !== null &&
    providerMeta?.reviewStatus === 'approved' &&
    !storeHalal.stored?.store_rules_checked_at;
  const storeCertificateOnFile =
    storeHalal?.stored?.has_certificate === true && !!storeHalal.stored.certificate_url;
  const allAttested = storeUnmet
    ? storeUnmet.denied.length + storeUnmet.unanswered.length === 0
    : data.noAlcohol && data.noPork && data.noGambling;

  // Upload a staged certificate file, returning the URL to persist, or undefined after a
  // refused upload (the error is shown; callers stop). Shared by Save (draft) and the review
  // actions (#548) so neither path drops a staged upload.
  const uploadCertificate = useCallback(async (): Promise<string | null | undefined> => {
    if (!data.certificateFile) return data.certificateUrl;
    setIsUploading(true);
    let routeError: string | undefined;
    try {
      // #1021: provider-certificates takes no browser writes; the server route uploads.
      const body = new FormData();
      body.set('providerId', id);
      body.set('file', data.certificateFile);
      const response = await fetch('/api/admin/upload-certificate', { method: 'POST', body });
      const result = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
      if (response.ok && result.url) return result.url;
      routeError = result.error;
      console.error('Certificate upload refused:', response.status, result.error);
    } catch (e) {
      console.error('Certificate upload failed:', e);
    } finally {
      setIsUploading(false);
    }
    const message = t('adminHalalEdit.certificateUploadFailed');
    if (routeError) toast.error(message, { description: routeError });
    else toast.error(message);
    return undefined;
  }, [data.certificateFile, data.certificateUrl, id, t]);

  const handleSave = useCallback(async () => {
    const certUrl = await uploadCertificate();
    if (certUrl === undefined) return;
    const saveData: HalalData = { ...data, certificateUrl: certUrl, certificateFile: null };
    // #1319: a store's draft never carries food answers (the edit page would write them).
    if (storeHalal) {
      delete (saveData as Partial<HalalData>).noAlcohol;
      delete (saveData as Partial<HalalData>).noPork;
      delete (saveData as Partial<HalalData>).noGambling;
    }
    // Mark as reviewed: set verification_method to 'online' so the edit form
    // can distinguish "never reviewed" (null) from "reviewed, not halal" (online + no attestation).
    if (!saveData.verificationMethod) {
      saveData.verificationMethod = 'online';
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(saveData));
    goBack();
  }, [data, STORAGE_KEY, goBack, uploadCertificate, storeHalal]);

  // #548: approve/reject straight from this page. Both actions submit the
  // page's full halal payload (three answers + verification method +
  // certificate flag and URL) so the admin's whole screen persists through
  // the single status write path — PATCH /api/admin/review-provider.
  const handleReview = useCallback(
    async (reviewStatus: 'approved' | 'rejected', feedback?: string) => {
      setReviewing(true);
      setGateError(null);
      setGateUnreadable(false);
      try {
        const certUrl = await uploadCertificate();
        if (certUrl === undefined) return;
        const res = await fetch('/api/admin/review-provider', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            providerId: id,
            reviewStatus,
            reviewFeedback: feedback ?? undefined,
            expectedUpdatedAt: providerMeta?.updatedAt ?? undefined,
            halal: {
              // #1319: a store sends only the answers changed here (the RPC gates on the stored
              // row plus these), never the food keys.
              ...(providerMeta?.listingType === 'store'
                ? { storeAnswers: data.storeAnswers ?? {} }
                : {
                    noAlcohol: data.noAlcohol,
                    noPork: data.noPork,
                    noGambling: data.noGambling,
                  }),
              // Same convention as Save: 'online' marks the row as reviewed
              // when the admin never picked a method.
              verificationMethod: data.verificationMethod ?? 'online',
              hasCertificate: data.hasCertificate,
              certificateUrl: certUrl,
            },
          }),
        });

        if (res.status === 422) {
          // Gate verdict: render the server's denied/unanswered arrays so
          // server and client agree on which answers block approval (D7).
          const json = (await res.json().catch(() => ({}))) as {
            denied?: string[];
            unanswered?: string[];
          };
          const denied = json.denied ?? [];
          const unanswered = json.unanswered ?? [];
          // #1319: an unreadable verdict still says approval was refused, never nothing.
          if (denied.length + unanswered.length === 0) {
            setGateError(null);
            setGateUnreadable(true);
            if (!storeHalal) toast.error(t('adminHalalEdit.review.gateBlocked'));
            return;
          }
          setGateError({ denied, unanswered });
          // A store sees the named list in the page; food keeps its toast.
          if (!storeHalal) toast.error(t('adminHalalEdit.review.gateBlocked'));
          return;
        }
        if (res.status === 409) {
          // Another reviewer changed the row — no silent retry (D7).
          toast.error(t('adminHalalEdit.review.conflict'));
          return;
        }
        if (!res.ok) {
          const json = (await res.json().catch(() => ({}))) as { error?: string };
          toast.error(json.error || t('adminHalalEdit.review.gateBlocked'));
          return;
        }

        // Load-bearing, not tidiness: ProviderEditForm rehydrates this key,
        // so a leftover draft would later flush through /api/admin/edit-
        // provider over the values just committed here.
        localStorage.removeItem(STORAGE_KEY);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['providers'] }),
          queryClient.invalidateQueries({ queryKey: ['provider', id] }),
          queryClient.invalidateQueries({ queryKey: ['admin-pending-providers'] }),
        ]);
        toast.success(
          t(
            reviewStatus === 'approved'
              ? 'adminHalalEdit.review.approved'
              : 'adminHalalEdit.review.rejected',
          ),
        );
        router.push(
          buildResultsUrl({
            section: providerMeta?.listingType === 'store' ? 'store' : 'food',
            status: 'pending',
          }),
        );
      } catch {
        toast.error(t('adminHalalEdit.review.gateBlocked'));
      } finally {
        setReviewing(false);
        setApproveModalOpen(false);
        setRejectModalOpen(false);
      }
    },
    [data, id, providerMeta, queryClient, router, t, uploadCertificate, STORAGE_KEY, storeHalal],
  );

  // Footer state machine (D6): pending/needs_revision -> both actions;
  // approved -> approve stays mounted but disabled (unmounting it let reject
  // slide into the slot a finger had just tapped); rejected/removed_by_owner
  // -> no status action, just the notice.
  //
  // The pair is uflow's own approve/reject treatment (ProviderCard): the
  // shared Button, variant primary/danger, 48px, mdi:check/mdi:close. Both
  // block on `reviewing` AND `isUploading` — a certificate upload must not
  // leave a destructive control live. Approve opens ApproveModal rather
  // than firing: it publishes publicly and irreversibly, so the guard sits
  // on the irreversible action, mirroring RejectModal on the reversible one.
  const reviewFooter = (() => {
    // Meta fetch failed: no review actions. The failure is said inline in the question section
    // (#1319), with Retry; 401/403 gets the re-auth copy and no Retry (reload can't renew a session).
    if (metaFailure) return undefined;
    if (!providerMeta) return undefined;
    const status = providerMeta.reviewStatus;
    if (status === 'rejected' || status === 'removed_by_owner') {
      return (
        <p className="py-1 text-center text-xs text-content-muted">
          {t('adminHalalEdit.review.decidedNotice', {
            status: t(STATUS_TO_LABELKEY[status] ?? status),
          })}
        </p>
      );
    }
    // #1319: a store follows the store gate; an approved store not yet checked under the new
    // rules can be approved again, which records the check.
    const approveDisabled = storeLookupFailed
      ? true
      : storeHalal
        ? (status === 'approved' && !storeNotChecked) ||
          isUploading ||
          !!gateError ||
          !!(storeUnmet && storeUnmet.denied.length + storeUnmet.unanswered.length > 0)
        : status === 'approved' || isUploading;
    return (
      <div className="flex gap-2">
        <Button
          aria-label={t('adminHalalEdit.review.approve')}
          className="h-12 flex-1 items-center justify-center gap-1.5"
          disabled={approveDisabled}
          icon={
            <div className="flex items-center">
              <Icon height={16} icon={mdiCheck} width={16} />
            </div>
          }
          loading={reviewing}
          variant="primary"
          onClick={() => setApproveModalOpen(true)}
        >
          {t('adminHalalEdit.review.approve')}
        </Button>
        <Button
          aria-label={t('adminHalalEdit.review.reject')}
          className="h-12 flex-1 items-center justify-center gap-1.5"
          disabled={reviewing || isUploading}
          icon={
            <div className="flex items-center">
              <Icon height={16} icon={mdiClose} width={16} />
            </div>
          }
          variant="danger"
          onClick={() => setRejectModalOpen(true)}
        >
          {t('adminHalalEdit.review.reject')}
        </Button>
      </div>
    );
  })();

  // #1319: the questions can only be shown once the listing type is known: skeleton while loading,
  // inline error with Retry after a failed load or a failed store-question lookup.
  const loadingMeta = !providerMeta && !metaFailure;
  const isStore = providerMeta?.listingType === 'store';
  const questionsFailed = metaFailure !== null || storeLookupFailed;
  const storeBlocked = gateError ?? storeUnmet;

  return (
    <EditSubPageLayout
      primaryButton={{
        // #548: Approve is the page's consequential action; saving a local
        // draft is demoted to the secondary variant so it cannot dominate.
        variant: 'secondary',
        label: isUploading ? t('adminHalalEdit.uploading') : t('common.save'),
        // #562: bundled glyph on the same bar as the bundled approve/reject
        // icons — a string name would still race api.iconify.design.
        icon: isUploading ? undefined : (
          <Icon aria-hidden="true" className="h-6 w-6" icon={materialSymbolsSaveOutline} />
        ),
        onClick: handleSave,
        disabled: isUploading || !providerMeta || storeLookupFailed,
        loading: isUploading,
      }}
      reviewFooter={reviewFooter}
      title={t('adminHalalEdit.title')}
    >
      <div className="flex flex-col gap-6">
        <HalalFindingsBanner providerId={id} />
        {storeNotChecked && providerMeta && (
          <StoreNotCheckedBanner
            email={providerMeta.contactEmail}
            phone={providerMeta.contactPhone}
            website={providerMeta.socialWebsite}
          />
        )}
        {storeCertificateOnFile && <CertificateOnFileMark providerId={id} />}
        {/* Section 1: Attestation Questions */}
        <div className="flex flex-col gap-4">
          <button
            className="flex w-full items-center justify-between pl-3 pr-2"
            type="button"
            onClick={() => toggleSection('attestation')}
          >
            <h2 className="text-lg font-medium text-[#232323]">{t('adminHalalEdit.title')}</h2>
            <Icon
              className={`h-6 w-6 text-[#232323] transition-transform ${expandedSections.attestation ? 'rotate-180' : ''}`}
              icon="material-symbols:expand-more"
            />
          </button>

          {expandedSections.attestation && (
            <div className="space-y-3">
              {/* Neutral framing: an admin edits on someone's behalf and may
                  legitimately not know, so the oath text does not belong here
                  (A3). */}
              <p className="px-3 text-sm leading-relaxed text-[#7A7A7A]">
                {t('halal.attestation.recommendDescription')}
              </p>

              {loadingMeta ? (
                <div aria-busy="true" className="flex flex-col gap-3">
                  {[0, 1, 2, 3].map((i) => (
                    <Skeleton key={i} className="h-24 w-full rounded-2xl" />
                  ))}
                </div>
              ) : questionsFailed ? (
                <div
                  className="flex flex-col items-start gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3"
                  role="alert"
                >
                  <p className="text-sm text-red-800">
                    {t(
                      storeLookupFailed
                        ? 'adminStoreHalal.loadError'
                        : metaFailure === 'auth'
                          ? 'adminHalalEdit.review.loadFailedAuth'
                          : 'adminHalalEdit.review.loadFailed',
                    )}
                  </p>
                  {metaFailure !== 'auth' && (
                    <Button size="sm" variant="secondary" onClick={retryLoad}>
                      {t('common.retry')}
                    </Button>
                  )}
                </div>
              ) : storeHalal && storeCurrent ? (
                // Blocking cards are marked as soon as the answers are known, not only after a 422.
                <HalalAttestationFields<StoreHalalQuestion>
                  markInvalid
                  fields={storeHalal.questions.map((q) => ({
                    key: q,
                    labelKey: labelKeyFor(q),
                  }))}
                  invalidFields={
                    storeBlocked
                      ? ([
                          ...storeBlocked.denied,
                          ...storeBlocked.unanswered,
                        ] as StoreHalalQuestion[])
                      : undefined
                  }
                  nullLabelKey="adminStoreHalal.answer.unanswered"
                  values={Object.fromEntries(
                    storeHalal.questions.map((q) => [q, (storeCurrent[q] as boolean) ?? null]),
                  )}
                  variant="neutral"
                  onChange={setStoreAnswer}
                />
              ) : (
                <HalalAttestationFields
                  invalidFields={
                    gateError
                      ? ([...gateError.denied, ...gateError.unanswered] as HalalAttestationField[])
                      : undefined
                  }
                  values={{
                    no_alcohol: data.noAlcohol,
                    no_pork: data.noPork,
                    no_gambling: data.noGambling,
                  }}
                  variant="neutral"
                  onChange={setAttestation}
                />
              )}

              {/* #1319: one blocking list for a store, right after its questions so a phone shows
                  why Approve is off. The region stays mounted so a server refusal is announced. */}
              {isStore && (
                <div aria-live="polite" role="status">
                  {storeHalal && storeBlocked && (
                    <StoreGateList
                      denied={storeBlocked.denied}
                      unanswered={storeBlocked.unanswered}
                    />
                  )}
                  {gateUnreadable && (
                    <p className="text-sm text-red-800">{t('adminHalalEdit.review.gateBlocked')}</p>
                  )}
                </div>
              )}

              {/* #548: the server gate's verdict, rendered under the answers
                  it judged. With 805 pending rows and 0 currently passing,
                  this is the message an admin meets most — not a toast. */}
              {gateError && !storeHalal && (
                <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
                  <div className="flex items-start gap-3">
                    <Icon
                      className="mt-0.5 h-5 w-5 flex-shrink-0 text-red-600"
                      icon="material-symbols:cancel-outline"
                    />
                    <div className="flex flex-col gap-2">
                      <p className="text-sm font-semibold text-red-800">
                        {t('adminHalalEdit.review.gateBlocked')}
                      </p>
                      <AttestationFailureGroups
                        denied={gateError.denied}
                        t={t}
                        unanswered={gateError.unanswered}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Food-only copy ("all three questions"); stores get their list below. */}
              {providerMeta && !isStore && !allAttested && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3">
                  <div className="flex items-start gap-3">
                    <Icon
                      className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-600"
                      icon="material-symbols:warning-outline"
                    />
                    <p className="text-xs leading-relaxed text-amber-700">
                      {t('adminHalalEdit.attestationWarning')}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Section 2: Verification Method */}
        <div className="flex flex-col gap-4">
          <button
            className="flex w-full items-center justify-between pl-3 pr-2"
            type="button"
            onClick={() => toggleSection('verification')}
          >
            <h2 className="text-lg font-medium text-[#232323]">
              {t('createHalal.verificationTitle')}
            </h2>
            <Icon
              className={`h-6 w-6 text-[#232323] transition-transform ${expandedSections.verification ? 'rotate-180' : ''}`}
              icon="material-symbols:expand-more"
            />
          </button>

          {expandedSections.verification && (
            <div className="space-y-3">
              <p className="px-3 text-sm text-[#7A7A7A]">{t('createHalal.verificationDesc')}</p>

              <div className="flex gap-3">
                {[
                  {
                    value: 'online' as const,
                    label: t('createHalal.methodOnline'),
                    description: t('createHalal.methodOnlineDesc'),
                  },
                  {
                    value: 'onsite' as const,
                    label: t('createHalal.methodOnsite'),
                    description: t('createHalal.methodOnsiteDesc'),
                  },
                ].map((option) => {
                  const isSelected = data.verificationMethod === option.value;
                  return (
                    <button
                      key={option.value}
                      className={`flex flex-1 flex-col items-center gap-2 rounded-2xl border-2 px-4 py-5 text-center transition-all ${
                        isSelected ? 'border-primary bg-primary/5' : 'border-[#E5E5E5] bg-white'
                      }`}
                      type="button"
                      onClick={() => setVerificationMethod(option.value)}
                    >
                      <div
                        className={`flex h-6 w-6 items-center justify-center rounded-full border-2 ${
                          isSelected ? 'border-primary' : 'border-[#999999]'
                        }`}
                      >
                        {isSelected && <div className="h-3.5 w-3.5 rounded-full bg-primary" />}
                      </div>
                      <span
                        className={`text-sm font-semibold ${isSelected ? 'text-primary' : 'text-[#272727]'}`}
                      >
                        {option.label}
                      </span>
                      <span className="text-center text-[10px] leading-tight text-[#7A7A7A]">
                        {option.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Section 3: Certificate */}
        <div className="flex flex-col gap-4">
          <button
            className="flex w-full items-center justify-between pl-3 pr-2"
            type="button"
            onClick={() => toggleSection('certificate')}
          >
            <h2 className="text-lg font-medium text-[#232323]">
              {t('createHalal.certificateTitle')}
            </h2>
            <Icon
              className={`h-6 w-6 text-[#232323] transition-transform ${expandedSections.certificate ? 'rotate-180' : ''}`}
              icon="material-symbols:expand-more"
            />
          </button>

          {expandedSections.certificate && (
            <div className="space-y-3">
              <div className="flex items-center justify-between px-3">
                <p className="text-xs text-[#7A7A7A]">{t('createHalal.certificateDesc')}</p>
                <button
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 ${
                    data.hasCertificate ? 'bg-primary' : 'bg-gray-200'
                  }`}
                  type="button"
                  onClick={toggleCertificate}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      data.hasCertificate ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {data.hasCertificate && (
                <div className="flex flex-col gap-3">
                  {data.certificateUrl && !data.certificateFile && (
                    <div className="flex w-full items-center justify-between rounded-2xl border border-[#E5E5E5] bg-white px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Icon className="h-6 w-6 text-primary" icon="material-symbols:verified" />
                        <div className="flex flex-col">
                          <span className="text-sm font-medium text-[#272727]">
                            {t('adminHalalEdit.existingCertificate')}
                          </span>
                          {data.certificateUrl === savedCertificateUrl ? (
                            <a
                              className="text-xs text-primary underline"
                              href={`/api/providers/${id}/certificate`}
                              rel="noopener noreferrer"
                              target="_blank"
                            >
                              {t('adminHalalEdit.viewCertificate')}
                            </a>
                          ) : (
                            <span className="text-xs text-[#7A7A7A]">
                              {t('adminHalalEdit.certificateNotSubmitted')}
                            </span>
                          )}
                        </div>
                      </div>
                      <button
                        className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-gray-100"
                        type="button"
                        onClick={() => setData((prev) => ({ ...prev, certificateUrl: null }))}
                      >
                        <Icon
                          className="h-5 w-5 text-[#999999]"
                          icon="material-symbols:close-rounded"
                        />
                      </button>
                    </div>
                  )}

                  {data.certificateFile ? (
                    <div className="flex w-full items-center justify-between rounded-2xl border border-[#E5E5E5] bg-white px-4 py-3">
                      <div className="flex items-center gap-3">
                        {/* #562: bundled data, not a string name — a
                            string makes @iconify/react fetch the glyph
                            from api.iconify.design at render. */}
                        <Icon className="h-6 w-6 text-primary" icon={mdiFileDocumentOutline} />
                        <div className="flex flex-col">
                          {/* dir=auto: a Latin filename in an RTL card stays
                              a single LTR run (dot-separated parts cannot
                              reorder) while the flex row keeps RTL layout. */}
                          <span className="text-sm font-medium text-[#272727]" dir="auto">
                            {data.certificateFile.name}
                          </span>
                          <span className="text-xs text-[#7A7A7A]" dir="auto">
                            {(data.certificateFile.size / 1024).toFixed(1)} KB
                          </span>
                        </div>
                      </div>
                      <button
                        className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-gray-100"
                        type="button"
                        onClick={removeCertificate}
                      >
                        <Icon
                          className="h-5 w-5 text-[#999999]"
                          icon="material-symbols:close-rounded"
                        />
                      </button>
                    </div>
                  ) : (
                    <div className="relative">
                      <input
                        ref={fileInputRef}
                        accept={CERTIFICATE_TYPES.join(',')}
                        className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                        type="file"
                        onChange={handleCertificateUpload}
                      />
                      <button
                        className="flex h-[54px] w-full items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-[#D4D4D4] bg-white transition-colors hover:bg-gray-50"
                        type="button"
                      >
                        <Icon className="h-6 w-6 text-[#999999]" icon="lucide:upload" />
                        <span className="text-sm font-medium text-[#999999]">
                          {t('createHalal.certificateUpload')}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* The food tier and verdict panels are food logic (#1319). */}
        {isStore
          ? null
          : providerMeta && (
              <>
                {/* Derived halal level + auto-review status */}
                <div className="rounded-2xl border border-blue-200 bg-blue-50 px-4 py-3">
                  <div className="flex items-start gap-3">
                    <Icon
                      className="mt-0.5 h-5 w-5 flex-shrink-0 text-blue-600"
                      icon="material-symbols:info-outline"
                    />
                    <div className="flex flex-col gap-1">
                      <p className="text-xs leading-relaxed text-blue-700">
                        {t('adminHalalEdit.derivedTierInfo')}
                      </p>
                      {derivedTier && (
                        <span
                          className={`mt-1 inline-flex self-start rounded-full border px-2.5 py-0.5 text-xs font-semibold ${derivedTier.color}`}
                        >
                          {t('adminHalalEdit.derivedTierLabel')}: {t(derivedTier.labelKey)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {allAttested ? (
                  <div className="rounded-2xl border border-green-200 bg-green-50 px-4 py-3">
                    <div className="flex items-start gap-3">
                      <Icon
                        className="mt-0.5 h-5 w-5 flex-shrink-0 text-green-600"
                        icon="material-symbols:check-circle-outline"
                      />
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-semibold text-green-800">
                          {t('adminHalalEdit.autoApprovedTitle')}
                        </p>
                        <p className="text-xs leading-relaxed text-green-700">
                          {t('adminHalalEdit.autoApprovedDesc')}
                        </p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3">
                    <div className="flex items-start gap-3">
                      <Icon
                        className="mt-0.5 h-5 w-5 flex-shrink-0 text-red-600"
                        icon="material-symbols:cancel-outline"
                      />
                      <div className="flex flex-col gap-2">
                        <p className="text-sm font-semibold text-red-800">
                          {t('adminHalalEdit.autoRejectedTitle')}
                        </p>
                        <p className="text-xs leading-relaxed text-red-700">
                          {t('adminHalalEdit.autoRejectedDesc')}
                        </p>
                        {/* B2 (#415): a "not sure" (null) is not a denial — list the two
                    groups separately so admins triage them differently. */}
                        <AttestationFailureGroups
                          denied={
                            storeUnmet?.denied ??
                            (['no_alcohol', 'no_pork', 'no_gambling'] as const).filter(
                              (f) => data[FIELD_TO_CAMEL[f]] === false,
                            )
                          }
                          t={t}
                          unanswered={
                            storeUnmet?.unanswered ??
                            (['no_alcohol', 'no_pork', 'no_gambling'] as const).filter(
                              (f) => data[FIELD_TO_CAMEL[f]] === null,
                            )
                          }
                        />
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
      </div>

      {/* Rejection requires a reason (Plan 059/062) */}
      <RejectModal
        isLoading={reviewing}
        isOpen={rejectModalOpen}
        providerName={providerMeta?.providerName ?? ''}
        onClose={() => setRejectModalOpen(false)}
        onConfirm={(feedback) => handleReview('rejected', feedback)}
      />

      {/* Approval publishes publicly and irreversibly — it gets the guard. */}
      <ApproveModal
        isLoading={reviewing}
        isOpen={approveModalOpen}
        providerName={providerMeta?.providerName ?? ''}
        onClose={() => setApproveModalOpen(false)}
        onConfirm={() => handleReview('approved')}
      />
    </EditSubPageLayout>
  );
}
