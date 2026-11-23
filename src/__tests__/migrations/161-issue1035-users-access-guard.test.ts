import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

// Runs migration 161 against a real (WASM) Postgres with a stub of public.users,
// its grants and policies as the earlier migrations leave them.

const MIGRATION = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '161_issue1035_users_access_guard.sql'),
  'utf8',
);
const ME = '00000000-0000-0000-0000-000000000001';
const OTHER = '00000000-0000-0000-0000-000000000002';
const ALL_PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'];
const KEPT: Record<string, string[]> = {
  anon: ['SELECT'],
  authenticated: ['SELECT', 'INSERT', 'UPDATE'],
};
const API_ROLES = Object.keys(KEPT);

const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $f$ SELECT nullif(current_setting('request.uid', true), '')::uuid $f$;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE
    AS $f$ SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb $f$;
  CREATE TYPE public.user_role AS ENUM ('user', 'owner', 'admin', 'moderator');
  CREATE TABLE public.users (
    user_id uuid PRIMARY KEY,
    email text NOT NULL UNIQUE,
    role public.user_role DEFAULT 'user' NOT NULL,
    updated_at timestamptz DEFAULT now() NOT NULL
  );
  ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
  GRANT ALL ON public.users TO anon, authenticated, service_role;
  CREATE POLICY "insert own" ON public.users FOR INSERT WITH CHECK ((SELECT auth.uid()) = user_id);
  CREATE POLICY "update own" ON public.users FOR UPDATE USING ((SELECT auth.uid()) = user_id);
  CREATE POLICY "view own" ON public.users FOR SELECT USING ((SELECT auth.uid()) = user_id);
  -- Signup path: SECURITY DEFINER, owned by postgres, inserts the default value.
  CREATE FUNCTION public.signup_stub(p uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    AS $f$ BEGIN INSERT INTO public.users (user_id, email, role) VALUES (p, 'new@example.com', 'user'); END $f$;
  GRANT EXECUTE ON FUNCTION public.signup_stub(uuid) TO authenticated;
  INSERT INTO public.users (user_id, email) VALUES ('${ME}', 'me@example.com');
`;

// A pre-existing trigger of the same name.
const PRE_EXISTING = `
  CREATE FUNCTION public.guard_users_role() RETURNS trigger LANGUAGE plpgsql
    AS $f$ BEGIN RETURN NEW; END $f$;
  CREATE TRIGGER guard_users_role BEFORE INSERT OR UPDATE OF role ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.guard_users_role();
`;

async function migrated({ preExisting = false, runs = 1 } = {}) {
  const db = new PGlite();
  await db.exec(SCHEMA);
  if (preExisting) await db.exec(PRE_EXISTING);
  for (let i = 0; i < runs; i++) await db.exec(MIGRATION);
  return db;
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) =>
  (await db.query<{ v: T }>(sql, params)).rows[0]?.v;

async function as(db: PGlite, role: string, sql: string) {
  // Signed email claim as the API would send it.
  const claims = JSON.stringify({ sub: ME, email: 'me@example.com' });
  await db.exec(
    `SELECT set_config('request.uid', '${ME}', false), set_config('request.jwt.claims', '${claims}', false); SET ROLE ${role};`,
  );
  try {
    await db.exec(sql);
  } finally {
    await db.exec(
      `RESET ROLE; SELECT set_config('request.uid', '', false), set_config('request.jwt.claims', '', false);`,
    );
  }
}

const roleOf = (db: PGlite, id = ME) =>
  one<string>(db, `SELECT role::text AS v FROM public.users WHERE user_id = $1`, [id]);
const emailOf = (db: PGlite, id = ME) =>
  one<string>(db, `SELECT email AS v FROM public.users WHERE user_id = $1`, [id]);

const rejected = { code: '42501', message: 'not allowed' };

async function expectGuarded(db: PGlite) {
  // Protected columns unchanged for API roles: single-row, multi-row and upsert updates.
  for (const sql of [
    `UPDATE public.users SET role = 'owner' WHERE user_id = '${ME}'`,
    `UPDATE public.users SET role = 'owner'`,
    `INSERT INTO public.users (user_id, email) VALUES ('${ME}', 'me@example.com')
       ON CONFLICT (user_id) DO UPDATE SET role = 'owner'`,
    `UPDATE public.users SET email = 'changed@example.com' WHERE user_id = '${ME}'`,
    `INSERT INTO public.users (user_id, email) VALUES ('${ME}', 'me@example.com')
       ON CONFLICT (user_id) DO UPDATE SET email = 'changed@example.com'`,
  ]) {
    await expect(as(db, 'authenticated', sql), sql).rejects.toMatchObject(rejected);
  }
  expect([await roleOf(db), await emailOf(db)]).toEqual(['user', 'me@example.com']);

  // Non-default value or another address on insert rejected for API role.
  await db.exec(`DELETE FROM public.users WHERE user_id = '${ME}'`);
  for (const sql of [
    `INSERT INTO public.users (user_id, email) VALUES ('${ME}', 'someone-else@example.com')`,
    `INSERT INTO public.users (user_id, email, role) VALUES ('${ME}', 'me@example.com', 'owner')`,
    `INSERT INTO public.users (user_id, email, role) VALUES ('${ME}', 'me@example.com', 'owner')
       ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email`,
  ]) {
    await expect(as(db, 'authenticated', sql), sql).rejects.toMatchObject(rejected);
  }
  expect(await roleOf(db)).toBeUndefined();

  // Insert with the default value and the caller's own address allowed (case-insensitive).
  await as(
    db,
    'authenticated',
    `INSERT INTO public.users (user_id, email, role) VALUES ('${ME}', 'Me@Example.com', 'user')`,
  );
  expect(await roleOf(db)).toBe('user');
  await db.exec(`DELETE FROM public.users WHERE user_id = '${ME}'`);

  // SECURITY DEFINER signup path allowed.
  await as(db, 'authenticated', `SELECT public.signup_stub('${ME}')`);
  expect(await roleOf(db)).toBe('user');

  // Updates that leave the protected columns alone allowed for API role.
  await as(
    db,
    'authenticated',
    `UPDATE public.users SET updated_at = '2000-01-01Z' WHERE user_id = '${ME}'`,
  );
  expect(
    await one(db, `SELECT updated_at::date::text AS v FROM public.users WHERE user_id = $1`, [ME]),
  ).toBe('2000-01-01');

  // Allowed for service role: insert, single-row and multi-row update.
  await as(
    db,
    'service_role',
    `INSERT INTO public.users (user_id, email, role) VALUES ('${OTHER}', 'o@example.com', 'owner')`,
  );
  expect(await roleOf(db, OTHER)).toBe('owner');
  await as(db, 'service_role', `UPDATE public.users SET role = 'owner' WHERE user_id = '${ME}'`);
  expect(await roleOf(db)).toBe('owner');
  await as(db, 'service_role', `UPDATE public.users SET role = 'user'`);
  expect([await roleOf(db), await roleOf(db, OTHER)]).toEqual(['user', 'user']);
  await as(
    db,
    'service_role',
    `UPDATE public.users SET email = 'me3@example.com' WHERE user_id = '${ME}'`,
  );
  expect(await emailOf(db)).toBe('me3@example.com');

  // Least-privilege table grants per API role; delete and truncate refused for both.
  for (const role of API_ROLES) {
    for (const priv of ALL_PRIVS) {
      expect(
        await one(db, `SELECT has_table_privilege($1, 'public.users', $2) AS v`, [role, priv]),
        `${role} ${priv}`,
      ).toBe(KEPT[role].includes(priv));
    }
    await expect(as(db, role, `DELETE FROM public.users`)).rejects.toMatchObject({ code: '42501' });
    await expect(as(db, role, `TRUNCATE public.users`)).rejects.toMatchObject({ code: '42501' });
  }

  // Exactly one copy of the guard, not callable by API roles.
  expect(
    await one(
      db,
      `SELECT count(*)::int AS v FROM pg_trigger WHERE tgrelid = 'public.users'::regclass AND tgname = 'guard_users_role'`,
    ),
  ).toBe(1);
  for (const role of API_ROLES) {
    expect(
      await one(
        db,
        `SELECT has_function_privilege($1, 'public.guard_users_role()', 'EXECUTE') AS v`,
        [role],
      ),
    ).toBe(false);
  }
}

describe('migration 161: users access guard (#1035)', () => {
  // Booting PGlite (WASM Postgres) can exceed the 5s default under full-suite load.
  it('guards users on an empty database', async () => {
    await expectGuarded(await migrated());
  }, 60_000);

  it('replaces a pre-existing trigger of the same name, applied twice, leaving one copy', async () => {
    await expectGuarded(await migrated({ preExisting: true, runs: 2 }));
  }, 60_000);
});
