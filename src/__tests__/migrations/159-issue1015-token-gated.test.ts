import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

// Runs migration 159 against a real (WASM) Postgres with a stub of the waitlist
// table and validate_outreach_token as 001_baseline.sql leaves them.

const MIGRATION = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '159_issue1015_token_gated_fns.sql'),
  'utf8',
);
const POLICY = 'Users can update their own waitlist entry with token';
const FN = 'public.validate_outreach_token(text)';
const REVOKED = ['UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'];

const schema = ({ policy = true, fn = 'text' as 'text' | 'uuid' | null } = {}) => `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  CREATE TABLE public.waitlist (email text, waitlist_token text, selected_city text);
  ALTER TABLE public.waitlist ENABLE ROW LEVEL SECURITY;
  GRANT ALL ON public.waitlist TO anon, authenticated, service_role;
  CREATE POLICY "Anyone can join waitlist" ON public.waitlist FOR INSERT WITH CHECK (email IS NOT NULL);
  ${policy ? `CREATE POLICY "${POLICY}" ON public.waitlist FOR UPDATE USING (length(waitlist_token) >= 32);` : ''}
  ${fn ? `CREATE FUNCTION public.validate_outreach_token(p ${fn}) RETURNS void LANGUAGE sql SECURITY DEFINER AS $f$ SELECT $f$;` : ''}
`;

async function migrated(opts?: Parameters<typeof schema>[0], runs = 1) {
  const db = new PGlite();
  await db.exec(schema(opts));
  for (let i = 0; i < runs; i++) await db.exec(MIGRATION);
  return db;
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) =>
  (await db.query<{ v: T }>(sql, params)).rows[0]?.v;

async function expectHardened(db: PGlite) {
  expect(
    await one(db, `SELECT count(*)::int AS v FROM pg_policies WHERE policyname = $1`, [POLICY]),
  ).toBe(0);
  for (const role of ['anon', 'authenticated']) {
    for (const priv of REVOKED) {
      expect(
        await one(db, `SELECT has_table_privilege($1, 'public.waitlist', $2) AS v`, [role, priv]),
        `${role} ${priv}`,
      ).toBe(false);
    }
    // Joining the waitlist still works.
    expect(
      await one(db, `SELECT has_table_privilege($1, 'public.waitlist', 'INSERT') AS v`, [role]),
    ).toBe(true);
  }
}

describe('migration 159: token-gated hardening (#1015)', () => {
  // Booting PGlite (WASM Postgres) can exceed the 5s default under full-suite load.
  it('hardens the table and pins search_path on a normal run', async () => {
    const db = await migrated();
    await expectHardened(db);
    expect(
      await one<string[]>(db, `SELECT proconfig AS v FROM pg_proc WHERE oid = $1::regprocedure`, [
        FN,
      ]),
    ).toEqual(['search_path=public, pg_temp']);
  }, 60_000);

  it('applies where the policy is already gone', async () => {
    await expectHardened(await migrated({ policy: false }));
  }, 60_000);

  it('applies where validate_outreach_token is missing', async () => {
    await expectHardened(await migrated({ fn: null }));
  }, 60_000);

  it('applies where validate_outreach_token has a different signature', async () => {
    await expectHardened(await migrated({ fn: 'uuid' }));
  }, 60_000);

  it('applies twice', async () => {
    await expectHardened(await migrated(undefined, 2));
  }, 60_000);
});
