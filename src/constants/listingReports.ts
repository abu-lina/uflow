// Same lists as report_listing in supabase/migrations/182_issue1312_listing_reports.sql; change both together.
export const REPORT_LISTING_TYPES = ['provider', 'community_service'] as const;
export type ReportListingType = (typeof REPORT_LISTING_TYPES)[number];

export const REPORT_REASON_GROUPS = [
  { key: 'halal', reasons: ['halal_alcohol', 'halal_pork', 'halal_gambling'] },
  { key: 'rules', reasons: ['fake_or_scam', 'haram_or_offensive'] },
  { key: 'other', reasons: ['wrong_info', 'other'] },
] as const;
export type ReportReason = (typeof REPORT_REASON_GROUPS)[number]['reasons'][number];
export const REPORT_REASONS: readonly ReportReason[] = REPORT_REASON_GROUPS.flatMap(
  (g) => g.reasons,
);

export const REPORT_NOTE_MAX = 500;
/** report_listing answers 'limit' to the next report after this many in a rolling 24 h. */
export const REPORT_DAILY_MAX = 5;

/** Characters as Postgres char_length counts them (code points), so an emoji counts once. */
export const noteLength = (note: string | null) => (note ? Array.from(note).length : 0);
