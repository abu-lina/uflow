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
  -- Stand-in for the signup function.
  CREATE FUNCTION public.signup_stub(p uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
    AS $f$ BEGIN INSERT INTO public.users (user_id, email, role) VALUES (p, 'New@Example.com', 'user'); END $f$;
  GRANT EXECUTE ON FUNCTION public.signup_stub(uuid) TO authenticated;
  INSERT INTO public.users (user_id, email) VALUES ('${ME}', 'me@example.com');
`;

// Previous version of the guard.
const PREVIOUS_GUARD = `
  CREATE OR REPLACE FUNCTION public.guard_users_role()
  RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
  AS $$
  BEGIN
    IF current_user IN ('anon', 'authenticated') THEN
      IF TG_OP = 'INSERT' AND NEW.role::text <> 'user' THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
      ELSIF TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role THEN
        RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN NEW;
  END;
  $$;
  REVOKE ALL ON FUNCTION public.guard_users_role() FROM PUBLIC, anon, authenticated;
  DROP TRIGGER IF EXISTS guard_users_role ON public.users;
  CREATE TRIGGER guard_users_role
    BEFORE INSERT OR UPDATE OF role ON public.users
    FOR EACH ROW EXECUTE FUNCTION public.guard_users_role();
`;

async function migrated({ previous = false, runs = 1 } = {}) {
  const db = new PGlite();
  await db.exec(SCHEMA);
  if (previous) await db.exec(PREVIOUS_GUARD);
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
  // Protected columns: update rejected (single-row, multi-row, upsert).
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

  // Protected columns: insert with a non-default value, another address or mixed case rejected.
  await db.exec(`DELETE FROM public.users WHERE user_id = '${ME}'`);
  for (const sql of [
    `INSERT INTO public.users (user_id, email) VALUES ('${ME}', 'someone-else@example.com')`,
    `INSERT INTO public.users (user_id, email) VALUES ('${ME}', 'Me@Example.com')`,
    `INSERT INTO public.users (user_id, email, role) VALUES ('${ME}', 'me@example.com', 'owner')`,
    `INSERT INTO public.users (user_id, email, role) VALUES ('${ME}', 'me@example.com', 'owner')
       ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email`,
  ]) {
    await expect(as(db, 'authenticated', sql), sql).rejects.toMatchObject(rejected);
  }
  expect(await roleOf(db)).toBeUndefined();

  // Own address in lowercase with the default value: insert succeeds.
  await as(
    db,
    'authenticated',
    `INSERT INTO public.users (user_id, email, role) VALUES ('${ME}', 'me@example.com', 'user')`,
  );
  expect(await roleOf(db)).toBe('user');
  await db.exec(`DELETE FROM public.users WHERE user_id = '${ME}'`);

  // Signup function: insert succeeds.
  await as(db, 'authenticated', `SELECT public.signup_stub('${ME}')`);
  expect([await roleOf(db), await emailOf(db)]).toEqual(['user', 'New@Example.com']);

  // Other columns: update succeeds.
  await as(
    db,
    'authenticated',
    `UPDATE public.users SET updated_at = '2000-01-01Z' WHERE user_id = '${ME}'`,
  );
  expect(
    await one(db, `SELECT updated_at::date::text AS v FROM public.users WHERE user_id = $1`, [ME]),
  ).toBe('2000-01-01');

  // Service role: update and insert succeed.
  await as(
    db,
    'service_role',
    `INSERT INTO public.users (user_id, email, role) VALUES ('${OTHER}', 'O@Example.com', 'owner')`,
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

  // Table grants per role; refused writes fail at the privilege level.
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
  for (const sql of [
    `INSERT INTO public.users (user_id, email) VALUES ('${OTHER}', 'anon@example.com')`,
    `UPDATE public.users SET updated_at = now()`,
  ]) {
    await expect(as(db, 'anon', sql), sql).rejects.toMatchObject({
      code: '42501',
      message: expect.stringContaining('permission denied'),
    });
  }

  // Exactly one trigger uses the guard, not callable by API roles.
  expect(
    await one(
      db,
      `SELECT count(*)::int AS v FROM pg_trigger
         WHERE tgrelid = 'public.users'::regclass AND tgfoid = 'public.guard_users_role()'::regprocedure`,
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

  it('is idempotent over the previous version of the guard', async () => {
    await expectGuarded(await migrated({ previous: true, runs: 2 }));
  }, 60_000);
});
