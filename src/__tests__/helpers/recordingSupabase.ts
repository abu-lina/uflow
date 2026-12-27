import type { SupabaseClient } from '@supabase/supabase-js';

export interface RecordedQuery {
  table: string;
  action: 'select' | 'insert' | 'update';
  values?: Record<string, unknown>;
  filters: Array<[string, unknown[]]>;
}

type Result = { data?: unknown; error?: { message: string; code?: string } | null };

/** Chainable fake: records every call and resolves via `onQuery` when awaited. */
export function recordingSupabase(onQuery: (q: RecordedQuery) => Result): SupabaseClient {
  const builder = (q: RecordedQuery): unknown =>
    new Proxy(
      {},
      {
        get(_t, prop: string) {
          if (prop === 'then') {
            return (resolve: (r: Result) => void) => {
              const r = onQuery(q);
              resolve({ data: r.data ?? null, error: r.error ?? null });
            };
          }
          if (prop === 'maybeSingle') {
            return () => {
              const r = onQuery(q);
              const rows = Array.isArray(r.data) ? r.data : r.data ? [r.data] : [];
              return Promise.resolve({ data: rows[0] ?? null, error: r.error ?? null });
            };
          }
          return (...args: unknown[]) => {
            q.filters.push([prop, args]);
            return builder(q);
          };
        },
      },
    );

  return {
    from: (table: string) => ({
      select: (...args: unknown[]) =>
        builder({ table, action: 'select', filters: [['select', args]] }),
      insert: (values: Record<string, unknown>) =>
        builder({ table, action: 'insert', values, filters: [] }),
      update: (values: Record<string, unknown>) =>
        builder({ table, action: 'update', values, filters: [] }),
    }),
  } as unknown as SupabaseClient;
}

export const hasFilter = (q: RecordedQuery, method: string, ...args: unknown[]) =>
  q.filters.some(([m, a]) => m === method && args.every((v, i) => a[i] === v));

type Row = Record<string, unknown>;

/** Split a PostgREST select on top-level commas (embeds keep their inner commas). */
function splitSelect(select: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of select) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** Keep only the columns a select string asks for, like PostgREST does, so a test fails when the select drops one. */
export function projectSelect(select: string, row: Row): Row {
  const out: Row = {};
  for (const token of splitSelect(select)) {
    const open = token.indexOf('(');
    if (open < 0) {
      if (token in row) out[token] = row[token];
      continue;
    }
    const name = token.slice(0, open).split('!')[0];
    const inner = token.slice(open + 1, -1);
    const value = row[name];
    out[name] = Array.isArray(value)
      ? value.map((v) => projectSelect(inner, v as Row))
      : value && typeof value === 'object'
        ? projectSelect(inner, value as Row)
        : value;
  }
  return out;
}

const pathValue = (row: Row, path: string): unknown =>
  path.split('.').reduce<unknown>((v, key) => {
    const obj = Array.isArray(v) ? v[0] : v;
    return obj && typeof obj === 'object' ? (obj as Row)[key] : undefined;
  }, row);

/**
 * Run a recorded select against fixture rows: eq and not-is filters (dotted paths act like an
 * !inner embed and drop the parent row), then the select projection. Throws on any other filter
 * so a test can't pass by silently ignoring one.
 */
export function runRecordedSelect(q: RecordedQuery, rows: Row[]): Row[] {
  let out = rows;
  let select = '*';
  for (const [method, args] of q.filters) {
    const [col, a1, a2] = args as [string, unknown, unknown];
    if (method === 'select') {
      select = String(col);
      continue;
    }
    if (['order', 'limit', 'returns'].includes(method)) continue;
    const isEq = method === 'eq';
    if (!isEq && !(method === 'not' && a1 === 'is')) {
      throw new Error(`runRecordedSelect: unsupported filter ${method}`);
    }
    // A dotted path filters an !inner embed: no embedded row means no parent row.
    if (col.includes('.')) out = out.filter((r) => pathValue(r, col.split('.')[0]) != null);
    out = out.filter((r) => (isEq ? pathValue(r, col) === a1 : (pathValue(r, col) ?? null) !== a2));
  }
  return select === '*' ? out : out.map((r) => projectSelect(select, r));
}
