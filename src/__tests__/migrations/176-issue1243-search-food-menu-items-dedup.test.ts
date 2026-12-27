import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// #1243: the phone "Was?" dish suggestions (search_food_menu_items), executed against a real (WASM) Postgres.
// Loads 134 (search_prefix_query, simple indexes), the current search_providers_for_query from 139 (what the
// result list calls), then migration 176 under test.

const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE TYPE public.listing_type_enum AS ENUM ('food', 'store', 'ummah');
  CREATE TYPE public.review_status AS ENUM ('pending', 'approved', 'rejected', 'needs_revision', 'removed_by_owner');
  CREATE TABLE public.categories (
    category_id uuid PRIMARY KEY, name_de text, name_en text,
    description_de text, description_en text, category_images jsonb, applicable_section text
  );
  CREATE TABLE public.offers (offer_id uuid PRIMARY KEY, name_de text NOT NULL, name_en text, category_id uuid NOT NULL);
  CREATE TABLE public.needs (need_id uuid PRIMARY KEY, name_de text NOT NULL, name_en text, category_id uuid NOT NULL);
  CREATE TABLE public.providers (
    provider_id uuid PRIMARY KEY, provider_name text NOT NULL, category_id uuid, address_city text,
    review_status public.review_status DEFAULT 'pending', listing_type public.listing_type_enum,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE public.provider_offers (provider_id uuid NOT NULL, offer_id uuid NOT NULL);
  CREATE TABLE public.provider_needs (provider_id uuid NOT NULL, need_id uuid NOT NULL);
  CREATE TABLE public.provider_categories (provider_id uuid NOT NULL, category_id uuid NOT NULL);
  CREATE TABLE public.food_menu (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), provider_id uuid NOT NULL,
    name_de text NOT NULL, name_en text, description_de text, is_available boolean NOT NULL DEFAULT true,
    search_vector tsvector GENERATED ALWAYS AS (
      to_tsvector('german', coalesce(name_de, '') || ' ' || coalesce(name_en, '') || ' ' || coalesce(description_de, ''))
    ) STORED
  );
`;

const pid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(8, '0')}1243`;

// Menu names as the delivery platforms store them (menu numbers included).
const FIXTURE = `
  INSERT INTO public.providers (provider_id, provider_name, address_city, review_status, listing_type) VALUES
    ('${pid(1)}', 'Istanbul Grill', 'Stuttgart', 'approved', 'food'),
    ('${pid(2)}', 'Ali Imbiss', 'Stuttgart', 'approved', 'food'),
    ('${pid(3)}', 'Kebap Haus', 'Berlin', 'approved', 'food'),
    ('${pid(4)}', 'Burger Eck', 'Berlin', 'approved', 'food'),
    ('${pid(5)}', 'Burger Zwei', 'Berlin', 'approved', 'food'),
    ('${pid(6)}', 'Grill Sieben', 'Berlin', 'approved', 'food'),
    ('${pid(7)}', 'Döner Palace', 'Berlin', 'approved', 'food'),
    ('${pid(8)}', 'Pending Imbiss', 'Berlin', 'pending', 'food');
  INSERT INTO public.food_menu (provider_id, name_de, name_en, is_available) VALUES
    ('${pid(1)}', 'Döner', 'Doner', true),
    ('${pid(1)}', 'Döner Teller', NULL, true),
    ('${pid(2)}', '140. Döner', NULL, true),
    ('${pid(2)}', '141. Dürüm Döner', NULL, true),
    ('${pid(3)}', '12a) Döner', NULL, true),
    ('${pid(3)}', 'Döner', NULL, false),
    ('${pid(4)}', 'Double Cheese Combo', NULL, true),
    ('${pid(4)}', '4 Käse Pizza', NULL, true),
    ('${pid(4)}', '7Up', NULL, true),
    ('${pid(4)}', '1001 Nacht', NULL, true),
    ('${pid(4)}', '0.5 L Ayran', NULL, true),
    ('${pid(4)}', '1.5L Cola', NULL, true),
    ('${pid(4)}', '4-Käse-Pizza', NULL, true),
    ('${pid(4)}', '3-Gänge-Menü', NULL, true),
    ('${pid(4)}', '1:1 Burger', NULL, true),
    ('${pid(5)}', 'Double Cheese Combo', NULL, true),
    ('${pid(6)}', '7 - Döner', NULL, true),
    ('${pid(7)}', 'Lahmacun', NULL, true),
    ('${pid(8)}', 'Döner', NULL, true);
`;

const migrationDir = join(process.cwd(), 'supabase', 'migrations');
const readMigration = (suffix: string) => {
  const name = readdirSync(migrationDir).find((file) => file.endsWith(suffix));
  if (!name) throw new Error(`migration file matching ${suffix} not found`);
  return readFileSync(join(migrationDir, name), 'utf8');
};

const sql134 = readMigration('_plan_266_desktop_search_partial.sql');
const sql135 = readMigration('_plan_267_admin_all_status_scope.sql');
const sql139 = readMigration('_issue254_provider_categories.sql');
const sql176 = readMigration('_issue1243_search_food_menu_items_dedup.sql');

// One function out of an older migration whose other parts need tables this test does not model.
const between = (sql: string, start: string, end: string, label: string) => {
  const from = sql.indexOf(start);
  const to = sql.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`${label} not found`);
  return sql.slice(from, to);
};
// The result list's function (139) and the /food header dropdown's function as deployed (135).
const sql139ResultList = between(
  sql139,
  'CREATE OR REPLACE FUNCTION public.search_providers_for_query(',
  'GRANT EXECUTE ON FUNCTION public.search_providers_for_query',
  'search_providers_for_query in 139',
);
const sql135Dropdown = between(
  sql135,
  'DROP FUNCTION IF EXISTS public.search_scoped_suggestions(',
  'GRANT EXECUTE ON FUNCTION public.search_providers_for_query',
  'search_scoped_suggestions in 135',
);

type Suggestion = { name_de: string; name_en: string | null; provider_count: number };

let db: PGlite;

const suggestionsFor = async (q: string, limit = 10): Promise<Suggestion[]> =>
  (
    await db.query<Suggestion>('SELECT * FROM public.search_food_menu_items($1, $2)', [q, limit])
  ).rows.map((r) => ({ ...r, provider_count: Number(r.provider_count) }));

const names = async (q: string) => (await suggestionsFor(q)).map((s) => s.name_de);

// The /food header dropdown's MENU rows (SearchBar -> search_scoped_suggestions), nationwide.
const dropdownMenuRows = async (q: string) =>
  (
    await db.query<{ label: string; type: string }>(
      "SELECT * FROM public.search_scoped_suggestions($1, 'food', NULL, 10)",
      [q],
    )
  ).rows
    .filter((r) => r.type === 'menuItem')
    .map((r) => r.label);

// What the result list shows after picking a suggestion, nationwide (the suggestion has no city yet: #1255).
const resultListCount = async (q: string) =>
  Number(
    (
      await db.query<{ n: number }>(
        "SELECT count(*) AS n FROM public.search_providers_for_query($1, 'food', NULL, 'approved', 500)",
        [q],
      )
    ).rows[0].n,
  );

describe('migration 176: search_food_menu_items dedup (#1243)', () => {
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(SCHEMA);
    await db.exec(sql134);
    await db.exec(sql139ResultList);
    await db.exec(sql135Dropdown);
    await db.exec(FIXTURE);
    await db.exec(sql176);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it('re-applies cleanly (hand-applied on UAT and prod)', async () => {
    await expect(db.exec(sql176)).resolves.toBeDefined();
  });

  describe('AC1: one suggestion per dish, not variants with menu numbers', () => {
    it('typing "Döner" shows "Döner" once: "140. ", "12a) " and "7 - " menu numbers are stripped', async () => {
      expect(await names('Döner')).toEqual(['Döner', 'Döner Teller', 'Dürüm Döner']);
    });

    it.each([
      ['Pizza', ['4 Käse Pizza', '4-Käse-Pizza']],
      ['Gänge', ['3-Gänge-Menü']],
      ['7Up', ['7Up']],
      ['1001', ['1001 Nacht']],
      ['Ayran', ['0.5 L Ayran']],
      ['Cola', ['1.5L Cola']],
      ['Burger', ['1:1 Burger']],
    ])('keeps names that start with digits but are not menu numbers (%s)', async (q, expected) => {
      expect(await names(q)).toEqual(expected);
    });
  });

  describe('/food header dropdown (search_scoped_suggestions): one MENU row per dish', () => {
    it('"Döner" shows one "Döner" MENU row, no "140. " / "12a) " / "7 - " variants', async () => {
      expect(await dropdownMenuRows('Döner')).toEqual(['Döner', 'Döner Teller', 'Dürüm Döner']);
    });

    it('"Dö" shows the same dishes', async () => {
      expect(await dropdownMenuRows('Dö')).toEqual(['Döner', 'Döner Teller', 'Dürüm Döner']);
    });

    it('keeps names that start with digits but are not menu numbers', async () => {
      expect(await dropdownMenuRows('Pizza')).toEqual(['4 Käse Pizza', '4-Käse-Pizza']);
    });

    it('keeps its signature and return type', async () => {
      const { rows } = await db.query<{ args: string; result: string }>(
        "SELECT pg_get_function_arguments(oid) AS args, pg_get_function_result(oid) AS result FROM pg_proc WHERE proname = 'search_scoped_suggestions'",
      );
      expect(rows).toEqual([
        {
          args: "search_query text DEFAULT ''::text, section_filter text DEFAULT NULL::text, city_filter text DEFAULT NULL::text, result_limit integer DEFAULT 10, review_status_scope text DEFAULT 'approved'::text",
          result: 'TABLE(label text, type text)',
        },
      ]);
    });
  });

  describe('food_dish_name: the one place the menu-number rule lives', () => {
    it('is IMMUTABLE STRICT with search_path pg_catalog; anon, authenticated and service_role may execute, PUBLIC not', async () => {
      const { rows } = await db.query<{
        volatile: string;
        strict: boolean;
        config: string[];
        anon: boolean;
        auth: boolean;
        service: boolean;
        pub: boolean;
      }>(
        `SELECT provolatile AS volatile, proisstrict AS strict, proconfig AS config,
                has_function_privilege('anon', oid, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', oid, 'EXECUTE') AS auth,
                has_function_privilege('service_role', oid, 'EXECUTE') AS service,
                has_function_privilege('public', oid, 'EXECUTE') AS pub
           FROM pg_proc WHERE proname = 'food_dish_name'`,
      );
      expect(rows).toEqual([
        {
          volatile: 'i',
          strict: true,
          config: ['search_path=pg_catalog'],
          anon: true,
          auth: true,
          service: true,
          pub: false,
        },
      ]);
    });
  });

  describe('input limits', () => {
    it('returns at most 20 rows, however large limit_count is', async () => {
      await db.exec('BEGIN');
      try {
        await db.exec(
          `INSERT INTO public.food_menu (provider_id, name_de) SELECT '${pid(1)}', 'Testgericht ' || n FROM generate_series(1, 25) n`,
        );
        expect(await suggestionsFor('Testgericht', 100000)).toHaveLength(20);
      } finally {
        await db.exec('ROLLBACK');
      }
    });
  });

  describe('AC2: only suggestions that match what was typed', () => {
    it('typing "Dö" does not suggest "Double Cheese Combo"', async () => {
      const result = await names('Dö');
      expect(result).not.toContain('Double Cheese Combo');
      expect(result).toEqual(['Döner', 'Döner Teller', 'Dürüm Döner']);
    });
  });

  describe('AC3: the count matches the result list for that dish', () => {
    it('"Döner" counts every restaurant the result list shows for "Döner"', async () => {
      const doner = (await suggestionsFor('Döner')).find((s) => s.name_de === 'Döner');
      // Istanbul Grill, Ali Imbiss, Kebap Haus, Grill Sieben (menu) and Döner Palace (name). Not pending, not unavailable.
      expect(doner?.provider_count).toBe(5);
      expect(doner?.provider_count).toBe(await resultListCount('Döner'));
    });

    it('every suggestion count equals the result list count for its name', async () => {
      for (const s of await suggestionsFor('Dö')) {
        expect(s.provider_count, s.name_de).toBe(await resultListCount(s.name_de));
      }
    });

    it('runs the count once per returned row, never more than limit_count', async () => {
      // pg_stat_xact_user_functions sums the whole transaction, so measure each call as a delta.
      const resultListCalls = async () =>
        Number(
          (
            await db.query<{ calls: number }>(
              "SELECT coalesce(sum(calls), 0) AS calls FROM pg_stat_xact_user_functions WHERE funcname = 'search_providers_for_query'",
            )
          ).rows[0].calls,
        );
      const callsFor = async (q: string, limit: number) => {
        const before = await resultListCalls();
        const rows = await suggestionsFor(q, limit);
        return { rows: rows.length, calls: (await resultListCalls()) - before };
      };

      await db.exec('BEGIN');
      try {
        await db.exec("SET LOCAL track_functions = 'all'");
        // "Dö" matches 3 dishes here; limit 1 and 2 must not count the ones cut off.
        expect(await callsFor('Döner', 10)).toEqual({ rows: 3, calls: 3 });
        expect(await callsFor('Dö', 2)).toEqual({ rows: 2, calls: 2 });
        expect(await callsFor('Dö', 1)).toEqual({ rows: 1, calls: 1 });
        expect(await callsFor('Dö', 0)).toEqual({ rows: 0, calls: 0 });
      } finally {
        await db.exec('ROLLBACK');
      }
    });
  });

  describe('signature, security and grants unchanged', () => {
    it('keeps the signature and return type the app calls', async () => {
      const { rows } = await db.query<{ args: string; result: string }>(
        "SELECT pg_get_function_arguments(oid) AS args, pg_get_function_result(oid) AS result FROM pg_proc WHERE proname = 'search_food_menu_items'",
      );
      expect(rows).toEqual([
        {
          args: "search_query text DEFAULT ''::text, limit_count integer DEFAULT 10",
          result: 'TABLE(name_de text, name_en text, provider_count bigint)',
        },
      ]);
    });

    it('is SECURITY INVOKER with a fixed search_path, executable by anon and authenticated', async () => {
      const { rows } = await db.query<{
        definer: boolean;
        config: string[];
        anon: boolean;
        auth: boolean;
      }>(
        `SELECT prosecdef AS definer, proconfig AS config,
                has_function_privilege('anon', oid, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', oid, 'EXECUTE') AS auth
           FROM pg_proc WHERE proname = 'search_food_menu_items'`,
      );
      expect(rows[0]).toEqual({
        definer: false,
        config: ['search_path=public'],
        anon: true,
        auth: true,
      });
    });

    it('PUBLIC cannot execute it (only the explicit grants)', async () => {
      const { rows } = await db.query<{ pub: boolean }>(
        "SELECT has_function_privilege('public', oid, 'EXECUTE') AS pub FROM pg_proc WHERE proname = 'search_food_menu_items'",
      );
      expect(rows[0].pub).toBe(false);
    });
  });

  // Last: before the cap, this input exhausts the stack and takes the PGlite backend down with it.
  it('a very long query returns rows instead of an error', async () => {
    const result = await suggestionsFor('Döner '.repeat(20000));
    expect(result.map((s) => s.name_de)).toContain('Döner');
    expect(await dropdownMenuRows('Döner '.repeat(20000))).toContain('Döner');
  });
});
