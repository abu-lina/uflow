import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

// Runs migration 157 and the allow-list guard against a real (WASM) Postgres.
// The schema stubs every SECURITY DEFINER function the #1000 sweep found on
// the local DB, under the default privileges 001_baseline.sql sets (new
// functions in public get EXECUTE for anon, authenticated and service_role).
// Only signatures and grants matter here, so bodies are trivial.

const read = (...p: string[]) => readFileSync(join(process.cwd(), ...p), 'utf8');

const RESTRICTED = [
  'public.admin_update_provider(uuid,jsonb)',
  'public.can_delete_need(uuid,uuid)',
  'public.can_delete_offer(uuid,uuid)',
  'public.get_city_interest_counts()',
  'public.get_public_url(text,text)',
  'public.get_suggested_needs_for_category(uuid)',
  'public.get_suggested_offers_for_category(uuid)',
  'public.handle_new_user()',
  'public.enqueue_provider_outreach()',
  'public.enqueue_enrichment_on_approval()',
];

const PUBLIC_RPCS = [
  'public.get_cities_with_counts()',
  'public.get_provider_count_by_city(text)',
  'public.provider_route_visibility(uuid)',
  'public.update_waitlist_entry_with_token(text,text,text,boolean,boolean)',
  'public.validate_outreach_token(text)',
];

const OWNER_RPC = 'public.owner_update_provider_categories(uuid,uuid[])';

const stub = (sig: string) =>
  /^public\.(handle_new_user|enqueue_)/.test(sig)
    ? `CREATE FUNCTION ${sig} RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER AS $f$ BEGIN RETURN NEW; END $f$;`
    : `CREATE FUNCTION ${sig} RETURNS void LANGUAGE sql SECURITY DEFINER AS $f$ SELECT $f$;`;

const schema = (missing: string[] = []) => `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
  -- As on the live DB: no global entry, so PUBLIC keeps the built-in EXECUTE too.
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
    GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
  ${[...RESTRICTED, ...PUBLIC_RPCS, OWNER_RPC]
    .filter((sig) => !missing.includes(sig))
    .map(stub)
    .join('\n')}
  -- migration 139 already narrowed this one to authenticated
  REVOKE ALL ON FUNCTION ${OWNER_RPC} FROM PUBLIC;
  REVOKE EXECUTE ON FUNCTION ${OWNER_RPC} FROM anon;
  -- an older function that anon reaches only through PUBLIC
  REVOKE EXECUTE ON FUNCTION public.get_city_interest_counts(), ${PUBLIC_RPCS[0]} FROM anon, authenticated;
  CREATE SCHEMA extensions;
  GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role;
`;

/** Roles holding a direct EXECUTE grant on `sig` (PUBLIC excluded). */
const directGrantees = async (sig: string) =>
  (
    await db.query<{ grantee: string }>(
      `SELECT a.grantee::regrole::text AS grantee
         FROM pg_proc p, aclexplode(p.proacl) a
        WHERE p.oid = $1::regprocedure AND a.grantee <> 0 AND a.privilege_type = 'EXECUTE'`,
      [sig],
    )
  ).rows.map((r) => r.grantee);

let db: PGlite;
let migration: string;
let guard: string;

const canExecute = async (role: string, sig: string) =>
  (
    await db.query<{ ok: boolean }>(`SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok`, [
      role,
      sig,
    ])
  ).rows[0].ok;

/** Run `sql` as `role` in a rolled-back transaction; resolves to the error message or null. */
async function errorAs(role: string, sql: string): Promise<string | null> {
  await db.exec('BEGIN');
  try {
    await db.exec(`SET LOCAL ROLE ${role}`);
    await db.exec(sql);
    return null;
  } catch (e) {
    return (e as Error).message;
  } finally {
    await db.exec('ROLLBACK');
  }
}

describe('migration 157: SECURITY DEFINER grants sweep (#1000)', () => {
  // Booting PGlite (WASM Postgres) can exceed the 10s hook default under full-suite load.
  beforeAll(async () => {
    migration = read('supabase', 'migrations', '157_issue1000_definer_grants_sweep.sql');
    guard = read('scripts', 'db', 'check-definer-grants.sql');
    db = new PGlite();
    await db.exec(schema());
    await db.exec(migration);
  }, 60_000);

  it('the check query returns only allow-listed functions', async () => {
    await expect(db.exec(guard)).resolves.toBeDefined();
  });

  it('calling admin_update_provider as anon or authenticated is refused', async () => {
    for (const role of ['anon', 'authenticated']) {
      expect(
        await errorAs(role, `SELECT public.admin_update_provider(gen_random_uuid(), '{}'::jsonb)`),
      ).toMatch(/permission denied/);
    }
  });

  it('every restricted function is refused to anon and authenticated and kept for service_role', async () => {
    for (const sig of RESTRICTED) {
      expect({ sig, anon: await canExecute('anon', sig) }).toEqual({ sig, anon: false });
      expect({ sig, auth: await canExecute('authenticated', sig) }).toEqual({ sig, auth: false });
      expect({ sig, service: await canExecute('service_role', sig) }).toEqual({
        sig,
        service: true,
      });
    }
  });

  it('intentionally public RPCs stay callable by anon and authenticated', async () => {
    for (const sig of PUBLIC_RPCS) {
      expect({ sig, anon: await canExecute('anon', sig) }).toEqual({ sig, anon: true });
      expect({ sig, auth: await canExecute('authenticated', sig) }).toEqual({ sig, auth: true });
    }
    expect(await canExecute('authenticated', OWNER_RPC)).toBe(true);
    expect(await canExecute('anon', OWNER_RPC)).toBe(false);
  });

  it('a new function in public is not granted to anon or authenticated by default', async () => {
    await db.exec(stub('public.new_definer_fn_1000()'));
    expect(await canExecute('anon', 'public.new_definer_fn_1000()')).toBe(false);
    expect(await canExecute('authenticated', 'public.new_definer_fn_1000()')).toBe(false);
    expect(await canExecute('service_role', 'public.new_definer_fn_1000()')).toBe(true);
    await db.exec('DROP FUNCTION public.new_definer_fn_1000()');
  });

  it('intentionally public RPCs are granted to anon and authenticated directly, not only through PUBLIC', async () => {
    for (const sig of PUBLIC_RPCS) {
      expect({ sig, grantees: await directGrantees(sig) }).toEqual({
        sig,
        grantees: expect.arrayContaining(['anon', 'authenticated']),
      });
    }
  });

  it('a new function in the extensions schema stays executable by anon and authenticated', async () => {
    await db.exec(
      `CREATE FUNCTION extensions.ext_fn_1000() RETURNS int LANGUAGE sql AS 'SELECT 1'`,
    );
    expect(await canExecute('anon', 'extensions.ext_fn_1000()')).toBe(true);
    expect(await canExecute('authenticated', 'extensions.ext_fn_1000()')).toBe(true);
    await db.exec('DROP FUNCTION extensions.ext_fn_1000()');
  });

  it('the guard fails when a SECURITY DEFINER function outside the allow-list is granted to anon or authenticated', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec('BEGIN');
      try {
        await db.exec(`GRANT EXECUTE ON FUNCTION public.get_public_url(text,text) TO ${role}`);
        await expect(db.exec(guard)).rejects.toThrow(
          new RegExp(
            `outside the allow-list: (public\\.)?get_public_url\\(text,text\\) to ${role}`,
          ),
        );
      } finally {
        await db.exec('ROLLBACK');
      }
    }
    await expect(db.exec(guard)).resolves.toBeDefined();
  });

  it('the migration can be re-run without errors', async () => {
    await expect(db.exec(migration)).resolves.toBeDefined();
    await expect(db.exec(guard)).resolves.toBeDefined();
  });
});

describe('migration 157 on a drifted database where listed functions do not exist (#1017)', () => {
  // UAT lacks functions that local has (#558); the migration must still apply.
  const MISSING = ['public.get_public_url(text,text)', 'public.validate_outreach_token(text)'];
  let drifted: PGlite;
  const can = async (role: string, sig: string) =>
    (
      await drifted.query<{ ok: boolean }>(
        `SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok`,
        [role, sig],
      )
    ).rows[0].ok;

  beforeAll(async () => {
    drifted = new PGlite();
    await drifted.exec(schema(MISSING));
    // Throws (and fails every test) if 157 cannot apply on the drifted database.
    await drifted.exec(read('supabase', 'migrations', '157_issue1000_definer_grants_sweep.sql'));
  }, 60_000);

  it('running 157 where listed functions do not exist completes and restricts the ones that exist', async () => {
    for (const sig of RESTRICTED.filter((s) => !MISSING.includes(s))) {
      expect({ sig, anon: await can('anon', sig) }).toEqual({ sig, anon: false });
      expect({ sig, auth: await can('authenticated', sig) }).toEqual({ sig, auth: false });
      expect({ sig, service: await can('service_role', sig) }).toEqual({ sig, service: true });
    }
  });

  it('the public RPC grants that exist are applied when one is missing', async () => {
    for (const sig of PUBLIC_RPCS.filter((s) => !MISSING.includes(s))) {
      expect({ sig, anon: await can('anon', sig) }).toEqual({ sig, anon: true });
      expect({ sig, auth: await can('authenticated', sig) }).toEqual({ sig, auth: true });
    }
  });

  it('the guard passes and a second run succeeds on the drifted database', async () => {
    const migration157 = read('supabase', 'migrations', '157_issue1000_definer_grants_sweep.sql');
    await expect(drifted.exec(migration157)).resolves.toBeDefined();
    await expect(
      drifted.exec(read('scripts', 'db', 'check-definer-grants.sql')),
    ).resolves.toBeDefined();
  });
});
