import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

// Runs migration 164 against a real (WASM) Postgres with a stub of public.providers and its update policy.

const MIGRATION = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '164_issue1045_providers_immutable_columns.sql'),
  'utf8',
);
const OWNER = '00000000-0000-0000-0000-000000000001';
const VICTIM = '00000000-0000-0000-0000-000000000002';
const ADMIN = '00000000-0000-0000-0000-000000000003';
const MOD = '00000000-0000-0000-0000-000000000004';
const PID = '10000000-0000-0000-0000-000000000001';

const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $f$ SELECT nullif(current_setting('request.uid', true), '')::uuid $f$;
  CREATE TABLE auth.users (id uuid PRIMARY KEY);
  CREATE TYPE public.user_role AS ENUM ('user', 'owner', 'admin', 'moderator');
  CREATE TYPE public.review_status AS ENUM ('pending', 'approved', 'rejected', 'needs_revision');
  CREATE TABLE public.users (user_id uuid PRIMARY KEY, role public.user_role DEFAULT 'user' NOT NULL);
  GRANT SELECT ON public.users TO authenticated;
  CREATE TABLE public.providers (
    provider_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_name text NOT NULL,
    user_created_id uuid,
    provider_owner_id uuid,
    review_status public.review_status DEFAULT 'pending' NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamptz
  );
  ALTER TABLE public.providers ENABLE ROW LEVEL SECURITY;
  GRANT ALL ON public.providers TO anon, authenticated, service_role;
  CREATE POLICY "read" ON public.providers FOR SELECT USING (true);
  CREATE POLICY "insert" ON public.providers FOR INSERT WITH CHECK (true);
  CREATE POLICY "update own or admin" ON public.providers FOR UPDATE USING (
    provider_owner_id = (SELECT auth.uid())
    OR EXISTS (SELECT 1 FROM public.users WHERE user_id = (SELECT auth.uid()) AND role IN ('admin', 'moderator'))
  );
  -- Stand-in for a SECURITY DEFINER writer such as the halal guard (162).
  CREATE FUNCTION public.flag_stub(p uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    AS $f$ BEGIN UPDATE public.providers SET review_status = 'needs_revision', reviewed_at = now() WHERE provider_id = p; END $f$;
  GRANT EXECUTE ON FUNCTION public.flag_stub(uuid) TO authenticated;
  INSERT INTO auth.users VALUES ('${OWNER}'), ('${VICTIM}'), ('${ADMIN}'), ('${MOD}');
  INSERT INTO public.users VALUES ('${OWNER}', 'owner'), ('${VICTIM}', 'user'), ('${ADMIN}', 'admin'), ('${MOD}', 'moderator');
  INSERT INTO public.providers (provider_id, provider_name, user_created_id, provider_owner_id)
    VALUES ('${PID}', 'Owned', '${OWNER}', '${OWNER}');
`;

async function migrated(runs = 1) {
  const db = new PGlite();
  await db.exec(SCHEMA);
  for (let i = 0; i < runs; i++) await db.exec(MIGRATION);
  return db;
}

async function as(db: PGlite, role: string, uid: string, sql: string) {
  await db.exec(`SELECT set_config('request.uid', '${uid}', false); SET ROLE ${role};`);
  try {
    await db.exec(sql);
  } finally {
    await db.exec(`RESET ROLE; SELECT set_config('request.uid', '', false);`);
  }
}

const provider = async (db: PGlite, id = PID) =>
  (
    await db.query<Record<string, unknown>>(
      `SELECT * FROM public.providers WHERE provider_id = $1`,
      [id],
    )
  ).rows[0];

const rejected = { code: '42501', message: 'not allowed' };

const PROTECTED_CHANGES = [
  `user_created_id = '${VICTIM}'`,
  `provider_id = '${VICTIM}'`,
  `provider_owner_id = '${VICTIM}'`,
  `provider_owner_id = NULL`,
  `review_status = 'approved'`,
  `reviewed_by = '${OWNER}'`,
  `reviewed_at = now()`,
];

async function expectGuarded(db: PGlite) {
  const before = await provider(db);

  // Owner: changing a protected column is rejected.
  for (const set of PROTECTED_CHANGES) {
    const sql = `UPDATE public.providers SET ${set} WHERE provider_id = '${PID}'`;
    await expect(as(db, 'authenticated', OWNER, sql), sql).rejects.toMatchObject(rejected);
  }
  await expect(
    as(
      db,
      'authenticated',
      OWNER,
      `INSERT INTO public.providers (provider_id, provider_name) VALUES ('${PID}', 'x')
         ON CONFLICT (provider_id) DO UPDATE SET user_created_id = '${VICTIM}'`,
    ),
  ).rejects.toMatchObject(rejected);
  expect(await provider(db)).toEqual(before);

  // Owner: unchanged protected values re-sent with a normal edit succeed.
  await as(
    db,
    'authenticated',
    OWNER,
    `UPDATE public.providers SET provider_name = 'Renamed', user_created_id = '${OWNER}',
       provider_owner_id = '${OWNER}', provider_id = '${PID}', review_status = 'pending',
       reviewed_by = NULL, reviewed_at = NULL WHERE provider_id = '${PID}'`,
  );
  expect((await provider(db)).provider_name).toBe('Renamed');

  // SECURITY DEFINER writer called by the owner succeeds.
  await as(db, 'authenticated', OWNER, `SELECT public.flag_stub('${PID}')`);
  expect((await provider(db)).review_status).toBe('needs_revision');

  // Admin, moderator and service role: protected columns can change.
  await as(
    db,
    'authenticated',
    ADMIN,
    `UPDATE public.providers SET review_status = 'approved', reviewed_by = '${ADMIN}' WHERE provider_id = '${PID}'`,
  );
  await as(
    db,
    'authenticated',
    MOD,
    `UPDATE public.providers SET user_created_id = '${VICTIM}' WHERE provider_id = '${PID}'`,
  );
  await as(
    db,
    'service_role',
    '',
    `UPDATE public.providers SET provider_owner_id = NULL WHERE provider_id = '${PID}'`,
  );
  expect(await provider(db)).toMatchObject({
    review_status: 'approved',
    reviewed_by: ADMIN,
    user_created_id: VICTIM,
    provider_owner_id: null,
  });

  // Insert: provider_id equal to a user id is rejected for API roles, allowed for admin and service role.
  for (const role of ['authenticated', 'anon']) {
    await expect(
      as(
        db,
        role,
        role === 'anon' ? '' : OWNER,
        `INSERT INTO public.providers (provider_id, provider_name) VALUES ('${VICTIM}', 'Spoof')`,
      ),
    ).rejects.toMatchObject(rejected);
  }
  await as(
    db,
    'authenticated',
    OWNER,
    `INSERT INTO public.providers (provider_name) VALUES ('Normal')`,
  );
  await as(
    db,
    'authenticated',
    ADMIN,
    `INSERT INTO public.providers (provider_id, provider_name) VALUES ('${VICTIM}', 'Admin')`,
  );
  await as(
    db,
    'service_role',
    '',
    `INSERT INTO public.providers (provider_id, provider_name) VALUES ('${MOD}', 'Service')`,
  );
  expect(
    (
      await db.query(
        `SELECT 1 FROM public.providers WHERE provider_name IN ('Normal', 'Admin', 'Service')`,
      )
    ).rows,
  ).toHaveLength(3);

  // Guard function is not callable by API roles.
  for (const role of ['anon', 'authenticated']) {
    const { rows } = await db.query<{ v: boolean }>(
      `SELECT has_function_privilege($1, 'public.guard_providers_protected_columns()', 'EXECUTE') AS v`,
      [role],
    );
    expect(rows[0].v).toBe(false);
  }
}

describe('migration 164: providers protected columns (#1045)', () => {
  // Booting PGlite (WASM Postgres) can exceed the 5s default under full-suite load.
  it('guards protected provider columns', async () => {
    await expectGuarded(await migrated());
  }, 60_000);

  it('is idempotent', async () => {
    await expectGuarded(await migrated(2));
  }, 60_000);
});
