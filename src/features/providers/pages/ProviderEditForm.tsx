'use client';

import { useState, useEffect, useRef, useCallback, useId } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '@iconify/react';
import { toast } from 'sonner';

import { useAuth } from '@/providers/auth-provider';
import { useLanguage } from '@/providers/LanguageProvider';
import { StreetPublicNote } from '@/features/providers/components/StreetPublicNote';
import { supabase } from '@/lib/supabase/client';
import type { Category } from '@/types/supabase';
import type { Provider } from '@/services/providers';
// M-5a: createProviderCommunityServiceRelationship removed (community_services table dropped)
import { FooterAction } from '@/components/ui/FooterAction';
import { normalizeWebsiteUrl } from '@/utils/navigationUtils';
import { useBackOrFallback } from '@/hooks/useBackOrFallback';
import type { StoreHalalAnswers } from '@/features/admin/utils/storeHalal';
import { restoreLocationsDraft } from '@/features/providers/utils/locationsDraft';

interface ProviderEditFormProps {
  provider: Provider;
  onSave?: () => void;
  /** Custom submit handler — when provided, replaces the built-in Supabase write. */
  onSubmitForm?: (data: ProviderEditFormData) => Promise<void>;
  /** Base URL for sub-page navigation (category, images, social, menu, etc.).
   *  Defaults to `/profile/providers/${provider.provider_id}/edit`. */
  subPageBaseUrl?: string;
  /** Whether to read/write localStorage for sub-page state.
   *  Set to false in admin context to avoid stale owner state. Defaults to true. */
  enableLocalStorage?: boolean;
  /** Key prefix for localStorage draft state.
   *  Use 'admin_' in admin context to isolate from owner draft state. Defaults to ''. */
  localStoragePrefix?: string;
  /** URL to navigate to when Cancel is clicked (admin context). */
  cancelUrl?: string;
  /** When true, hides the "Soziale Initiativen" button in the Media section.
   *  Used by the community service edit adapter (D9) since CS are the initiatives themselves.
   *  Defaults to false — existing provider edit flows are unaffected. */
  hideSocialInitiatives?: boolean;
  /** ADR 0003: unreviewed halal candidates exist, so the derived tier isn't trustworthy yet. */
  hasPendingHalalCandidates?: boolean;
  /** Rendered as the last section of the fields column, so it follows the form's own spacing (#1277). */
  afterFields?: React.ReactNode;
  /** #1319: admin approve/reject row, rendered above Save in the same bottom bar (FooterAction topRow). */
  reviewFooter?: React.ReactNode;
}

/** Exported form data shape so external save handlers can type their inputs. */
export interface ProviderEditFormData {
  providerName: string;
  providerDescription: string;
  categoryId: string;
  listingType: 'food' | 'store' | 'ummah' | null;
  street: string;
  zipCode: string;
  city: string;
  country: string;
  isOnlineBusiness: boolean;
  website: string;
  instagram: string;
  email: string;
  phone: string;
  images: string;
  selectedCommunityServiceIds: string[];
  /** #254: Secondary Categories — junction rows minus the Primary. */
  secondaryCategoryIds: string[];
  menuItems: Array<{
    id?: string;
    name_de: string;
    name_en?: string;
    description_de?: string;
    price_cents: number;
    category?: string;
    sort_order: number;
    is_available: boolean;
  }>;
  deliveryLinks: Array<{
    platform: 'wolt' | 'lieferando' | 'ubereats';
    platform_url: string;
    platform_slug?: string;
    is_active: boolean;
  }>;
  locations: Array<{
    location_id: string;
    location_name: string | null;
    address_street: string | null;
    address_zip: string | null;
    address_city: string | null;
    address_country: string | null;
    contact_phone: string | null;
    is_primary: boolean;
  }>;
  openingHours: Record<string, { open: string; close: string } | null> | null;
  verificationMethod: string | null;
  hasCertificate: boolean;
  certificateUrl: string | null;
  // Tri-state (#415): NULL round-trips so "not sure" stays unknown.
  noAlcohol: boolean | null;
  noPork: boolean | null;
  noGambling: boolean | null;
  /** #1319: store answers changed on the halal page; absent until then, so a save sends none. */
  storeAnswers?: StoreHalalAnswers;
  muslimOwned: boolean;
  hasPrayerSpace: boolean;
  familyFriendly: boolean;
  womenFriendly: boolean;
  childrenFriendly: boolean;
  makesDonations: boolean;
  hasParking: boolean;
  economicSolidarity: boolean;
  // #548: reviewStatus removed — it was dead state (never rendered, never in
  // the PATCH body) and keeping it would invite a second status write path.
  // Review status is set only via PATCH /api/admin/review-provider.
}

/**
 * #254: map a 23514 from provider_categories_validate to the i18n key for
 * the specific rule that failed. Substrings come from the raise text in
 * migration 139 — each violation has a distinct message so the toast can
 * say what to fix instead of "check your selection".
 */
function secondaryCategoriesErrorKey(error: unknown): string {
  const message = (error as { message?: string })?.message ?? '';
  if (message.includes('maximum is 5')) return 'editProvider.secondaryCategoriesTooMany';
  if (message.includes("'all'-section")) return 'editProvider.secondaryCategoriesAllSection';
  if (message.includes('must be in section')) return 'editProvider.secondaryCategoriesWrongSection';
  return 'editProvider.secondaryCategoriesRejected';
}

export function ProviderEditForm({
  provider,
  onSave,
  onSubmitForm,
  subPageBaseUrl,
  enableLocalStorage = true,
  localStoragePrefix = '',
  cancelUrl,
  hideSocialInitiatives = false,
  hasPendingHalalCandidates = false,
  afterFields,
  reviewFooter,
}: ProviderEditFormProps) {
  const streetNoteId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const websiteInputRef = useRef<HTMLInputElement>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    basics: true,
    location: true,
    contact: true,
    media: true,
    providerDetails: true,
  });
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const router = useRouter();
  const goBack = useBackOrFallback('/');
  // #254: set inside the sync's setState updater when a primary change wipes
  // hydrated secondaries; toasted once at the end of the sync pass.
  const secondaryClearedRef = useRef(false);
  // t() changes identity per language switch; a ref keeps it out of the sync
  // callback's deps — a new dep would re-run the storage merge every render
  // and several merge branches always produce a new state object (loop).
  const tRef = useRef(t);
  tRef.current = t;

  // Compute edit sub-page base URL (admin vs owner context)
  const editBaseUrl = subPageBaseUrl ?? `/profile/providers/${provider.provider_id}/edit`;

  const toggleSection = (section: keyof typeof expandedSections) => {
    setExpandedSections((prev) => ({
      ...prev,
      [section]: !prev[section],
    }));
  };

  // Extract extension data from food_providers/store_providers joined relations
  const providerAny = provider as unknown as Record<string, unknown>;
  const foodExt = providerAny.food_providers as Record<string, unknown> | null | undefined;
  const storeExt = providerAny.store_providers as Record<string, unknown> | null | undefined;
  const ext = foodExt || storeExt;

  // Initialize form data from provider
  const [formData, setFormData] = useState<ProviderEditFormData>({
    providerName: provider.provider_name || '',
    providerDescription: (providerAny.provider_description as string) || provider.description || '',
    categoryId: provider.category_id || '',
    listingType: provider.listing_type ?? null,
    street: provider.address_street || '',
    zipCode: provider.address_zip || '',
    city: provider.address_city || '',
    country: provider.address_country || '',
    isOnlineBusiness: !provider.address_city && !provider.address_zip, // If no address, assume online
    website: provider.social_website || '',
    instagram: provider.social_instagram || '',
    email: provider.contact_email || '',
    phone: provider.contact_phone || '',
    images:
      typeof provider.provider_images === 'string'
        ? provider.provider_images || '[]'
        : JSON.stringify(provider.provider_images || {}),
    selectedCommunityServiceIds: [], // Will be populated from relationships
    // #254: hydrate Secondaries from the junction embed, minus the Primary.
    secondaryCategoryIds: (
      (providerAny.provider_categories as Array<{ category_id: string }> | undefined) ?? []
    )
      .map((row) => row.category_id)
      .filter((id): id is string => Boolean(id) && id !== provider.category_id),
    menuItems: [],
    deliveryLinks: [],
    locations: [],
    openingHours:
      (providerAny.opening_hours as Record<
        string,
        { open: string; close: string } | null
      > | null) ?? null,
    verificationMethod: (ext?.verification_method as string | null) ?? null,
    hasCertificate: (ext?.has_certificate as boolean) ?? false,
    certificateUrl: (ext?.certificate_url as string | null) ?? null,
    noAlcohol: (ext?.no_alcohol as boolean | null) ?? null,
    noPork: (ext?.no_pork as boolean | null) ?? null,
    noGambling: (ext?.no_gambling as boolean | null) ?? null,
    muslimOwned: (providerAny.muslim_owned as boolean) ?? false,
    hasPrayerSpace: (providerAny.has_prayer_space as boolean) ?? false,
    familyFriendly: (providerAny.family_friendly as boolean) ?? false,
    womenFriendly: (providerAny.women_friendly as boolean) ?? false,
    childrenFriendly: (providerAny.children_friendly as boolean) ?? false,
    makesDonations: (providerAny.makes_donations as boolean) ?? false,
    hasParking: (providerAny.has_parking as boolean) ?? false,
    economicSolidarity: (providerAny.economic_solidarity as boolean) ?? false,
  });

  // Sync form state from localStorage (runs on mount + when page regains focus after sub-page navigation)
  const syncFromLocalStorage = useCallback(() => {
    if (!enableLocalStorage) return;
    const pid = provider.provider_id;
    const pfx = localStoragePrefix;

    const storedCategory = localStorage.getItem(`${pfx}edit_category_${pid}`);
    const storedAdditional = localStorage.getItem(`${pfx}edit_additional_categories_${pid}`);
    // #254: a Secondary draft belongs to the Primary it was picked under —
    // the picker records it in this companion key. Without it, visiting the
    // sub-pages in reverse order (additional-categories first, then a new
    // primary) would smuggle a stale draft past the reset below. Drafts
    // written before the companion existed default to the persisted primary:
    // still valid while the primary is untouched, stale once it changes.
    const draftPrimary =
      localStorage.getItem(`${pfx}edit_additional_categories_for_${pid}`) ?? provider.category_id;
    const effectivePrimary = storedCategory ?? provider.category_id;
    const draftApplies = storedAdditional !== null && draftPrimary === effectivePrimary;

    if (storedCategory) {
      setFormData((prev) => {
        if (prev.categoryId === storedCategory) return prev;
        // #254: a new Primary wipes the Secondary set (the junction sync
        // trigger does the same on save). A draft picked under the NEW
        // primary survives; hydrated secondaries and drafts picked under
        // the old one get cleared, and the UI warns.
        if (draftApplies) return { ...prev, categoryId: storedCategory };
        if (prev.secondaryCategoryIds.length > 0 || storedAdditional !== null) {
          secondaryClearedRef.current = true;
        }
        return { ...prev, categoryId: storedCategory, secondaryCategoryIds: [] };
      });
    }

    if (storedAdditional && draftApplies) {
      try {
        const parsed = JSON.parse(storedAdditional);
        if (Array.isArray(parsed)) {
          setFormData((prev) =>
            JSON.stringify(prev.secondaryCategoryIds) !== storedAdditional
              ? { ...prev, secondaryCategoryIds: parsed }
              : prev,
          );
        }
      } catch {
        /* ignore */
      }
    } else if (storedAdditional) {
      // Stale draft picked under another primary — drop it so a later sync
      // pass cannot resurrect it.
      localStorage.removeItem(`${pfx}edit_additional_categories_${pid}`);
      localStorage.removeItem(`${pfx}edit_additional_categories_for_${pid}`);
    }

    const storedSocial = localStorage.getItem(`${pfx}edit_social_${pid}`);
    if (storedSocial) {
      const parsed = JSON.parse(storedSocial) as string[];
      setFormData((prev) =>
        JSON.stringify(prev.selectedCommunityServiceIds) !== storedSocial
          ? { ...prev, selectedCommunityServiceIds: parsed }
          : prev,
      );
    }

    const storedImages = localStorage.getItem(`${pfx}edit_images_${pid}`);
    if (storedImages) {
      setFormData((prev) =>
        prev.images !== storedImages ? { ...prev, images: storedImages } : prev,
      );
    }

    const storedMenu = localStorage.getItem(`${pfx}edit_menu_${pid}`);
    if (storedMenu) {
      try {
        const parsed = JSON.parse(storedMenu);
        if (Array.isArray(parsed)) setFormData((prev) => ({ ...prev, menuItems: parsed }));
      } catch {
        /* ignore */
      }
    }

    const storedDelivery = localStorage.getItem(`${pfx}edit_delivery_${pid}`);
    if (storedDelivery) {
      try {
        const parsed = JSON.parse(storedDelivery);
        if (Array.isArray(parsed)) setFormData((prev) => ({ ...prev, deliveryLinks: parsed }));
      } catch {
        /* ignore */
      }
    }

    const storedLocations = localStorage.getItem(`${pfx}edit_locations_${pid}`);
    if (storedLocations) {
      // #1370: merged against the server rows the editor loaded, so an untouched or stale draft
      // can't send an old address back; old-format drafts are ignored.
      // The form starts with no locations; the server rows come from the provider prop.
      const merged = restoreLocationsDraft(provider.locations ?? [], storedLocations);
      if (merged) setFormData((prev) => ({ ...prev, locations: merged as typeof prev.locations }));
    }

    const storedHours = localStorage.getItem(`${pfx}edit_hours_${pid}`);
    if (storedHours) {
      try {
        setFormData((prev) => ({ ...prev, openingHours: JSON.parse(storedHours) }));
      } catch {
        /* ignore */
      }
    }

    const storedHalal = localStorage.getItem(`${pfx}edit_halal_${pid}`);
    if (storedHalal) {
      try {
        const parsed = JSON.parse(storedHalal);
        setFormData((prev) => ({
          ...prev,
          verificationMethod: parsed.verificationMethod || null,
          hasCertificate: parsed.hasCertificate ?? prev.hasCertificate,
          certificateUrl: parsed.certificateUrl ?? prev.certificateUrl,
          // Key-presence merge: a stored explicit null ("not sure") must win
          // over the previous value, not be discarded by ?? (#415 tri-state).
          noAlcohol: 'noAlcohol' in parsed ? parsed.noAlcohol : prev.noAlcohol,
          noPork: 'noPork' in parsed ? parsed.noPork : prev.noPork,
          noGambling: 'noGambling' in parsed ? parsed.noGambling : prev.noGambling,
          storeAnswers: parsed.storeAnswers ?? prev.storeAnswers,
        }));
      } catch {
        /* ignore */
      }
    }

    const storedValues = localStorage.getItem(`${pfx}edit_values_${pid}`);
    if (storedValues) {
      try {
        const parsed = JSON.parse(storedValues);
        setFormData((prev) => ({ ...prev, ...parsed }));
      } catch {
        /* ignore */
      }
    }

    const storedInline = localStorage.getItem(`${pfx}edit_inline_${pid}`);
    if (storedInline) {
      try {
        const parsed = JSON.parse(storedInline);
        // #1370: an address field from the draft applies only where the admin had edited it against
        // the server values the draft started from (`baseline`). An untouched or older draft never
        // overrides the current server address, so it can't clear a map position.
        const draftAddress = (
          field: 'street' | 'zipCode' | 'city' | 'country',
          current: string,
        ) => {
          const value = typeof parsed[field] === 'string' ? parsed[field] : '';
          const base = parsed.baseline?.[field];
          const edited = typeof base === 'string' && value.trim() !== base.trim();
          return edited ? value : current;
        };
        setFormData((prev) => {
          const street = draftAddress('street', prev.street);
          const zipCode = draftAddress('zipCode', prev.zipCode);
          const city = draftAddress('city', prev.city);
          const country = draftAddress('country', prev.country);
          return {
            ...prev,
            providerName: parsed.providerName || prev.providerName,
            providerDescription: parsed.providerDescription || prev.providerDescription,
            listingType: parsed.listingType || prev.listingType,
            street,
            zipCode,
            city,
            country,
            isOnlineBusiness: !city && !zipCode,
            website: parsed.website || prev.website,
            instagram: parsed.instagram || prev.instagram,
            email: parsed.email || prev.email,
            phone: parsed.phone || prev.phone,
          };
        });
        // Guard: if isOnlineBusiness contradicts populated address data, reset
        if (
          parsed.isOnlineBusiness === true &&
          (parsed.city || provider.address_city || parsed.zipCode || provider.address_zip)
        ) {
          setFormData((prev) => ({ ...prev, isOnlineBusiness: false }));
        }
      } catch {
        /* ignore */
      }
    }

    if (secondaryClearedRef.current) {
      secondaryClearedRef.current = false;
      toast.info(tRef.current('editProvider.secondaryCategoriesCleared'));
    }
  }, [
    enableLocalStorage,
    localStoragePrefix,
    provider.provider_id,
    provider.category_id,
    provider.address_city,
    provider.address_zip,
    provider.locations,
  ]);

  const saveInlineDataToLocalStorage = useCallback(() => {
    if (!enableLocalStorage) return;
    const pid = provider.provider_id;
    const pfx = localStoragePrefix;
    const inlineData = {
      providerName: formData.providerName,
      providerDescription: formData.providerDescription,
      listingType: formData.listingType,
      street: formData.street,
      zipCode: formData.zipCode,
      city: formData.city,
      country: formData.country,
      isOnlineBusiness: formData.isOnlineBusiness,
      website: formData.website,
      instagram: formData.instagram,
      email: formData.email,
      phone: formData.phone,
      // #1370: the server address this draft started from; restore applies only edited fields.
      baseline: {
        street: provider.address_street || '',
        zipCode: provider.address_zip || '',
        city: provider.address_city || '',
        country: provider.address_country || '',
      },
    };
    localStorage.setItem(`${pfx}edit_inline_${pid}`, JSON.stringify(inlineData));
  }, [
    enableLocalStorage,
    localStoragePrefix,
    provider.provider_id,
    provider.address_street,
    provider.address_zip,
    provider.address_city,
    provider.address_country,
    formData,
  ]);

  const clearDraftLocalStorage = useCallback(() => {
    if (!enableLocalStorage) return;
    const pid = provider.provider_id;
    const pfx = localStoragePrefix;
    const keys = [
      'edit_inline_',
      'edit_category_',
      'edit_social_',
      'edit_images_',
      'edit_menu_',
      'edit_delivery_',
      'edit_locations_',
      'edit_hours_',
      'edit_halal_',
      'edit_values_',
      'edit_additional_categories_',
      'edit_additional_categories_for_',
    ];
    keys.forEach((key) => localStorage.removeItem(`${pfx}${key}${pid}`));
  }, [enableLocalStorage, localStoragePrefix, provider.provider_id]);

  const saveInlineDataAndNavigate = useCallback(
    (url: string) => {
      saveInlineDataToLocalStorage();
      router.push(url);
    },
    [saveInlineDataToLocalStorage, router],
  );

  // Run on mount
  useEffect(() => {
    syncFromLocalStorage();
  }, [syncFromLocalStorage]);

  // Re-sync when user navigates back from sub-page (page regains visibility
  // or SPA back-navigation via popstate/focus)
  useEffect(() => {
    if (!enableLocalStorage) return;
    const handleSync = () => {
      syncFromLocalStorage();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncFromLocalStorage();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pageshow', handleSync);
    window.addEventListener('popstate', handleSync);
    window.addEventListener('focus', handleSync);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pageshow', handleSync);
      window.removeEventListener('popstate', handleSync);
      window.removeEventListener('focus', handleSync);
    };
  }, [enableLocalStorage, syncFromLocalStorage]);

  useEffect(() => {
    // Load categories
    const loadCategories = async () => {
      try {
        const { data, error } = await supabase.from('categories').select('*').order('name_de');

        if (error) throw error;
        setCategories(data || []);
      } catch (error) {
        console.error('Error loading categories:', error);
      }
    };

    // Load current community service relationships via provider_engagements
    const loadCommunityServices = async () => {
      try {
        // M-5a: provider_community_services dropped; use provider_engagements
        const { data, error } = await supabase
          .from('provider_engagements')
          .select('engaged_provider_id')
          .eq('initiating_provider_id', provider.provider_id);

        if (!error && data) {
          const serviceIds = data.map(
            (rel: { engaged_provider_id: string }) => rel.engaged_provider_id,
          );
          handleInputChange('selectedCommunityServiceIds', serviceIds);
        }
      } catch (error) {
        console.error('Error loading community services:', error);
      }
    };

    loadCategories();
    loadCommunityServices();
  }, [provider.provider_id]);

  const handleInputChange = (field: string, value: string | boolean | string[] | null) => {
    setFormData((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const normalizedWebsite = normalizeWebsiteUrl(formData.website) ?? '';
    const submitData =
      normalizedWebsite !== formData.website
        ? { ...formData, website: normalizedWebsite }
        : formData;

    if (normalizedWebsite !== formData.website) {
      setFormData(submitData);
    }

    // If a custom submit handler is provided (admin context), use it
    if (onSubmitForm) {
      setIsSubmitting(true);
      try {
        await onSubmitForm(submitData);
        clearDraftLocalStorage();
      } catch (error) {
        // External handler is responsible for its own error toast
        console.error('Error updating provider:', error);
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // Default owner submit path
    if (!user) {
      toast.error(t('editProvider.mustBeLoggedIn'));
      router.push('/signin');
      return;
    }

    setIsSubmitting(true);
    try {
      // Update provider data
      const { error } = await supabase
        .from('providers')
        .update({
          provider_name: submitData.providerName,
          provider_description: submitData.providerDescription || null,
          category_id: submitData.categoryId,
          // If online business, all address fields are null
          address_street:
            submitData.isOnlineBusiness && !submitData.street ? null : submitData.street || null,
          address_zip:
            submitData.isOnlineBusiness && !submitData.zipCode ? null : submitData.zipCode || null,
          address_city:
            submitData.isOnlineBusiness && !submitData.city ? null : submitData.city || null,
          address_country:
            submitData.isOnlineBusiness && !submitData.country ? null : submitData.country || null,
          social_website: submitData.website || null,
          social_instagram: submitData.instagram,
          contact_email: submitData.email,
          contact_phone: submitData.phone,
          provider_images: submitData.images,
          updated_at: new Date().toISOString(),
        })
        .eq('provider_id', provider.provider_id);

      if (error) throw error;

      // #254 Secondary Categories: the providers UPDATE above already fired
      // the sync trigger, which reset the junction to the new Primary.
      // Order is load-bearing: the RPC must run AFTER that UPDATE so
      // "non-primary" is measured against the new primary. The delete+insert
      // live inside owner_update_provider_categories — one transaction, so
      // a rejected insert rolls the delete back with it instead of leaving
      // the provider with zero secondaries (review MEDIUM 3).
      if (submitData.categoryId) {
        const secondaryIds = submitData.secondaryCategoryIds.filter(
          (id) => Boolean(id) && id !== submitData.categoryId,
        );
        const { error: categoriesError } = await supabase.rpc('owner_update_provider_categories', {
          p_provider_id: provider.provider_id,
          p_secondary_category_ids: secondaryIds,
        });
        if (categoriesError) throw categoriesError;
      }

      // Update community service relationships via provider_engagements
      if (
        submitData.selectedCommunityServiceIds &&
        submitData.selectedCommunityServiceIds.length > 0
      ) {
        // Delete existing engagements
        await supabase
          .from('provider_engagements')
          .delete()
          .eq('initiating_provider_id', provider.provider_id);

        // Insert new engagements
        const rows = submitData.selectedCommunityServiceIds.map((serviceId) => ({
          initiating_provider_id: provider.provider_id,
          engaged_provider_id: serviceId,
          engagement_type: 'support',
        }));
        await supabase.from('provider_engagements').insert(rows);
      } else {
        // Clear all engagements
        await supabase
          .from('provider_engagements')
          .delete()
          .eq('initiating_provider_id', provider.provider_id);
      }

      clearDraftLocalStorage();

      if (onSave) {
        onSave();
      } else {
        router.push(`/profile/providers/${provider.provider_id}`);
      }
    } catch (error) {
      console.error('Error updating provider:', error);
      // #254: a check-trigger rejection (SQLSTATE 23514) means the secondary
      // set broke a rule. PostgREST passes the raise text through in
      // `message`; map each distinct violation to its own toast. The raw
      // text (constraint names, ids, category lists) never reaches the user.
      if ((error as { code?: string })?.code === '23514') {
        toast.error(t(secondaryCategoriesErrorKey(error)));
      } else {
        toast.error(t('editProvider.errorUpdating'));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const halalTier = formData.hasCertificate
    ? 'gold'
    : formData.noAlcohol || formData.noPork || formData.noGambling
      ? formData.verificationMethod === 'onsite'
        ? 'silver'
        : 'bronze'
      : formData.verificationMethod
        ? 'notHalal'
        : 'notSet';

  return (
    <form ref={formRef} className="flex flex-1 flex-col" onSubmit={handleSubmit}>
      {/* Form Fields - All on one page */}
      <div className="flex flex-1 flex-col gap-8 pb-24 pt-8">
        {/* Basics Section */}
        <div className="flex flex-col gap-4">
          <button
            className="flex w-full items-center justify-between pl-3 pr-2"
            type="button"
            onClick={() => toggleSection('basics')}
          >
            <h2 className="text-lg font-medium text-[#232323]">{t('editProvider.basics')}</h2>
            <Icon
              className={`h-6 w-6 text-[#232323] transition-transform ${expandedSections.basics ? 'rotate-180' : ''}`}
              icon="material-symbols:expand-more"
            />
          </button>

          {expandedSections.basics && (
            <div className="space-y-3">
              {/* Provider Name Field */}
              <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                <div className="flex flex-1 flex-col gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    {t('editProvider.titleField')} *
                  </span>
                  <input
                    required
                    className="border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none placeholder:text-[#999999] focus:border-0 focus:outline-none focus:ring-0"
                    placeholder={t('editProvider.titlePlaceholder')}
                    type="text"
                    value={formData.providerName}
                    onChange={(e) => handleInputChange('providerName', e.target.value)}
                  />
                </div>
              </div>

              {/* Description Field */}
              <div className="flex min-h-[80px] w-full rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                <div className="flex flex-1 flex-col gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    {t('editProvider.description')}
                  </span>
                  <textarea
                    className="min-h-[40px] resize-none border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none placeholder:text-[#999999] focus:border-0 focus:outline-none focus:ring-0"
                    placeholder={t('editProvider.descriptionPlaceholder')}
                    rows={3}
                    value={formData.providerDescription}
                    onChange={(e) => handleInputChange('providerDescription', e.target.value)}
                  />
                </div>
              </div>

              {/* Plan 089 M8: Section (listing_type) field */}
              {(provider.listing_type !== undefined || cancelUrl) &&
                (cancelUrl ? (
                  <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                    <div className="flex flex-1 flex-col gap-1">
                      <label
                        className="text-xs font-normal leading-[15px] text-[#999999]"
                        htmlFor="provider-listing-type"
                      >
                        {t('editProvider.sectionFieldLabel')}
                      </label>
                      <select
                        aria-label={t('editProvider.sectionFieldLabel')}
                        className="bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none"
                        id="provider-listing-type"
                        value={formData.listingType ?? ''}
                        onChange={(e) =>
                          handleInputChange(
                            'listingType',
                            e.target.value === '' ? null : e.target.value,
                          )
                        }
                      >
                        <option value="">{t('editProvider.sectionUnclassified')}</option>
                        <option value="food">{t('editProvider.sectionFood')}</option>
                        <option value="store">{t('editProvider.sectionBusiness')}</option>
                      </select>
                    </div>
                  </div>
                ) : (
                  <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-gray-50 px-3 py-2 shadow-sm">
                    <div className="flex flex-1 flex-col gap-1">
                      <span className="text-xs font-normal leading-[15px] text-[#999999]">
                        {t('editProvider.sectionFieldLabel')}
                      </span>
                      <span className="text-[15px] font-medium capitalize leading-[18px] tracking-[0.15px] text-[#272727]">
                        {formData.listingType === 'food'
                          ? t('editProvider.sectionFood')
                          : formData.listingType === 'store'
                            ? t('editProvider.sectionBusiness')
                            : t('editProvider.sectionUnclassified')}
                      </span>
                    </div>
                  </div>
                ))}
              {/* Category Field */}
              <div
                className="flex h-[54px] w-full cursor-pointer items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm"
                onClick={() => saveInlineDataAndNavigate(`${editBaseUrl}/category`)}
              >
                <div className="flex flex-1 flex-col gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    {t('editProvider.category')} *
                  </span>
                  <span className="text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727]">
                    {(() => {
                      const category = categories.find(
                        (cat) => cat.category_id === formData.categoryId,
                      );
                      if (!category) return t('providers.selectCategory');
                      return language === 'en'
                        ? category.name_en || category.name_de
                        : category.name_de;
                    })()}
                  </span>
                </div>
                <Icon className="h-5 w-5 text-[#999999]" icon="material-symbols:chevron-right" />
              </div>

              {/* #254: Secondary Categories — only offered when the Primary's
                  section allows them ('all' primaries take none, R3). */}
              {(() => {
                const primary = categories.find((cat) => cat.category_id === formData.categoryId);
                if (!primary || primary.applicable_section === 'all') return null;
                const secondaryNames = formData.secondaryCategoryIds
                  .map((id) => categories.find((cat) => cat.category_id === id))
                  .filter((cat): cat is Category => Boolean(cat))
                  .map((cat) =>
                    language === 'en' ? cat.name_en || cat.name_de : cat.name_de || cat.name_en,
                  );
                return (
                  <div
                    className="flex h-[54px] w-full cursor-pointer items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm"
                    onClick={() =>
                      saveInlineDataAndNavigate(`${editBaseUrl}/additional-categories`)
                    }
                  >
                    <div className="flex flex-1 flex-col gap-1">
                      <span className="text-xs font-normal leading-[15px] text-[#999999]">
                        {t('editProvider.additionalCategories')}
                      </span>
                      <span className="text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727]">
                        {secondaryNames.length > 0
                          ? secondaryNames.join(', ')
                          : t('editProvider.noAdditionalCategories')}
                      </span>
                    </div>
                    <Icon
                      className="h-5 w-5 text-[#999999]"
                      icon="material-symbols:chevron-right"
                    />
                  </div>
                );
              })()}
            </div>
          )}
        </div>

        {/* Location Section */}
        <div className="flex flex-col gap-4">
          <button
            className="flex w-full items-center justify-between pl-3 pr-2"
            type="button"
            onClick={() => toggleSection('location')}
          >
            <h2 className="text-lg font-medium text-[#232323]">{t('editProvider.location')}</h2>
            <Icon
              className={`h-6 w-6 text-[#232323] transition-transform ${expandedSections.location ? 'rotate-180' : ''}`}
              icon="material-symbols:expand-more"
            />
          </button>

          {expandedSections.location && (
            <div className="space-y-3">
              {/* Online Business Toggle */}
              <div className="flex w-full items-center justify-between rounded-2xl border border-[#D4D4D4] bg-white px-4 py-3">
                <div className="flex flex-col">
                  <span className="text-sm font-medium text-[#272727]">
                    {t('editProvider.onlineBusiness')}
                  </span>
                  <span className="text-xs text-[#7A7A7A]">
                    {t('editProvider.noPhysicalLocation')}
                  </span>
                </div>
                <button
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 ${
                    formData.isOnlineBusiness ? 'bg-primary' : 'bg-gray-200'
                  }`}
                  type="button"
                  onClick={() => {
                    const newIsOnline = !formData.isOnlineBusiness;
                    setFormData((prev) => ({
                      ...prev,
                      isOnlineBusiness: newIsOnline,
                      // If switching to online, clear address fields
                      ...(newIsOnline && {
                        street: '',
                        zipCode: '',
                        city: '',
                        country: '',
                      }),
                    }));
                  }}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      formData.isOnlineBusiness ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              {/* Form Fields - only shown if not online business */}
              {!formData.isOnlineBusiness ? (
                <>
                  {/* Street Field */}
                  <div className="flex flex-col gap-1">
                    <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                      <div className="flex flex-1 flex-col gap-1">
                        <span className="text-xs font-normal leading-[15px] text-[#999999]">
                          {t('editProvider.street')}
                        </span>
                        <input
                          aria-describedby={streetNoteId}
                          className="border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none placeholder:text-[#999999] focus:border-0 focus:outline-none focus:ring-0"
                          placeholder={t('editProvider.streetPlaceholder')}
                          type="text"
                          value={formData.street}
                          onChange={(e) => handleInputChange('street', e.target.value)}
                        />
                      </div>
                    </div>
                    <StreetPublicNote id={streetNoteId} />
                  </div>

                  {/* ZIP Code Field */}
                  <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                    <div className="flex flex-1 flex-col gap-1">
                      <span className="text-xs font-normal leading-[15px] text-[#999999]">
                        {t('editProvider.zipCode')}
                      </span>
                      <input
                        className="border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none placeholder:text-[#999999] focus:border-0 focus:outline-none focus:ring-0"
                        placeholder={t('editProvider.zipCodePlaceholder')}
                        type="text"
                        value={formData.zipCode}
                        onChange={(e) => handleInputChange('zipCode', e.target.value)}
                      />
                    </div>
                  </div>

                  {/* City Field */}
                  <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                    <div className="flex flex-1 flex-col gap-1">
                      <span className="text-xs font-normal leading-[15px] text-[#999999]">
                        {t('editProvider.city')} *
                      </span>
                      <input
                        required
                        className="border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none placeholder:text-[#999999] focus:border-0 focus:outline-none focus:ring-0"
                        placeholder={t('editProvider.cityPlaceholder')}
                        type="text"
                        value={formData.city}
                        onChange={(e) => handleInputChange('city', e.target.value)}
                      />
                    </div>
                  </div>

                  {/* Country Field */}
                  <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                    <div className="flex flex-1 flex-col gap-1">
                      <span className="text-xs font-normal leading-[15px] text-[#999999]">
                        {t('editProvider.country')} *
                      </span>
                      <input
                        required
                        className="border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none placeholder:text-[#999999] focus:border-0 focus:outline-none focus:ring-0"
                        placeholder={t('editProvider.countryPlaceholder')}
                        type="text"
                        value={formData.country}
                        onChange={(e) => handleInputChange('country', e.target.value)}
                      />
                    </div>
                  </div>

                  {/* Locations Management */}
                  <button
                    className="flex min-h-[54px] w-full rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm transition-colors hover:bg-gray-50"
                    type="button"
                    onClick={() => saveInlineDataAndNavigate(`${editBaseUrl}/locations`)}
                  >
                    <div className="flex flex-1 flex-col items-start gap-1">
                      <span className="text-xs font-normal leading-[15px] text-[#999999]">
                        Locations
                      </span>
                      <div className="text-[15px] font-medium leading-[18px] text-[#272727]">
                        {formData.locations.length > 0
                          ? `${formData.locations.length} locations`
                          : 'Manage multiple locations'}
                      </div>
                    </div>
                    <Icon
                      className="h-5 w-5 text-[#999999]"
                      icon="material-symbols:chevron-right"
                    />
                  </button>
                </>
              ) : (
                /* Online Business State */
                <div className="flex flex-col items-center justify-center rounded-2xl border border-[#D4D4D4] bg-white px-4 py-8">
                  <Icon className="mb-3 h-12 w-12 text-primary" icon="mdi:web" />
                  <p className="mb-1 text-center text-sm font-medium text-[#272727]">
                    {t('editProvider.onlineBusiness')}
                  </p>
                  <p className="text-center text-xs text-[#7A7A7A]">
                    {t('editProvider.onlineBusinessDisplay')}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Contact Section */}
        <div className="flex flex-col gap-4">
          <button
            className="flex w-full items-center justify-between pl-3 pr-2"
            type="button"
            onClick={() => toggleSection('contact')}
          >
            <h2 className="text-lg font-medium text-[#232323]">{t('editProvider.contact')}</h2>
            <Icon
              className={`h-6 w-6 text-[#232323] transition-transform ${expandedSections.contact ? 'rotate-180' : ''}`}
              icon="material-symbols:expand-more"
            />
          </button>

          {expandedSections.contact && (
            <div className="space-y-3">
              {/* Website Field */}
              <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                <div className="flex flex-1 flex-col gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    {t('editProvider.website')}
                  </span>
                  <input
                    ref={websiteInputRef}
                    className="border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none placeholder:text-[#999999] focus:border-0 focus:outline-none focus:ring-0"
                    placeholder={t('editProvider.websitePlaceholder')}
                    type="url"
                    value={formData.website}
                    onBlur={() => {
                      const normalizedWebsite = normalizeWebsiteUrl(formData.website) ?? '';
                      if (normalizedWebsite !== formData.website) {
                        handleInputChange('website', normalizedWebsite);
                      }
                    }}
                    onChange={(e) => handleInputChange('website', e.target.value)}
                  />
                </div>
              </div>

              {/* Instagram Field */}
              <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                <div className="flex flex-1 flex-col gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    {t('editProvider.instagram')}
                  </span>
                  <input
                    className="border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none placeholder:text-[#999999] focus:border-0 focus:outline-none focus:ring-0"
                    placeholder={t('editProvider.instagramPlaceholder')}
                    type="text"
                    value={formData.instagram}
                    onChange={(e) => handleInputChange('instagram', e.target.value)}
                  />
                </div>
              </div>

              {/* Email Field */}
              <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                <div className="flex flex-1 flex-col gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    {t('editProvider.email')}
                  </span>
                  <input
                    className="border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none placeholder:text-[#999999] focus:border-0 focus:outline-none focus:ring-0"
                    placeholder={t('editProvider.emailPlaceholder')}
                    type="email"
                    value={formData.email}
                    onChange={(e) => handleInputChange('email', e.target.value)}
                  />
                </div>
              </div>

              {/* Phone Field */}
              <div className="flex h-[54px] w-full items-center rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm">
                <div className="flex flex-1 flex-col gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    {t('editProvider.phone')}
                  </span>
                  <input
                    className="border-0 bg-transparent p-0 text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727] outline-none placeholder:text-[#999999] focus:border-0 focus:outline-none focus:ring-0"
                    placeholder={t('editProvider.phonePlaceholder')}
                    type="tel"
                    value={formData.phone}
                    onChange={(e) => handleInputChange('phone', e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Media Section */}
        <div className="flex flex-col gap-4">
          <button
            className="flex w-full items-center justify-between pl-3 pr-2"
            type="button"
            onClick={() => toggleSection('media')}
          >
            <h2 className="text-lg font-medium text-[#232323]">{t('editProvider.media')}</h2>
            <Icon
              className={`h-6 w-6 text-[#232323] transition-transform ${expandedSections.media ? 'rotate-180' : ''}`}
              icon="material-symbols:expand-more"
            />
          </button>

          {expandedSections.media && (
            <div className="space-y-3">
              {/* Bilder Field */}
              <button
                className="flex min-h-[54px] w-full rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm transition-colors hover:bg-gray-50"
                type="button"
                onClick={() => saveInlineDataAndNavigate(`${editBaseUrl}/images`)}
              >
                <div className="flex flex-1 flex-col items-start gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    {t('editProvider.images')}
                  </span>
                  <div className="break-words text-left text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727]">
                    {(() => {
                      try {
                        const images = formData.images ? JSON.parse(formData.images) : { urls: [] };
                        const imageCount = images.urls?.length || 0;
                        return imageCount > 0
                          ? t('editProvider.imagesSelected').replace(
                              '{{count}}',
                              imageCount.toString(),
                            )
                          : t('editProvider.uploadImages');
                      } catch {
                        return t('editProvider.uploadImages');
                      }
                    })()}
                  </div>
                </div>
                <div className="ml-2 flex flex-shrink-0 items-center justify-center self-center">
                  <Icon className="h-6 w-6 text-[#232323]" icon="material-symbols:chevron-right" />
                </div>
              </button>

              {/* Soziale Initiativen Field — hidden for community service edit (D9) */}
              {!hideSocialInitiatives && (
                <button
                  className="flex min-h-[54px] w-full rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm transition-colors hover:bg-gray-50"
                  type="button"
                  onClick={() => saveInlineDataAndNavigate(`${editBaseUrl}/social`)}
                >
                  <div className="flex flex-1 flex-col items-start gap-1">
                    <span className="text-xs font-normal leading-[15px] text-[#999999]">
                      {t('editProvider.socialInitiatives')}
                    </span>
                    <div className="break-words text-left text-[15px] font-medium leading-[18px] tracking-[0.15px] text-[#272727]">
                      {(formData.selectedCommunityServiceIds || []).length > 0
                        ? t('editProvider.initiativesSelected').replace(
                            '{{count}}',
                            (formData.selectedCommunityServiceIds || []).length.toString(),
                          )
                        : t('editProvider.selectInitiatives')}
                    </div>
                  </div>
                  <div className="ml-2 flex flex-shrink-0 items-center justify-center self-center">
                    <Icon
                      className="h-6 w-6 text-[#232323]"
                      icon="material-symbols:chevron-right"
                    />
                  </div>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Provider Details Section */}
        <div className="flex flex-col gap-4">
          <button
            className="flex w-full items-center justify-between pl-3 pr-2"
            type="button"
            onClick={() =>
              setExpandedSections((prev) => ({ ...prev, providerDetails: !prev.providerDetails }))
            }
          >
            <h2 className="text-lg font-medium text-[#232323]">Provider Details</h2>
            <Icon
              className={`h-6 w-6 text-[#232323] transition-transform ${expandedSections.providerDetails ? 'rotate-180' : ''}`}
              icon="material-symbols:expand-more"
            />
          </button>

          {expandedSections.providerDetails && (
            <div className="space-y-3">
              {/* Menu — only for food */}
              {formData.listingType === 'food' && (
                <button
                  className="flex min-h-[54px] w-full rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm transition-colors hover:bg-gray-50"
                  type="button"
                  onClick={() => saveInlineDataAndNavigate(`${editBaseUrl}/menu`)}
                >
                  <div className="flex flex-1 flex-col items-start gap-1">
                    <span className="text-xs font-normal leading-[15px] text-[#999999]">Menu</span>
                    <div className="text-[15px] font-medium leading-[18px] text-[#272727]">
                      {formData.menuItems.length > 0
                        ? `${formData.menuItems.length} items`
                        : 'Add dishes'}
                    </div>
                  </div>
                  <Icon className="h-5 w-5 text-[#999999]" icon="material-symbols:chevron-right" />
                </button>
              )}

              {/* Halal Check */}
              <button
                className="flex min-h-[54px] w-full rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm transition-colors hover:bg-gray-50"
                type="button"
                onClick={() => saveInlineDataAndNavigate(`${editBaseUrl}/halal`)}
              >
                <div className="flex flex-1 flex-col items-start gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    Halal Check
                  </span>
                  <div className="text-[15px] font-medium leading-[18px] text-[#272727]">
                    {hasPendingHalalCandidates ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                        {t('providers.halal.pendingReview')}
                      </span>
                    ) : (
                      t(`providers.halal.tier.${halalTier}`)
                    )}
                  </div>
                </div>
                <Icon className="h-5 w-5 text-[#999999]" icon="material-symbols:chevron-right" />
              </button>

              {/* Delivery / Order Links — conditional on listing type */}
              {(formData.listingType === 'food' ||
                formData.listingType === 'store' ||
                !formData.listingType) && (
                <button
                  className="flex min-h-[54px] w-full rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm transition-colors hover:bg-gray-50"
                  type="button"
                  onClick={() => saveInlineDataAndNavigate(`${editBaseUrl}/delivery`)}
                >
                  <div className="flex flex-1 flex-col items-start gap-1">
                    <span className="text-xs font-normal leading-[15px] text-[#999999]">
                      {formData.listingType === 'store' ? 'Order Links' : 'Delivery Links'}
                    </span>
                    <div className="text-[15px] font-medium leading-[18px] text-[#272727]">
                      {formData.deliveryLinks.length > 0
                        ? `${formData.deliveryLinks.length} links`
                        : formData.listingType === 'store'
                          ? 'Add order platforms'
                          : 'Add delivery platforms'}
                    </div>
                  </div>
                  <Icon className="h-5 w-5 text-[#999999]" icon="material-symbols:chevron-right" />
                </button>
              )}

              {/* Opening Hours */}
              <button
                className="flex min-h-[54px] w-full rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm transition-colors hover:bg-gray-50"
                type="button"
                onClick={() => saveInlineDataAndNavigate(`${editBaseUrl}/hours`)}
              >
                <div className="flex flex-1 flex-col items-start gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    Opening Hours
                  </span>
                  <div className="text-[15px] font-medium leading-[18px] text-[#272727]">
                    {formData.openingHours &&
                    Object.values(formData.openingHours).some((v) => v !== null)
                      ? 'Set'
                      : 'Set opening hours'}
                  </div>
                </div>
                <Icon className="h-5 w-5 text-[#999999]" icon="material-symbols:chevron-right" />
              </button>

              {/* Values & Amenities */}
              <button
                className="flex min-h-[54px] w-full rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm transition-colors hover:bg-gray-50"
                type="button"
                onClick={() => saveInlineDataAndNavigate(`${editBaseUrl}/values`)}
              >
                <div className="flex flex-1 flex-col items-start gap-1">
                  <span className="text-xs font-normal leading-[15px] text-[#999999]">
                    Values & Amenities
                  </span>
                  <div className="text-[15px] font-medium leading-[18px] text-[#272727]">
                    {(
                      [
                        'muslimOwned',
                        'familyFriendly',
                        'womenFriendly',
                        'childrenFriendly',
                        'hasPrayerSpace',
                        'hasParking',
                        'makesDonations',
                        'economicSolidarity',
                      ] as const
                    ).filter((k) => formData[k]).length > 0
                      ? 'Configured'
                      : 'Set values & amenities'}
                  </div>
                </div>
                <Icon className="h-5 w-5 text-[#999999]" icon="material-symbols:chevron-right" />
              </button>

              {/* Enrichment Review — only in admin context */}
              {cancelUrl && (
                <button
                  className="flex min-h-[54px] w-full rounded-2xl border border-[#E5E5E5] bg-white px-3 py-2 shadow-sm transition-colors hover:bg-gray-50"
                  type="button"
                  onClick={() => saveInlineDataAndNavigate(`${editBaseUrl}/enrichment`)}
                >
                  <div className="flex flex-1 flex-col items-start gap-1">
                    <span className="text-xs font-normal leading-[15px] text-[#999999]">
                      Enrichment Review
                    </span>
                    <div className="text-[15px] font-medium leading-[18px] text-[#272727]">
                      Review enrichment candidates
                    </div>
                  </div>
                  <Icon className="h-5 w-5 text-[#999999]" icon="material-symbols:chevron-right" />
                </button>
              )}
            </div>
          )}
        </div>
        {afterFields}
      </div>

      {cancelUrl ? (
        <FooterAction
          primaryButton={{
            label: 'Save',
            icon: 'material-symbols:save-outline',
            onClick: () => {
              if (formRef.current && !isSubmitting) {
                formRef.current.requestSubmit();
              }
            },
            disabled: isSubmitting,
            loading: isSubmitting,
            loadingText: t('actions.saving'),
            'aria-label': 'Save changes',
          }}
          secondaryButton={{
            icon: 'material-symbols:close',
            onClick: goBack,
            'aria-label': 'Cancel editing and go back',
          }}
          topRow={reviewFooter}
        />
      ) : (
        <FooterAction
          primaryButton={{
            label: t('editProvider.save'),
            icon: 'material-symbols:save-outline',
            onClick: () => {
              // Trigger form submission
              if (formRef.current && !isSubmitting) {
                formRef.current.requestSubmit();
              }
            },
            variant: 'primary',
            disabled: isSubmitting,
            loading: isSubmitting,
            loadingText: t('actions.saving'),
            'aria-label': t('editProvider.saveChanges'),
          }}
          secondaryButton={{
            icon: 'material-symbols:close',
            onClick: () => {
              // Discard changes and go back
              goBack();
            },
            'aria-label': t('editProvider.discardChanges'),
          }}
          topRow={reviewFooter}
        />
      )}
    </form>
  );
}
