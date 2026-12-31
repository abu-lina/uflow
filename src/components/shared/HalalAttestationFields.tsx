'use client';

import { useLanguage } from '@/providers/LanguageProvider';
import { cn } from '@/lib/utils';

export type HalalAttestationField = 'no_alcohol' | 'no_pork' | 'no_gambling';

/**
 * Tri-state answer for one halal attestation question (#415):
 *   true  = "yes"      -> attested
 *   false = "no"       -> submitter declares non-compliance
 *   null  = "not sure" -> unknown, needs verification
 */
export type HalalAttestationAnswer = boolean | null;

export type HalalAttestationValues = Record<
  HalalAttestationField,
  HalalAttestationAnswer | undefined
>;

export interface HalalAttestationFieldDef<K extends string> {
  key: K;
  labelKey: string;
  descKey?: string;
}

interface HalalAttestationFieldsProps<K extends string = HalalAttestationField> {
  values: Partial<Record<K, HalalAttestationAnswer | undefined>>;
  onChange: (field: K, value: HalalAttestationAnswer) => void;
  /** #1319: another question list (store questions); defaults to the three food questions. */
  fields?: HalalAttestationFieldDef<K>[];
  /** #1319: label of the null option; defaults to "not sure". */
  nullLabelKey?: string;
  /** #1319: also show invalidFields visibly (red card border). Off by default, so food is unchanged. */
  markInvalid?: boolean;
  /**
   * 'oath' — owner flow: the submitter swears on their own business, so only
   *   yes/no are honest answers; "not sure" is not offered (owners never
   *   write NULL).
   * 'neutral' — recommend, import, and admin surfaces: the answerer reports
   *   on someone else's business, so "not sure" (NULL) is a legitimate answer.
   * Defaults to 'neutral'.
   */
  variant?: 'oath' | 'neutral';
  /**
   * Issue 548: fields the server-side halal gate flagged (denied or unanswered).
   * Their radiogroups get aria-invalid so the admin sees the fix target.
   */
  invalidFields?: K[];
}

const FIELDS: HalalAttestationFieldDef<HalalAttestationField>[] = [
  {
    key: 'no_alcohol',
    labelKey: 'halal.attestation.noAlcohol.label',
    descKey: 'halal.attestation.noAlcohol.desc',
  },
  {
    key: 'no_pork',
    labelKey: 'halal.attestation.noPork.label',
    descKey: 'halal.attestation.noPork.desc',
  },
  {
    key: 'no_gambling',
    labelKey: 'halal.attestation.noGambling.label',
    descKey: 'halal.attestation.noGambling.desc',
  },
];

const OPTIONS: Array<{ value: HalalAttestationAnswer; labelKey: string }> = [
  { value: true, labelKey: 'halal.attestation.answer.yes' },
  { value: false, labelKey: 'halal.attestation.answer.no' },
  { value: null, labelKey: 'halal.attestation.answer.notSure' },
];

/**
 * Shared tri-state halal attestation questions (#415).
 * Used by the owner create wizard (create/halal, variant="oath") and the
 * recommend/import/admin flows (variant="neutral") so both flows ask and
 * store the same answers (yes/no/not sure -> true/false/NULL).
 */
export function HalalAttestationFields<K extends string = HalalAttestationField>({
  values,
  onChange,
  fields = FIELDS as unknown as HalalAttestationFieldDef<K>[],
  nullLabelKey,
  markInvalid = false,
  variant = 'neutral',
  invalidFields = [],
}: HalalAttestationFieldsProps<K>) {
  const { t } = useLanguage();
  const options = (variant === 'oath' ? OPTIONS.filter((o) => o.value !== null) : OPTIONS).map(
    (o) => (o.value === null && nullLabelKey ? { ...o, labelKey: nullLabelKey } : o),
  );

  return (
    <div className="flex flex-col gap-3">
      {/* #1319: id = anchor for links to one question (e.g. /edit's "Open Halal check"). */}
      {fields.map((item) => (
        <div
          key={item.key}
          className={cn(
            'flex flex-col gap-3 rounded-2xl border-2 bg-white px-4 py-4',
            markInvalid && invalidFields.includes(item.key) ? 'border-red-300' : 'border-neutral',
          )}
          id={`halal-q-${item.key}`}
        >
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-semibold text-content-heading">{t(item.labelKey)}</span>
            {item.descKey && (
              <span className="text-xs leading-relaxed text-content-muted">{t(item.descKey)}</span>
            )}
          </div>
          <div
            aria-invalid={invalidFields.includes(item.key) || undefined}
            aria-label={t(item.labelKey)}
            className="flex gap-2"
            role="radiogroup"
          >
            {options.map((opt) => {
              const selected = values[item.key] === opt.value;
              return (
                <button
                  key={opt.labelKey}
                  aria-checked={selected}
                  className={cn(
                    'flex-1 rounded-full border px-3 py-2 text-xs font-semibold transition-colors',
                    selected
                      ? 'border-primary bg-primary/5 text-primary'
                      : 'border-neutral bg-white text-content-muted hover:border-content-muted',
                  )}
                  role="radio"
                  type="button"
                  onClick={() => onChange(item.key, opt.value)}
                >
                  {t(opt.labelKey)}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
