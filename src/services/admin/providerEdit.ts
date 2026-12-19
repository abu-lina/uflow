/**
 * Admin provider edit service
 * Handles admin/moderator updates to provider fields via service-role client.
 *
 * Write model decision: Uses service-role (getSupabaseAdmin) for consistency
 * with Plan 058's admin read path. The server boundary validates admin
 * authorization before any write, so bypassing RLS is controlled.
 *
 * Plan 145: All multi-table writes are wrapped in the admin_update_provider
 * RPC function for atomic transaction safety.
 */

import { getSupabaseAdmin } from '@/lib/supabase/admin';
import { ENDORSABLE_BADGES } from '@/lib/badges/endorsable';
import { providerCertificatePath } from '@/utils/storageUrl';

export interface LocationEditData {
  location_id?: string;
  location_name?: string | null;
  address_street?: string | null;
  address_zip?: string | null;
  address_city?: string | null;
  address_country?: string | null;
  location_latitude?: number | null;
  location_longitude?: number | null;
  opening_hours?: Record<string, unknown> | null;
  show_address?: boolean;
  contact_phone?: string | null;
  is_primary?: boolean;
}

export interface AdminProviderEditData {
  providerName?: string;
  providerDescription?: string | null;
  categoryId?: string;
  listingType?: 'food' | 'store' | 'ummah' | null;
  addressStreet?: string | null;
  addressZip?: string | null;
  addressCity?: string | null;
  addressCountry?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  socialWebsite?: string | null;
  socialInstagram?: string | null;
  providerImages?: string | null;
  communityServiceIds?: string[];
  /** #254: replace-list of Secondary Category ids (max 4, same section as Primary). */
  secondaryCategoryIds?: string[];
  openingHours?: Record<string, unknown> | null;
  verificationMethod?: 'online' | 'onsite' | null;
  hasCertificate?: boolean;
  certificateUrl?: string | null;
  noAlcohol?: boolean | null;
  noPork?: boolean | null;
  noGambling?: boolean | null;
  muslimOwned?: boolean;
  hasPrayerSpace?: boolean;
  familyFriendly?: boolean;
  womenFriendly?: boolean;
  childrenFriendly?: boolean;
  makesDonations?: boolean;
  hasParking?: boolean;
  economicSolidarity?: boolean;
  showAddress?: boolean;
  menuItems?: Array<{
    name_de: string;
    name_en?: string | null;
    description_de?: string | null;
    price_cents?: number | null;
    category?: string | null;
    sort_order: number;
    is_available: boolean;
  }>;
  deliveryLinks?: Array<{
    platform: 'wolt' | 'lieferando' | 'ubereats' | 'website';
    platform_url: string;
    platform_slug?: string;
    is_active: boolean;
  }>;
  locations?: LocationEditData[];
}

export function buildBasicFieldsPayload(
  data: Partial<AdminProviderEditData>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};

  if (data.providerName !== undefined) payload.provider_name = data.providerName;
  if (data.providerDescription !== undefined)
    payload.provider_description = data.providerDescription;
  if (data.categoryId !== undefined) payload.category_id = data.categoryId;
  if (data.listingType !== undefined) payload.listing_type = data.listingType;
  if (data.addressStreet !== undefined) payload.address_street = data.addressStreet;
  if (data.addressZip !== undefined) payload.address_zip = data.addressZip;
  if (data.addressCity !== undefined) payload.address_city = data.addressCity;
  if (data.addressCountry !== undefined) payload.address_country = data.addressCountry;
  if (data.contactEmail !== undefined) payload.contact_email = data.contactEmail;
  if (data.contactPhone !== undefined) payload.contact_phone = data.contactPhone;
  if (data.socialWebsite !== undefined) payload.social_website = data.socialWebsite;
  if (data.socialInstagram !== undefined) payload.social_instagram = data.socialInstagram;
  if (data.providerImages !== undefined) payload.provider_images = data.providerImages;
  if (data.openingHours !== undefined) payload.opening_hours = data.openingHours;
  if (data.showAddress !== undefined) payload.show_address = data.showAddress;

  return payload;
}

export function buildExtensionFieldsPayload(
  data: Partial<AdminProviderEditData>,
  listingType?: 'food' | 'store' | string | null,
): Record<string, unknown> {
  const hasExtensionFields =
    data.verificationMethod !== undefined ||
    data.hasCertificate !== undefined ||
    data.certificateUrl !== undefined ||
    data.noAlcohol !== undefined ||
    data.noPork !== undefined ||
    data.noGambling !== undefined;

  if (!hasExtensionFields) return {};

  const ext: Record<string, unknown> = {};

  if (data.verificationMethod) ext.verification_method = data.verificationMethod;
  if (data.hasCertificate !== undefined) ext.has_certificate = data.hasCertificate;
  if (data.certificateUrl !== undefined) ext.certificate_url = data.certificateUrl;
  if (data.noAlcohol !== undefined) ext.no_alcohol = data.noAlcohol;
  if (data.noPork !== undefined) ext.no_pork = data.noPork;
  if (data.noGambling !== undefined) ext.no_gambling = data.noGambling;

  if (listingType === 'food') {
    return { food_providers: ext };
  }
  if (listingType === 'store') {
    // Plan 192: no_alcohol and no_pork are now supported for stores too
    return { store_providers: ext };
  }

  return {};
}

export function buildAmenitiesPayload(
  data: Partial<AdminProviderEditData>,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};

  if (data.muslimOwned !== undefined) payload.muslim_owned = data.muslimOwned;
  if (data.hasPrayerSpace !== undefined) payload.has_prayer_space = data.hasPrayerSpace;
  if (data.familyFriendly !== undefined) payload.family_friendly = data.familyFriendly;
  if (data.womenFriendly !== undefined) payload.women_friendly = data.womenFriendly;
  if (data.childrenFriendly !== undefined) payload.children_friendly = data.childrenFriendly;
  if (data.makesDonations !== undefined) payload.makes_donations = data.makesDonations;
  if (data.hasParking !== undefined) payload.has_parking = data.hasParking;
  if (data.economicSolidarity !== undefined) payload.economic_solidarity = data.economicSolidarity;

  return payload;
}

export function buildMenuPayload(data: Partial<AdminProviderEditData>): Record<string, unknown> {
  if (data.menuItems === undefined) return {};
  return { menu_items: data.menuItems };
}

export function buildDeliveryLinksPayload(
  data: Partial<AdminProviderEditData>,
): Record<string, unknown> {
  if (data.deliveryLinks === undefined) return {};
  return { delivery_links: data.deliveryLinks };
}

export function buildCommunityServicePayload(
  data: Partial<AdminProviderEditData>,
): Record<string, unknown> {
  if (data.communityServiceIds === undefined) return {};
  return { community_service_ids: data.communityServiceIds };
}

export function buildLocationsPayload(
  data: Partial<AdminProviderEditData>,
): Record<string, unknown> {
  if (data.locations === undefined) return {};
  return { locations: data.locations };
}

/**
 * #254: Secondary Categories as a replace-list, like menu_items /
 * delivery_links. The key's presence matters: omitting it leaves the set
 * untouched, [] clears every non-primary junction row.
 */
export function buildSecondaryCategoriesPayload(
  data: Partial<AdminProviderEditData>,
): Record<string, unknown> {
  if (data.secondaryCategoryIds === undefined) return {};
  return { secondary_category_ids: data.secondaryCategoryIds };
}

function buildRpcPayload(
  editData: AdminProviderEditData,
  listingType?: 'food' | 'store' | string | null,
): Record<string, unknown> {
  const payload: Record<string, unknown> = {};

  const basicFields = buildBasicFieldsPayload(editData);
  if (Object.keys(basicFields).length > 0) {
    payload.providers = basicFields;
  }

  const amenities = buildAmenitiesPayload(editData);
  if (Object.keys(amenities).length > 0) {
    payload.providers = { ...((payload.providers as Record<string, unknown>) || {}), ...amenities };
  }

  const extensions = buildExtensionFieldsPayload(editData, listingType);
  if (Object.keys(extensions).length > 0) {
    Object.assign(payload, extensions);
  }

  const menu = buildMenuPayload(editData);
  if (Object.keys(menu).length > 0) {
    Object.assign(payload, menu);
  }

  const delivery = buildDeliveryLinksPayload(editData);
  if (Object.keys(delivery).length > 0) {
    Object.assign(payload, delivery);
  }

  const communityService = buildCommunityServicePayload(editData);
  if (Object.keys(communityService).length > 0) {
    Object.assign(payload, communityService);
  }

  const secondaryCategories = buildSecondaryCategoriesPayload(editData);
  if (Object.keys(secondaryCategories).length > 0) {
    Object.assign(payload, secondaryCategories);
  }

  const locations = buildLocationsPayload(editData);
  if (Object.keys(locations).length > 0) {
    Object.assign(payload, locations);
  }

  return payload;
}

type StoredCertificate = { certificate_url: string | null } | null;

/**
 * #1044: the certificate route signs whatever certificate_url points at, so admin writes only take
 * a new file uploaded for this provider (the same rule the route signs by). The stored URL passes
 * unchanged: the halal page re-sends it on every save and review, and the route re-checks it before
 * signing. Throws NOT_FOUND: or INVALID_MEDIA_URL: <admin-facing message> for the routes to map to
 * 404 / 400.
 */
export async function assertProviderCertificate(providerId: string, url: string): Promise<void> {
  const { data, error } = await getSupabaseAdmin()
    .from('providers')
    .select('user_created_id, food_providers(certificate_url), store_providers(certificate_url)')
    .eq('provider_id', providerId)
    .maybeSingle<{
      user_created_id: string | null;
      food_providers: StoredCertificate | StoredCertificate[];
      store_providers: StoredCertificate | StoredCertificate[];
    }>();
  if (error) throw new Error(`Failed to load provider: ${error.message}`);
  if (!data) throw new Error('NOT_FOUND: Provider not found');
  const stored = [data.food_providers, data.store_providers].flat();
  if (stored.some((c) => c?.certificate_url === url)) return;
  if (!providerCertificatePath(url, providerId.toLowerCase(), data.user_created_id)) {
    // The routes show the text after the prefix to the admin, so no paths or ids in it.
    throw new Error(
      "INVALID_MEDIA_URL: The certificate file doesn't belong to this provider. Upload the certificate again.",
    );
  }
}

/**
 * Update provider fields as admin/moderator.
 * Uses the admin_update_provider RPC function for atomic multi-table writes.
 */
const HALAL_GATE_MESSAGE = /^HALAL_GATE: denied=\[[a-z_,]*\], unanswered=\[[a-z_,]*\]$/;

export async function updateProviderFields(
  providerId: string,
  editData: AdminProviderEditData,
  _adminUserId: string,
): Promise<Record<string, unknown>> {
  const supabase = getSupabaseAdmin();

  if (editData.certificateUrl) await assertProviderCertificate(providerId, editData.certificateUrl);

  const rpcPayload = buildRpcPayload(editData, editData.listingType);

  // #1121: admin_update_provider (migration 139) writes 'online' when the method key is missing,
  // which resets a stored 'onsite' on any extension edit. Carry the stored method instead.
  // Any type other than food reads the store key; buildExtensionFieldsPayload emits no block for
  // types other than food/store, so `ext` is undefined there and nothing is read.
  const extKey = editData.listingType === 'food' ? 'food_providers' : 'store_providers';
  const ext = rpcPayload[extKey] as Record<string, unknown> | undefined;
  if (ext && !ext.verification_method) {
    const { data: stored, error: storedError } = await supabase
      .from(extKey)
      .select('verification_method')
      .eq('provider_id', providerId)
      .maybeSingle<{ verification_method: string | null }>();
    if (storedError) throw new Error(`Failed to load provider: ${storedError.message}`);
    if (stored?.verification_method) ext.verification_method = stored.verification_method;
  }

  const { data, error } = await supabase.rpc('admin_update_provider', {
    p_provider_id: providerId,
    p_data: rpcPayload,
  });

  if (error) {
    // Deadlock or serialization failure from the commit-time halal check (#1041): fails closed, retry works.
    if (error.code === '40P01' || error.code === '40001') {
      throw new Error('CONFLICT: Another save was in progress. Please try again.');
    }
    // The DB halal gate (#1041) raises HALAL_GATE:; the route maps the prefix to a clear message.
    // Anchored on the whole message so another DB error cannot pass as a gate error.
    if (HALAL_GATE_MESSAGE.test(error.message)) throw new Error(error.message);
    throw new Error(`Failed to update provider: ${error.message}`);
  }

  if (!data) {
    throw new Error('Provider not found');
  }

  // #1152: unticking an endorsable amenity removes its badge row; the confirmations go with it (FK cascade), so
  // ticking it again starts without a number. After the RPC so the boolean is already false when the row goes.
  // Idempotent: a failed delete is fixed by saving again.
  const unticked = ENDORSABLE_BADGES.filter((b) => editData[b.editField] === false).map(
    (b) => b.badgeKey,
  );
  if (unticked.length > 0) {
    const { data: types, error: typesError } = await supabase
      .from('badge_types')
      .select('id, badge_key')
      .in('badge_key', unticked);
    if (typesError) throw new Error(`Failed to remove badge confirmations: ${typesError.message}`);
    const typeIds = (types ?? []).map((t: { id: string }) => t.id);
    if (typeIds.length > 0) {
      const { error: deleteError } = await supabase
        .from('provider_badges')
        .delete()
        .eq('provider_id', providerId)
        .in('badge_type_id', typeIds);
      if (deleteError)
        throw new Error(`Failed to remove badge confirmations: ${deleteError.message}`);
    }
  }

  const provider = data as Record<string, unknown>;

  // A type change to food can be flagged needs_revision by a deferred DB check (#1041) that runs at commit,
  // after the RPC built its return row. Re-read so the admin UI shows the committed state.
  if (editData.listingType === 'food') {
    const { data: current } = await supabase
      .from('providers')
      .select('review_status, review_feedback')
      .eq('provider_id', providerId)
      .maybeSingle();
    // Keep the RPC's values when the read errors or returns no row or no status.
    if (current?.review_status) {
      provider.review_status = current.review_status;
      provider.review_feedback = current.review_feedback ?? null;
    }
  }

  return provider;
}
