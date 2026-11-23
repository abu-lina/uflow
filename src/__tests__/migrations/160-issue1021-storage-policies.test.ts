import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const MIGRATION = readFileSync(
  join(__dirname, '../../../supabase/migrations/160_issue1021_storage_policies.sql'),
  'utf-8',
);

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ADMIN = '33333333-3333-4333-8333-333333333333';

// Minimal stand-in for Supabase's storage schema and auth.uid(). Storage sets owner_id from the
// uploader's JWT, so the tests pass it explicitly. The hand-made policies mimic UAT and prod,
// whose names differ; "avatars read" belongs to another bucket and must survive.
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE SCHEMA storage;
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean DEFAULT false);
  CREATE TABLE storage.objects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bucket_id text, name text, owner uuid, owner_id text
  );
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  CREATE TABLE public.users (user_id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'user');
  ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
  CREATE POLICY "Users can view their own profile" ON public.users FOR SELECT
    USING ((SELECT auth.uid()) = user_id);
  INSERT INTO public.users VALUES ('${USER}', 'user'), ('${OTHER}', 'user'), ('${ADMIN}', 'admin');
  GRANT USAGE ON SCHEMA auth, storage, public TO anon, authenticated;
  GRANT ALL ON storage.objects, storage.buckets TO anon, authenticated;
  GRANT SELECT ON public.users TO anon, authenticated;

  INSERT INTO storage.buckets VALUES ('provider-certificates', 'provider-certificates', false);
  INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES
    ('provider-images', 'providers/${USER}-mine.jpg', '${USER}'),
    ('community-service-images', 'community-services/${USER}-mine.jpg', '${USER}'),
    ('provider-certificates', 'certificates/${USER}-cert.pdf', NULL),
    ('avatars', 'a.png', '${USER}');

  CREATE POLICY "Allow uploads anon- prefix" ON storage.objects FOR INSERT TO public
    WITH CHECK (bucket_id = 'provider-images');
  CREATE POLICY "prod any signed in" ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id IN ('zakat-images', 'community-service-images'));
  CREATE POLICY "folder delete" ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'provider-images' AND (storage.objects.name LIKE auth.uid()::text || '/%'));
  CREATE POLICY "avatars read" ON storage.objects FOR SELECT TO public
    USING (bucket_id = 'avatars');
`;

const IMAGE_BUCKETS = [
  ['provider-images', 'providers'],
  ['community-service-images', 'community-services'],
] as const;

describe('migration 160: Storage policies for the four upload buckets (#1021)', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(SCHEMA);
    await db.exec(MIGRATION);
  }, 60_000);

  /** Runs sql as role with auth.uid() = sub; returns affected rows, or the error code. */
  async function as(role: 'anon' | 'authenticated', sub: string | null, sql: string) {
    await db.exec('BEGIN');
    try {
      await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [sub ?? '']);
      await db.exec(`SET LOCAL ROLE ${role}`);
      const res = await db.query(sql);
      return { rows: res.rows.length || (res.affectedRows ?? 0), data: res.rows };
    } catch (e) {
      return { error: (e as { code?: string }).code ?? String(e) };
    } finally {
      await db.exec('ROLLBACK');
    }
  }

  const insert = (bucket: string, name: string, owner: string | null) =>
    `INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('${bucket}', '${name}', ${owner ? `'${owner}'` : 'NULL'})`;

  it('replaces all policies for these four buckets, including differently named hand-made ones, and leaves other buckets alone', async () => {
    const res = await db.query<{ policyname: string }>(
      `SELECT policyname FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'`,
    );
    const names = res.rows.map((r) => r.policyname);
    expect(names).toContain('avatars read');
    for (const old of ['Allow uploads anon- prefix', 'prod any signed in', 'folder delete']) {
      expect(names).not.toContain(old);
    }
    // Every remaining policy for the four buckets comes from this migration.
    const fromMigration = names.filter((n) => n !== 'avatars read');
    for (const name of fromMigration) expect(MIGRATION).toContain(`"${name}"`);
  });

  it('creates the four buckets: image and zakat buckets public, certificates private', async () => {
    const res = await db.query<{ id: string; public: boolean }>(
      `SELECT id, public FROM storage.buckets ORDER BY id`,
    );
    expect(res.rows).toEqual([
      { id: 'community-service-images', public: true },
      { id: 'provider-certificates', public: false },
      { id: 'provider-images', public: true },
      { id: 'zakat-images', public: true },
    ]);
  });

  it('refuses to run while a policy without a bucket filter could bypass the new rules', async () => {
    const fresh = new PGlite();
    await fresh.exec(SCHEMA);
    await fresh.exec(`CREATE POLICY "any signed in" ON storage.objects FOR INSERT TO authenticated
      WITH CHECK (true)`);
    await expect(fresh.exec(MIGRATION)).rejects.toThrow(/any signed in/);
    await fresh.close();
  }, 60_000);

  it('runs twice without error', async () => {
    await expect(db.exec(MIGRATION)).resolves.toBeDefined();
  });

  for (const [bucket, folder] of IMAGE_BUCKETS) {
    describe(bucket, () => {
      it('refuses an upload from a signed-out visitor', async () => {
        expect(await as('anon', null, insert(bucket, `${folder}/anon-x.jpg`, null))).toEqual({
          error: '42501',
        });
      });

      it("refuses a signed-in upload under another user's id prefix", async () => {
        expect(
          await as('authenticated', USER, insert(bucket, `${folder}/${OTHER}-x.jpg`, USER)),
        ).toEqual({ error: '42501' });
      });

      it('refuses a signed-in upload outside the bucket folder', async () => {
        expect(await as('authenticated', USER, insert(bucket, `${USER}-x.jpg`, USER))).toEqual({
          error: '42501',
        });
      });

      it('accepts a signed-in upload under their own id prefix', async () => {
        expect(
          await as('authenticated', USER, insert(bucket, `${folder}/${USER}-x.jpg`, USER)),
        ).toEqual({ rows: 1, data: [] });
      });

      it('accepts an admin upload with any name', async () => {
        expect(await as('authenticated', ADMIN, insert(bucket, `anything/x.jpg`, ADMIN))).toEqual({
          rows: 1,
          data: [],
        });
      });

      it('lets the owner delete their own image; another user deletes nothing', async () => {
        const del = `DELETE FROM storage.objects WHERE bucket_id = '${bucket}' AND name = '${folder}/${USER}-mine.jpg'`;
        expect(await as('authenticated', USER, del)).toEqual({ rows: 1, data: [] });
        expect(await as('authenticated', OTHER, del)).toEqual({ rows: 0, data: [] });
      });

      it('lets the owner replace their own image; another user replaces nothing', async () => {
        const upd = `UPDATE storage.objects SET owner_id = owner_id WHERE bucket_id = '${bucket}' AND name = '${folder}/${USER}-mine.jpg'`;
        expect(await as('authenticated', USER, upd)).toEqual({ rows: 1, data: [] });
        expect(await as('authenticated', OTHER, upd)).toEqual({ rows: 0, data: [] });
      });

      it("refuses an owner moving their image under another user's prefix", async () => {
        const mv = `UPDATE storage.objects SET name = '${folder}/${OTHER}-mine.jpg' WHERE bucket_id = '${bucket}' AND name = '${folder}/${USER}-mine.jpg'`;
        expect(await as('authenticated', USER, mv)).toEqual({ error: '42501' });
      });

      it('lets an admin delete any image', async () => {
        const del = `DELETE FROM storage.objects WHERE bucket_id = '${bucket}' AND name = '${folder}/${USER}-mine.jpg'`;
        expect(await as('authenticated', ADMIN, del)).toEqual({ rows: 1, data: [] });
      });
    });
  }

  it('refuses any signed-in write to zakat-images', async () => {
    expect(await as('authenticated', USER, insert('zakat-images', `${USER}-x.jpg`, USER))).toEqual({
      error: '42501',
    });
    expect(
      await as('authenticated', ADMIN, insert('zakat-images', `${ADMIN}-x.jpg`, ADMIN)),
    ).toEqual({ error: '42501' });
  });

  it('refuses any browser write to provider-certificates, even from an admin', async () => {
    for (const sub of [USER, ADMIN]) {
      expect(
        await as(
          'authenticated',
          sub,
          insert('provider-certificates', `certificates/${sub}-c.pdf`, sub),
        ),
      ).toEqual({ error: '42501' });
    }
    const del = `DELETE FROM storage.objects WHERE bucket_id = 'provider-certificates'`;
    expect(await as('authenticated', ADMIN, del)).toEqual({ rows: 0, data: [] });
  });

  it('lets a signed-in user read a certificate; a signed-out visitor reads none', async () => {
    const read = `SELECT name FROM storage.objects WHERE bucket_id = 'provider-certificates'`;
    expect(await as('authenticated', OTHER, read)).toEqual({
      rows: 1,
      data: [{ name: `certificates/${USER}-cert.pdf` }],
    });
    expect(await as('anon', null, read)).toEqual({ rows: 0, data: [] });
  });
});
