import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

// Runs migration 161 against a real (WASM) Postgres with a stub of public.users,
// its grants and policies as 001_baseline.sql leaves them.

const MIGRATION = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '161_issue1035_users_access_guard.sql'),
  'utf8',
);
const ME = '00000000-0000-0000-0000-000000000001';
const OTHER = '00000000-0000-0000-0000-000000000002';
const REVOKED = ['DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'];
const KEPT = ['SELECT', 'INSERT', 'UPDATE'];

const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
  CREATE SCHEMA auth;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $f$ SELECT nullif(current_setting('request.uid', true), '')::uuid $f$;
  CREATE TYPE public.user_role AS ENUM ('user', 'owner', 'admin', 'moderator');
  CREATE TABLE public.users (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id uuid NOT NULL,
    email text NOT NULL,
    role public.user_role DEFAULT 'user' NOT NULL
  );
  ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
  GRANT ALL ON public.users TO anon, authenticated, service_role;
  CREATE POLICY "insert own" ON public.users FOR INSERT WITH CHECK ((SELECT auth.uid()) = user_id);
  CREATE POLICY "update own" ON public.users FOR UPDATE USING ((SELECT auth.uid()) = user_id);
  CREATE POLICY "view own" ON public.users FOR SELECT USING ((SELECT auth.uid()) = user_id);
  -- Signup path: SECURITY DEFINER, owned by postgres, inserts role 'user'.
  CREATE FUNCTION public.signup_stub(p uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    AS $f$ BEGIN INSERT INTO public.users (user_id, email, role) VALUES (p, 'new@example.com', 'user'); END $f$;
  GRANT EXECUTE ON FUNCTION public.signup_stub(uuid) TO authenticated;
  INSERT INTO public.users (user_id, email) VALUES ('${ME}', 'me@example.com');
`;

// The protection as it was applied by hand before this migration existed.
const HAND_APPLIED = `
  CREATE FUNCTION public.guard_users_role() RETURNS trigger LANGUAGE plpgsql
    AS $f$ BEGIN RETURN NEW; END $f$;
  CREATE TRIGGER guard_users_role BEFORE INSERT OR UPDATE OF role ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.guard_users_role();
`;

async function migrated({ handApplied = false, runs = 1 } = {}) {
  const db = new PGlite();
  await db.exec(SCHEMA);
  if (handApplied) await db.exec(HAND_APPLIED);
  for (let i = 0; i < runs; i++) await db.exec(MIGRATION);
  return db;
}

const one = async <T>(db: PGlite, sql: string, params: unknown[] = []) =>
  (await db.query<{ v: T }>(sql, params)).rows[0]?.v;

async function as(db: PGlite, role: string, sql: string) {
  await db.exec(`SET ROLE ${role}; SELECT set_config('request.uid', '${ME}', false);`);
  try {
    await db.exec(sql);
  } finally {
    await db.exec(`RESET ROLE; SELECT set_config('request.uid', '', false);`);
  }
}

const myRole = (db: PGlite) =>
  one<string>(db, `SELECT role::text AS v FROM public.users WHERE user_id = $1`, [ME]);

async function expectGuarded(db: PGlite) {
  // A signed-in user cannot change their own access level.
  await expect(
    as(db, 'authenticated', `UPDATE public.users SET role = 'admin' WHERE user_id = '${ME}'`),
  ).rejects.toMatchObject({ code: '42501', message: 'not allowed' });
  expect(await myRole(db)).toBe('user');

  // ...or create a user row with elevated access.
  await db.exec(`DELETE FROM public.users WHERE user_id = '${ME}'`);
  await expect(
    as(
      db,
      'authenticated',
      `INSERT INTO public.users (user_id, email, role) VALUES ('${ME}', 'me@example.com', 'admin')`,
    ),
  ).rejects.toMatchObject({ code: '42501', message: 'not allowed' });
  expect(await myRole(db)).toBeUndefined();

  // A plain signed-in insert of a 'user' row still works.
  await as(
    db,
    'authenticated',
    `INSERT INTO public.users (user_id, email, role) VALUES ('${ME}', 'me@example.com', 'user')`,
  );
  expect(await myRole(db)).toBe('user');
  await db.exec(`DELETE FROM public.users WHERE user_id = '${ME}'`);

  // Signup path (SECURITY DEFINER) still creates a 'user' row.
  await as(db, 'authenticated', `SELECT public.signup_stub('${ME}')`);
  expect(await myRole(db)).toBe('user');

  // Edits that leave role alone still work.
  await as(
    db,
    'authenticated',
    `UPDATE public.users SET email = 'me2@example.com' WHERE user_id = '${ME}'`,
  );
  expect(await one(db, `SELECT email AS v FROM public.users WHERE user_id = $1`, [ME])).toBe(
    'me2@example.com',
  );

  // The admin set-role route (service role) still changes and creates rows.
  await as(db, 'service_role', `UPDATE public.users SET role = 'admin' WHERE user_id = '${ME}'`);
  expect(await myRole(db)).toBe('admin');
  await as(
    db,
    'service_role',
    `INSERT INTO public.users (user_id, email, role) VALUES ('${OTHER}', 'o@example.com', 'moderator')`,
  );
  expect(
    await one(db, `SELECT role::text AS v FROM public.users WHERE user_id = $1`, [OTHER]),
  ).toBe('moderator');

  // Delete and truncate are refused at the privilege level.
  for (const role of ['anon', 'authenticated']) {
    for (const priv of REVOKED) {
      expect(
        await one(db, `SELECT has_table_privilege($1, 'public.users', $2) AS v`, [role, priv]),
        `${role} ${priv}`,
      ).toBe(false);
    }
    for (const priv of KEPT) {
      expect(
        await one(db, `SELECT has_table_privilege($1, 'public.users', $2) AS v`, [role, priv]),
        `${role} ${priv}`,
      ).toBe(true);
    }
    await expect(as(db, role, `DELETE FROM public.users`)).rejects.toMatchObject({ code: '42501' });
    await expect(as(db, role, `TRUNCATE public.users`)).rejects.toMatchObject({ code: '42501' });
  }

  // Exactly one copy of the guard.
  expect(
    await one(
      db,
      `SELECT count(*)::int AS v FROM pg_trigger WHERE tgrelid = 'public.users'::regclass AND tgname = 'guard_users_role'`,
    ),
  ).toBe(1);
  // Clients cannot call the trigger function directly.
  for (const role of ['anon', 'authenticated']) {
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

  it('applies where the guard was already applied by hand and leaves one copy', async () => {
    await expectGuarded(await migrated({ handApplied: true }));
  }, 60_000);

  it('applies twice', async () => {
    await expectGuarded(await migrated({ runs: 2 }));
  }, 60_000);
});
