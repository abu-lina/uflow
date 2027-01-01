import { normAddressValue } from '@/features/admin/utils/noMapPosition';

// The location fields the Locations editor edits (locationSchema in adminSchemas.ts).
const FIELDS = [
  'location_name',
  'address_street',
  'address_zip',
  'address_city',
  'address_country',
  'contact_phone',
  'is_primary',
] as const;

type DraftLocation = { location_id: string } & Partial<Record<(typeof FIELDS)[number], unknown>>;

/** What the Locations editor saves (#1370): its edits plus the server rows it loaded. */
export interface LocationsDraft<T extends DraftLocation = DraftLocation> {
  baseline: T[];
  locations: T[];
}

const isDraftList = (v: unknown): v is DraftLocation[] =>
  Array.isArray(v) && v.every((l) => !!l && typeof l === 'object' && 'location_id' in l);

/**
 * The locations to edit after restoring a Locations draft (#1370): a three-way merge of the current
 * server rows, the draft's baseline and the draft. Only fields the admin changed against the
 * baseline apply; every other field keeps the current server value. A location added in the draft
 * is added, one removed in the draft is dropped, one added on the server since is kept. An old-format
 * (array) or unreadable draft returns null: the server rows win.
 */
export function restoreLocationsDraft<S extends DraftLocation>(
  server: readonly S[],
  stored: string,
): DraftLocation[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch {
    return null;
  }
  const draft = parsed as Partial<LocationsDraft>;
  if (!draft || !isDraftList(draft.baseline) || !isDraftList(draft.locations)) return null;

  const baseById = new Map(draft.baseline.map((l) => [l.location_id, l]));
  const draftIds = new Set(draft.locations.map((l) => l.location_id));

  const merged: DraftLocation[] = [];
  for (const row of server) {
    const base = baseById.get(row.location_id);
    if (!base) {
      merged.push(row);
      continue;
    }
    const edit = draft.locations.find((l) => l.location_id === row.location_id);
    if (!edit) continue; // removed in the editor
    const out: DraftLocation = { ...row };
    for (const field of FIELDS) {
      if (normAddressValue(edit[field]) !== normAddressValue(base[field])) out[field] = edit[field];
    }
    merged.push(out);
  }
  const serverIds = new Set(server.map((l) => l.location_id));
  for (const edit of draft.locations) {
    if (!serverIds.has(edit.location_id) && !baseById.has(edit.location_id)) merged.push(edit);
  }
  return merged.filter((l) => draftIds.has(l.location_id) || !baseById.has(l.location_id));
}
