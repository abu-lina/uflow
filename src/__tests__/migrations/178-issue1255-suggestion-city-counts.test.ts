import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// #1255: the phone "Was?" suggestion counts (search_food_concepts, search_food_categories,
// search_food_menu_items) ignored the chosen city ("Türkisch, 34 Restaurants" with Stuttgart, 10 in the list).
// Loads 134, the result list from 139, 135, 176, 177 and the migration under test.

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

const pid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(8, '0')}1255`;
const turkish = '00000000-0000-0000-0000-0000000c1255';
const grill = '00000000-0000-0000-0000-0000000d1255';
const offer = '00000000-0000-0000-0000-0000000a1255';

// 3 Stuttgart and 2 Berlin restaurants for each kind of suggestion; plus rows that must never count.
const FIXTURE = `
  INSERT INTO public.categories (category_id, name_de, applicable_section) VALUES
    ('${turkish}', 'Türkisch', 'food'), ('${grill}', 'Grill', 'food');
  INSERT INTO public.offers (offer_id, name_de, category_id) VALUES ('${offer}', 'Lahmacun', '${turkish}');
  INSERT INTO public.providers (provider_id, provider_name, category_id, address_city, review_status, listing_type) VALUES
    ('${pid(1)}', 'Anadolu', '${turkish}', 'Stuttgart', 'approved', 'food'),
    ('${pid(2)}', 'Bosporus', '${turkish}', 'Stuttgart', 'approved', 'food'),
    ('${pid(3)}', 'Feuerstelle', '${grill}', 'Stuttgart', 'approved', 'food'),
    ('${pid(4)}', 'Kreuzberg Eck', '${turkish}', 'Berlin', 'approved', 'food'),
    ('${pid(5)}', 'Spree Imbiss', '${turkish}', 'Berlin', 'approved', 'food'),
    ('${pid(6)}', 'Wartet Noch', '${turkish}', 'Stuttgart', 'pending', 'food'),
    ('${pid(7)}', 'Laden', '${turkish}', 'Stuttgart', 'approved', 'store'),
    ('${pid(8)}', 'Stuttgarter Hof', '${turkish}', 'Stuttgart-Vaihingen', 'approved', 'food');
  -- the junction holds the primary and secondaries (139); 3 is Türkisch only as a secondary
  INSERT INTO public.provider_categories VALUES
    ('${pid(1)}', '${turkish}'), ('${pid(2)}', '${turkish}'), ('${pid(3)}', '${grill}'), ('${pid(3)}', '${turkish}'),
    ('${pid(4)}', '${turkish}'), ('${pid(5)}', '${turkish}'), ('${pid(6)}', '${turkish}'),
    ('${pid(7)}', '${turkish}'), ('${pid(8)}', '${turkish}');
  -- offer "Lahmacun": linked to 1, 4, 6; 2 and 5 have it on the menu; 3 has "Lahmacun Teller"
  INSERT INTO public.provider_offers VALUES ('${pid(1)}', '${offer}'), ('${pid(4)}', '${offer}'), ('${pid(6)}', '${offer}');
  INSERT INTO public.food_menu (provider_id, name_de) VALUES
    ('${pid(2)}', 'Lahmacun'), ('${pid(5)}', 'Lahmacun'), ('${pid(3)}', 'Lahmacun Teller'),
    ('${pid(1)}', 'Adana Kebap'), ('${pid(2)}', 'Adana Kebap'), ('${pid(3)}', 'Adana Kebap'),
    ('${pid(4)}', 'Adana Kebap'), ('${pid(5)}', 'Adana Kebap'), ('${pid(6)}', 'Adana Kebap'),
    ('${pid(4)}', 'Berliner Pide'), ('${pid(8)}', 'Adana Kebap');
`;

const migrationDir = join(process.cwd(), 'supabase', 'migrations');
const readMigration = (suffix: string) => {
  const name = readdirSync(migrationDir).find((file) => file.endsWith(suffix));
  if (!name) throw new Error(`migration file matching ${suffix} not found`);
  return readFileSync(join(migrationDir, name), 'utf8');
};
const between = (sql: string, start: string, end: string, label: string) => {
  const from = sql.indexOf(start);
  const to = sql.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`${label} not found`);
  return sql.slice(from, to);
};

const sql134 = readMigration('_plan_266_desktop_search_partial.sql');
const sql135 = readMigration('_plan_267_admin_all_status_scope.sql');
const sql139 = readMigration('_issue254_provider_categories.sql');
const sql176 = readMigration('_issue1243_search_food_menu_items_dedup.sql');
const sql177 = readMigration('_issue1322_search_food_menu_items_speed.sql');
const sql178 = readMigration('_issue1255_suggestion_city_counts.sql');

type Row = { name_de: string; provider_count: number; category_id?: string };

let db: PGlite;

const call = async (fn: string, q: string, city: string | null, limit = 10): Promise<Row[]> =>
  (await db.query<Row>(`SELECT * FROM public.${fn}($1, $2, $3)`, [q, limit, city])).rows.map(
    (r) => ({ ...r, provider_count: Number(r.provider_count) }),
  );
const countOf = (rows: Row[], name: string) => rows.find((r) => r.name_de === name)?.provider_count;

// Picking a dish runs the text search (searchProviders -> search_providers_for_query with the city).
const textResultCount = async (q: string, city: string | null) =>
  Number(
    (
      await db.query<{ n: number }>(
        "SELECT count(*) AS n FROM public.search_providers_for_query($1, 'food', $2, 'approved', 500)",
        [q, city],
      )
    ).rows[0].n,
  );
// Picking a category filters providers like searchProviders does: approved food, junction match, address_city equal.
const categoryResultCount = async (categoryId: string, city: string | null) =>
  Number(
    (
      await db.query<{ n: number }>(
        `SELECT count(DISTINCT p.provider_id) AS n FROM public.providers p
           JOIN public.provider_categories pc ON pc.provider_id = p.provider_id
          WHERE pc.category_id = $1 AND p.review_status = 'approved' AND p.listing_type = 'food'
            AND ($2::text IS NULL OR p.address_city = $2)`,
        [categoryId, city],
      )
    ).rows[0].n,
  );

describe('migration 178: suggestion counts use the chosen city (#1255)', () => {
  let before: { concepts: Row[]; categories: Row[]; dishes: Row[] };

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(SCHEMA);
    await db.exec(sql134);
    await db.exec(
      between(
        sql139,
        'CREATE OR REPLACE FUNCTION public.search_providers_for_query(',
        'GRANT EXECUTE ON FUNCTION public.search_providers_for_query',
        '139',
      ),
    );
    await db.exec(
      between(
        sql135,
        'DROP FUNCTION IF EXISTS public.search_scoped_suggestions(',
        'GRANT EXECUTE ON FUNCTION public.search_providers_for_query',
        '135',
      ),
    );
    await db.exec(FIXTURE);
    await db.exec(sql176);
    await db.exec(sql177);
    const old = async (fn: string, q: string) =>
      (await db.query<Row>(`SELECT * FROM public.${fn}($1, 10)`, [q])).rows.map((r) => ({
        ...r,
        provider_count: Number(r.provider_count),
      }));
    before = {
      concepts: await old('search_food_concepts', 'Lahm'),
      categories: await old('search_food_categories', ''),
      dishes: await old('search_food_menu_items', 'Adana'),
    };
    await db.exec(sql178);
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it('re-applies cleanly (hand-applied on UAT and prod)', async () => {
    await expect(db.exec(sql178)).resolves.toBeDefined();
  });

  describe('AC1: with a city chosen, each suggestion counts the places in that city', () => {
    it('category "Türkisch" counts 3 in Stuttgart and 2 in Berlin', async () => {
      expect(countOf(await call('search_food_categories', '', 'Stuttgart'), 'Türkisch')).toBe(3);
      expect(countOf(await call('search_food_categories', 'Türk', 'Berlin'), 'Türkisch')).toBe(2);
    });

    it('dish "Adana Kebap" counts 3 in Stuttgart and 2 in Berlin', async () => {
      expect(
        countOf(await call('search_food_menu_items', 'Adana', 'Stuttgart'), 'Adana Kebap'),
      ).toBe(3);
      expect(countOf(await call('search_food_menu_items', 'Adana', 'Berlin'), 'Adana Kebap')).toBe(
        2,
      );
    });

    it('offer "Lahmacun" counts 3 in Stuttgart and 2 in Berlin', async () => {
      expect(countOf(await call('search_food_concepts', 'Lahm', 'Stuttgart'), 'Lahmacun')).toBe(3);
      expect(countOf(await call('search_food_concepts', 'Lahm', 'Berlin'), 'Lahmacun')).toBe(2);
    });

    it('suggests only dishes served in the chosen city', async () => {
      const names = (await call('search_food_menu_items', 'Berliner', 'Stuttgart')).map(
        (r) => r.name_de,
      );
      expect(names).not.toContain('Berliner Pide');
    });
  });

  describe('AC2: picking a suggestion shows that many places in the result list', () => {
    it('every dish and offer count equals the text result list for its name in that city', async () => {
      for (const city of ['Stuttgart', 'Berlin']) {
        for (const q of ['Adana', 'Lahm', 'Lahmacun']) {
          for (const fn of ['search_food_menu_items', 'search_food_concepts']) {
            for (const row of await call(fn, q, city)) {
              expect(row.provider_count, `${fn} ${row.name_de} ${city}`).toBe(
                await textResultCount(row.name_de, city),
              );
            }
          }
        }
      }
    });

    it('every category count equals the category result list in that city', async () => {
      for (const city of ['Stuttgart', 'Berlin']) {
        for (const row of await call('search_food_categories', '', city)) {
          expect(row.provider_count, `${row.name_de} ${city}`).toBe(
            await categoryResultCount(row.category_id!, city),
          );
        }
      }
    });

    // Guards carried over from 177, whose counting rule now lives in food_query_provider_count.
    it('counts without running the full result-list search (#1322 speed)', async () => {
      await db.exec('BEGIN');
      try {
        await db.exec("SET LOCAL track_functions = 'all'");
        await call('search_food_menu_items', 'Adana', 'Stuttgart');
        await call('search_food_concepts', 'Lahm', 'Stuttgart');
        const { rows } = await db.query<{ calls: number }>(
          "SELECT coalesce(sum(calls), 0) AS calls FROM pg_stat_xact_user_functions WHERE funcname = 'search_providers_for_query'",
        );
        expect(Number(rows[0].calls)).toBe(0);
      } finally {
        await db.exec('ROLLBACK');
      }
    });

    it('stops counting at 500 in a city, where the result list stops', async () => {
      await db.exec('BEGIN');
      try {
        await db.exec(`
          INSERT INTO public.providers (provider_id, provider_name, address_city, review_status, listing_type)
            SELECT ('00000000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, 'Imbiss ' || n, 'Stuttgart', 'approved', 'food'
            FROM generate_series(1, 510) n;
          INSERT INTO public.food_menu (provider_id, name_de)
            SELECT ('00000000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, 'Pide'
            FROM generate_series(1, 510) n;
        `);
        expect(countOf(await call('search_food_menu_items', 'Pide', 'Stuttgart'), 'Pide')).toBe(
          500,
        );
        expect(await textResultCount('Pide', 'Stuttgart')).toBe(500);
      } finally {
        await db.exec('ROLLBACK');
      }
    });

    it('mirrors the newest result list: a later search_providers_for_query must update the count too', () => {
      const definers = readdirSync(migrationDir)
        .filter((file) => file.endsWith('.sql'))
        .filter((file) =>
          readFileSync(join(migrationDir, file), 'utf8').includes(
            'CREATE OR REPLACE FUNCTION public.search_providers_for_query(',
          ),
        )
        .sort();
      expect(definers.at(-1)).toBe('139_issue254_provider_categories.sql');
    });
  });

  describe('AC3: without a city the counts are for everywhere, as today', () => {
    it('dish suggestions are unchanged without a city (null or empty)', async () => {
      for (const city of [null, '']) {
        expect(await call('search_food_menu_items', 'Adana', city)).toEqual(before.dishes);
      }
    });

    it('without a city, offer and category counts are the nationwide result list (they disagreed with it before)', async () => {
      expect(countOf(before.concepts, 'Lahmacun')).toBe(2); // linked offers only
      for (const city of [null, '']) {
        expect(countOf(await call('search_food_concepts', 'Lahm', city), 'Lahmacun')).toBe(
          await textResultCount('Lahmacun', null),
        );
        expect(countOf(await call('search_food_categories', '', city), 'Türkisch')).toBe(
          await categoryResultCount(turkish, null),
        );
      }
      expect(await textResultCount('Lahmacun', null)).toBe(5);
      expect(await categoryResultCount(turkish, null)).toBe(6);
    });

    it('a call with only the old two arguments still works and counts everywhere', async () => {
      const old = async (fn: string, q: string) =>
        (await db.query<Row>(`SELECT * FROM public.${fn}($1, 10)`, [q])).rows.map((r) => ({
          ...r,
          provider_count: Number(r.provider_count),
        }));
      expect(await old('search_food_menu_items', 'Adana')).toEqual(before.dishes);
      expect(await old('search_food_concepts', 'Lahm')).toEqual(
        await call('search_food_concepts', 'Lahm', null),
      );
      expect(await old('search_food_categories', '')).toEqual(
        await call('search_food_categories', '', null),
      );
      expect(before.categories.map((r) => r.name_de).sort()).toEqual(['Grill', 'Türkisch']);
    });
  });

  describe('caps: a public endpoint does bounded work', () => {
    it('search_food_concepts returns at most 20 rows for limit_count = 100000', async () => {
      await db.exec('BEGIN');
      try {
        await db.exec(`
          INSERT INTO public.offers (offer_id, name_de, category_id)
            SELECT ('00000000-0000-0000-0002-' || lpad(n::text, 12, '0'))::uuid, 'Kebap ' || n, '${turkish}'
            FROM generate_series(1, 25) n;
          INSERT INTO public.provider_offers (provider_id, offer_id)
            SELECT '${pid(1)}', ('00000000-0000-0000-0002-' || lpad(n::text, 12, '0'))::uuid
            FROM generate_series(1, 25) n;
        `);
        expect(await call('search_food_concepts', 'Kebap', null, 100000)).toHaveLength(20);
      } finally {
        await db.exec('ROLLBACK');
      }
    });

    it('a 20,000-word query is cut to 100 characters instead of overflowing the stack', async () => {
      const huge = Array.from({ length: 20000 }, (_, i) => `w${i}`).join(' ');
      for (const fn of [
        'search_food_concepts',
        'search_food_categories',
        'search_food_menu_items',
      ]) {
        await expect(call(fn, huge, 'Stuttgart'), fn).resolves.toBeDefined();
      }
      const { rows } = await db.query<{ n: number }>(
        'SELECT public.food_query_provider_count($1, NULL) AS n',
        [huge],
      );
      expect(Number(rows[0].n)).toBe(0);
    });
  });

  describe('AC4: one signature each, same return type, grants', () => {
    it('each function has exactly one signature, with city_filter last', async () => {
      const { rows } = await db.query<{ name: string; args: string }>(
        `SELECT proname AS name, pg_get_function_arguments(oid) AS args FROM pg_proc
          WHERE proname IN ('search_food_concepts', 'search_food_categories', 'search_food_menu_items')
          ORDER BY proname`,
      );
      expect(rows).toEqual([
        {
          name: 'search_food_categories',
          args: "search_query text DEFAULT ''::text, limit_count integer DEFAULT 8, city_filter text DEFAULT NULL::text",
        },
        {
          name: 'search_food_concepts',
          args: "search_query text DEFAULT ''::text, limit_count integer DEFAULT 10, city_filter text DEFAULT NULL::text",
        },
        {
          name: 'search_food_menu_items',
          args: "search_query text DEFAULT ''::text, limit_count integer DEFAULT 10, city_filter text DEFAULT NULL::text",
        },
      ]);
    });

    it('keeps the return types the app reads', async () => {
      const { rows } = await db.query<{ name: string; result: string }>(
        `SELECT proname AS name, pg_get_function_result(oid) AS result FROM pg_proc
          WHERE proname IN ('search_food_concepts', 'search_food_categories', 'search_food_menu_items')
          ORDER BY proname`,
      );
      expect(rows.map((r) => r.result)).toEqual([
        'TABLE(category_id uuid, name_de text, name_en text, description_de text, description_en text, category_images text, provider_count bigint)',
        'TABLE(offer_id uuid, name_de text, name_en text, provider_count bigint)',
        'TABLE(name_de text, name_en text, provider_count bigint)',
      ]);
    });

    it('every function the migration creates is SECURITY INVOKER with a fixed search_path; anon and authenticated may execute, PUBLIC not', async () => {
      const created = Array.from(
        sql178.matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)\(/g),
        (m) => m[1],
      );
      expect(created).toEqual(
        expect.arrayContaining([
          'search_food_concepts',
          'search_food_categories',
          'search_food_menu_items',
        ]),
      );
      const { rows } = await db.query(
        `SELECT proname AS name, prosecdef AS definer, proconfig AS config,
                has_function_privilege('anon', oid, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', oid, 'EXECUTE') AS auth,
                has_function_privilege('public', oid, 'EXECUTE') AS pub
           FROM pg_proc WHERE proname = ANY($1) ORDER BY proname`,
        [created],
      );
      expect(rows).toEqual(
        Array.from(new Set(created))
          .sort()
          .map((name) => ({
            name,
            definer: false,
            config: ['search_path=public'],
            anon: true,
            auth: true,
            pub: false,
          })),
      );
    });
  });
});
