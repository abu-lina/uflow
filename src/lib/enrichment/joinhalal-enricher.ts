/**
 * JoinHalal Enrichment Core — Plan 065, Milestone 2.
 *
 * Side-effect-free enrichment logic: conflict detection, candidate building,
 * dedup checking. Used by both the CLI script and Edge Function.
 *
 * ESM-compatible: no Node-specific APIs (Arch Finding A-1, Option A).
 * Uses only standard Web APIs (fetch, JSON, etc.).
 */

import { isAdminField, SOURCE_ENRICHABLE_FIELDS } from './enrichment-fields';

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Snapshot of the provider's current enrichable field values.
 * Used for comparison against parsed source data.
 */
export interface ProviderSnapshot {
  provider_id: string;
  offers_ids: string[] | null;
  contact_phone: string | null;
  social_website: string | null;
  social_instagram: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
  provider_description?: string | null;
  opening_hours?: unknown;
  location_latitude?: number | null;
  location_longitude?: number | null;
  category_id?: string | null;
}

export interface MenuItem {
  name_de: string;
  is_available: boolean;
  sort_order: number;
}

/**
 * Parsed data from an external source, ready for comparison.
 * Only source-enrichable fields should be present.
 */
export type ParsedEnrichmentData = Partial<
  Pick<
    ProviderSnapshot,
    | 'offers_ids'
    | 'contact_phone'
    | 'social_website'
    | 'social_instagram'
    | 'address_street'
    | 'address_zip'
    | 'address_city'
    | 'address_country'
    | 'provider_description'
    | 'opening_hours'
    | 'location_latitude'
    | 'location_longitude'
    | 'category_id'
  >
> & {
  menu_items?: MenuItem[];
};

/**
 * An enrichment candidate ready to be staged in the DB.
 */
export interface EnrichmentCandidate {
  provider_id: string;
  source: string;
  source_url: string;
  field_name: string;
  proposed_value: unknown;
  current_value: unknown;
  status?: 'pending' | 'approved' | 'rejected' | 'applied' | 'auto-applied';
  confidence_score?: number | null;
}

export type ConflictType = 'no-change' | 'additive' | 'conflict';

// ─── Conflict Detection ───────────────────────────────────────────────────────

function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (Array.isArray(value) && value.length === 0) return true;
  if (value === '') return true;
  return false;
}

function valuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    const sortedA = [...a].sort();
    const sortedB = [...b].sort();
    return sortedA.every((val, i) => val === sortedB[i]);
  }
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Detects whether a proposed value conflicts with the current value.
 *
 * Returns:
 * - 'no-change': values are identical (skip)
 * - 'additive': current is empty, proposed has value (safe to auto-apply)
 * - 'conflict': both have different non-empty values (requires admin review)
 */
export function detectConflict(currentValue: unknown, proposedValue: unknown): ConflictType {
  const currentEmpty = isEmptyValue(currentValue);
  const proposedEmpty = isEmptyValue(proposedValue);

  if (currentEmpty && proposedEmpty) return 'no-change';
  if (valuesEqual(currentValue, proposedValue)) return 'no-change';
  if (currentEmpty && !proposedEmpty) return 'additive';
  return 'conflict';
}

// ─── Candidate Building ───────────────────────────────────────────────────────

/**
 * Builds enrichment candidates by comparing a provider's current data
 * against parsed source data. Only source-enrichable fields (not admin-controlled)
 * are considered. Returns candidates only for fields that have changed.
 */
export function buildEnrichmentCandidates(
  provider: ProviderSnapshot,
  parsed: ParsedEnrichmentData,
  source: string,
  sourceUrl: string,
): EnrichmentCandidate[] {
  const candidates: EnrichmentCandidate[] = [];

  for (const fieldName of SOURCE_ENRICHABLE_FIELDS) {
    // Only process fields that are present in the parsed data
    if (!(fieldName in parsed)) continue;

    // Safety: skip if field is somehow admin-controlled
    if (isAdminField(fieldName)) continue;

    const currentValue = (provider as unknown as Record<string, unknown>)[fieldName] ?? null;
    const proposedValue = (parsed as unknown as Record<string, unknown>)[fieldName] ?? null;

    const conflict = detectConflict(currentValue, proposedValue);
    if (conflict === 'no-change') continue;

    candidates.push({
      provider_id: provider.provider_id,
      source,
      source_url: sourceUrl,
      field_name: fieldName,
      proposed_value: proposedValue,
      current_value: currentValue,
    });
  }

  return candidates;
}

// ─── Current state for a JoinHalal run ───────────────────────────────────────

export interface LocationCoords {
  location_id: string;
  location_latitude: number | null;
  location_longitude: number | null;
  is_primary: boolean | null;
}

/** A providers row with its locations embedded (`locations(...)` in the select). */
export type JoinHalalProviderRow = Omit<ProviderSnapshot, 'offers_ids'> & {
  locations?: LocationCoords[] | null;
};

/**
 * Builds the comparison snapshot. Coordinates come from the primary location,
 * because admin_update_provider writes them there and never to providers (#1254).
 */
export function joinHalalSnapshot(row: JoinHalalProviderRow): ProviderSnapshot {
  const { locations, ...provider } = row;
  const primary = locations?.find((l) => l.is_primary);
  return {
    ...provider,
    offers_ids: null,
    location_latitude: primary?.location_latitude ?? null,
    location_longitude: primary?.location_longitude ?? null,
  };
}

/**
 * True when the provider already has menu items, from a `food_menu(count)` embed.
 * A missing embed counts as "has a menu", so the replace-all menu write never
 * runs blind over an existing menu.
 */
export function hasStoredMenu(embed: { count: number }[] | null | undefined): boolean {
  return !Array.isArray(embed) || (embed[0]?.count ?? 0) > 0;
}

/**
 * A provider is Unchanged only when nothing was written or staged for it and
 * none of its writes failed; a failed write is counted as Failed instead.
 */
export function isUnchanged(changes: string[], writeFailed: boolean): boolean {
  return changes.length === 0 && !writeFailed;
}

/** Links whose platform the provider has no stored link for yet. */
export function missingDeliveryLinks<T extends { platform: string }>(
  found: T[],
  stored: { platform: string }[] | null | undefined,
): T[] {
  const have = new Set((stored ?? []).map((l) => l.platform));
  return found.filter((l) => !have.has(l.platform));
}

// ─── Dedup Logic ──────────────────────────────────────────────────────────────

/**
 * Determines whether an incoming candidate should be suppressed because
 * an existing pending candidate for the same provider+field+source exists.
 *
 * Only pending candidates block new submissions. Applied/rejected candidates
 * do not prevent new proposals.
 */
export function shouldDedup(
  existing: EnrichmentCandidate & { status: string },
  incoming: EnrichmentCandidate,
): boolean {
  if (existing.status !== 'pending') return false;
  return (
    existing.provider_id === incoming.provider_id &&
    existing.field_name === incoming.field_name &&
    existing.source === incoming.source
  );
}
