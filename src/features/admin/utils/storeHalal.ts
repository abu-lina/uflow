/**
 * #1319: store halal questions (store_providers columns, migration 180). Which ones apply to a
 * store comes from the database (store_halal_questions); this list only names the columns.
 */
export const STORE_HALAL_QUESTIONS = [
  'no_riba',
  'no_gambling_products',
  'no_adult_products',
  'no_alcohol_tobacco',
  'halal_meat_only',
  'no_pork_products',
  'no_pork_alcohol_ingredients',
  'modest_clothing',
] as const;

export type StoreHalalQuestion = (typeof STORE_HALAL_QUESTIONS)[number];

/** true = yes, false = no, null = unanswered. An absent key means "leave the stored value". */
export type StoreHalalAnswers = Partial<Record<StoreHalalQuestion, boolean | null>>;

export interface UnmetAnswers {
  denied: string[];
  unanswered: string[];
}

/** Same rule as store_halal_unmet_answers: any applicable answer that isn't true blocks approval. */
export function storeHalalUnmet(
  questions: readonly string[],
  answers: Record<string, unknown> | null | undefined,
): UnmetAnswers {
  const denied = questions.filter((q) => answers?.[q] === false);
  const unanswered = questions.filter((q) => answers?.[q] == null);
  return { denied, unanswered };
}

const HALAL_GATE = /HALAL_GATE: denied=\[([a-z_,]*)\], unanswered=\[([a-z_,]*)\]/;

/** Reads the column names out of the RPC's "HALAL_GATE: denied=[..], unanswered=[..]" message. */
export function parseHalalGate(message: string): UnmetAnswers | null {
  const match = HALAL_GATE.exec(message);
  if (!match) return null;
  const split = (s: string) => (s ? s.split(',') : []);
  return { denied: split(match[1]), unanswered: split(match[2]) };
}
