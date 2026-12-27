import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// #1322: the phone "Was?" dish suggestions (search_food_menu_items) must count without running the
// result list's full search once per dish (1.46 s on prod), and the counts must still equal the result list.
// Loads 134, the result list from 139, the dropdown from 135, then 176 and the migration under test.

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

const pid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(8, '0')}1322`;
const cat = '00000000-0000-0000-0000-0000000c1322';
const offer = '00000000-0000-0000-0000-0000000a1322';
const need = '00000000-0000-0000-0000-0000000b1322';

// Restaurants reach the "Döner" result list five different ways; some must not count.
const FIXTURE = `
  INSERT INTO public.categories (category_id, name_de) VALUES ('${cat}', 'Döner & Kebap');
  INSERT INTO public.offers (offer_id, name_de, category_id) VALUES ('${offer}', 'Döner Box', '${cat}');
  INSERT INTO public.needs (need_id, name_de, category_id) VALUES ('${need}', 'Dönerspieß', '${cat}');
  INSERT INTO public.providers (provider_id, provider_name, address_city, review_status, listing_type) VALUES
    ('${pid(1)}', 'Istanbul Grill', 'Stuttgart', 'approved', 'food'),
    ('${pid(2)}', 'Ali Imbiss', 'Stuttgart', 'approved', 'food'),
    ('${pid(3)}', 'Kebap Haus', 'Berlin', 'approved', 'food'),
    ('${pid(4)}', 'Döner Palace', 'Berlin', 'approved', 'food'),
    ('${pid(5)}', 'Offer Imbiss', 'Berlin', 'approved', 'food'),
    ('${pid(6)}', 'Need Imbiss', 'Berlin', 'approved', 'food'),
    ('${pid(7)}', 'Category Imbiss', 'Berlin', 'approved', 'food'),
    ('${pid(8)}', 'English Menu Imbiss', 'Berlin', 'approved', 'food'),
    ('${pid(9)}', 'Pending Imbiss', 'Berlin', 'pending', 'food'),
    ('${pid(10)}', 'Döner Shop', 'Berlin', 'approved', 'store'),
    ('${pid(11)}', 'Unavailable Imbiss', 'Berlin', 'approved', 'food');
  INSERT INTO public.provider_offers VALUES ('${pid(5)}', '${offer}'), ('${pid(9)}', '${offer}');
  INSERT INTO public.provider_needs VALUES ('${pid(6)}', '${need}');
  INSERT INTO public.provider_categories VALUES ('${pid(7)}', '${cat}');
  INSERT INTO public.food_menu (provider_id, name_de, name_en, is_available) VALUES
    ('${pid(1)}', 'Döner', 'Doner', true),
    ('${pid(1)}', 'Döner Teller', NULL, true),
    ('${pid(2)}', '140. Döner', NULL, true),
    ('${pid(2)}', '141. Dürüm Döner', NULL, true),
    ('${pid(3)}', '12a) Döner', NULL, true),
    ('${pid(8)}', 'Drehspieß', 'Döner', true),
    ('${pid(9)}', 'Döner', NULL, true),
    ('${pid(10)}', 'Döner', NULL, true),
    ('${pid(11)}', 'Döner', NULL, false);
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

type Suggestion = { name_de: string; name_en: string | null; provider_count: number };

let db: PGlite;

const suggestionsFor = async (q: string, limit = 10): Promise<Suggestion[]> =>
  (
    await db.query<Suggestion>('SELECT * FROM public.search_food_menu_items($1, $2)', [q, limit])
  ).rows.map((r) => ({ ...r, provider_count: Number(r.provider_count) }));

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

describe('migration 177: search_food_menu_items speed (#1322)', () => {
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
  }, 60_000);

  afterAll(async () => {
    await db?.close();
  });

  it('re-applies cleanly (hand-applied on UAT and prod)', async () => {
    await expect(db.exec(sql177)).resolves.toBeDefined();
  });

  describe('AC1: suggestions come back fast', () => {
    it('counts without running the full result-list search once per dish', async () => {
      await db.exec('BEGIN');
      try {
        await db.exec("SET LOCAL track_functions = 'all'");
        expect(await suggestionsFor('Dö')).toHaveLength(4);
        const { rows } = await db.query<{ calls: number }>(
          "SELECT coalesce(sum(calls), 0) AS calls FROM pg_stat_xact_user_functions WHERE funcname = 'search_providers_for_query'",
        );
        expect(Number(rows[0].calls)).toBe(0);
      } finally {
        await db.exec('ROLLBACK');
      }
    });
  });

  describe('AC2: each dish once, without menu numbers', () => {
    it('typing "Dö" shows each dish once: "140. " and "12a) " are stripped, "Drehspieß" matches on its English name', async () => {
      expect((await suggestionsFor('Dö')).map((s) => s.name_de)).toEqual([
        'Döner',
        'Döner Teller',
        'Drehspieß',
        'Dürüm Döner',
      ]);
    });
  });

  describe('AC3: the count is the number of restaurants in the result list', () => {
    it('"Döner" counts menu, English menu name, restaurant name, offer, need and category matches', async () => {
      const doner = (await suggestionsFor('Döner')).find((s) => s.name_de === 'Döner');
      // 1, 2, 3 (menu), 8 (English menu name), 4 (name), 5 (offer), 6 (need "Dönerspieß", prefix match),
      // 7 (category "Döner & Kebap"). Not 9 (pending), 10 (store), 11 (unavailable dish).
      expect(doner?.provider_count).toBe(8);
      expect(doner?.provider_count).toBe(await resultListCount('Döner'));
    });

    it('every suggestion count equals the result list count for its name', async () => {
      for (const q of ['Dö', 'Döner', 'Dürüm', 'Teller']) {
        for (const s of await suggestionsFor(q)) {
          expect(s.provider_count, s.name_de).toBe(await resultListCount(s.name_de));
        }
      }
    });

    it('177 mirrors the newest result list: a later search_providers_for_query must update the count too', () => {
      // 177 re-states 139's match rules; a newer definition would make these equality tests compare against a stale body.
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

    it('stops counting at 500, where the result list stops', async () => {
      await db.exec('BEGIN');
      try {
        await db.exec(`
          INSERT INTO public.providers (provider_id, provider_name, review_status, listing_type)
            SELECT ('00000000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, 'Imbiss ' || n, 'approved', 'food'
            FROM generate_series(1, 510) n;
          INSERT INTO public.food_menu (provider_id, name_de)
            SELECT ('00000000-0000-0000-0001-' || lpad(n::text, 12, '0'))::uuid, 'Lahmacun'
            FROM generate_series(1, 510) n;
        `);
        const [lahmacun] = await suggestionsFor('Lahmacun');
        expect(lahmacun.provider_count).toBe(500);
        expect(await resultListCount('Lahmacun')).toBe(500);
      } finally {
        await db.exec('ROLLBACK');
      }
    });
  });

  describe('AC4: same signature, return type and grants', () => {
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

    it('is SECURITY INVOKER with a fixed search_path; anon and authenticated may execute, PUBLIC not', async () => {
      const { rows } = await db.query(
        `SELECT prosecdef AS definer, proconfig AS config,
                has_function_privilege('anon', oid, 'EXECUTE') AS anon,
                has_function_privilege('authenticated', oid, 'EXECUTE') AS auth,
                has_function_privilege('public', oid, 'EXECUTE') AS pub
           FROM pg_proc WHERE proname = 'search_food_menu_items'`,
      );
      expect(rows).toEqual([
        { definer: false, config: ['search_path=public'], anon: true, auth: true, pub: false },
      ]);
    });
  });
});
