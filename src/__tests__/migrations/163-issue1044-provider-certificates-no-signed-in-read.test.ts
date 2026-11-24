import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const migration = (file: string) =>
  readFileSync(join(__dirname, '../../../supabase/migrations', file), 'utf-8');
const M160 = migration('160_issue1021_storage_policies.sql');
const M163 = migration('163_issue1044_provider_certificates_no_signed_in_read.sql');

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

// Minimal stand-in for Supabase's storage schema and auth.uid(), as in the migration 160 test;
// scripts/db/test-storage-policies.sql runs the same checks against the real storage schema.
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA auth;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
    AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE SCHEMA storage;
  CREATE TABLE storage.buckets (
    id text PRIMARY KEY, name text NOT NULL, public boolean DEFAULT false,
    file_size_limit bigint, allowed_mime_types text[]
  );
  CREATE TABLE storage.objects (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bucket_id text, name text, owner uuid, owner_id text
  );
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  CREATE TABLE public.users (user_id uuid PRIMARY KEY, role text NOT NULL DEFAULT 'user');
  INSERT INTO public.users VALUES ('${USER}', 'user'), ('${OTHER}', 'user');
  GRANT USAGE ON SCHEMA auth, storage, public TO anon, authenticated;
  GRANT ALL ON storage.objects, storage.buckets TO anon, authenticated;
  GRANT SELECT ON public.users TO anon, authenticated;
  INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES
    ('provider-images', 'providers/${USER}-mine.jpg', '${USER}'),
    ('provider-certificates', 'certificates/${USER}-cert.pdf', NULL),
    ('provider-certificates', 'certificates/${OTHER}-cert.pdf', NULL);
`;

describe('migration 163: no signed-in read on provider-certificates (#1044)', () => {
  let db: PGlite;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(SCHEMA);
    await db.exec(M160);
    await db.exec(M163);
  }, 60_000);

  async function select(role: 'anon' | 'authenticated', sub: string | null, sql: string) {
    await db.exec('BEGIN');
    try {
      await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [sub ?? '']);
      await db.exec(`SET LOCAL ROLE ${role}`);
      return (await db.query(sql)).rows;
    } finally {
      await db.exec('ROLLBACK');
    }
  }

  const certificates = `SELECT name FROM storage.objects WHERE bucket_id = 'provider-certificates'`;

  it('when I am signed in and list or sign objects in provider-certificates, I get nothing', async () => {
    // Listing and createSignedUrl both read storage.objects as the caller.
    expect(await select('authenticated', OTHER, certificates)).toEqual([]);
    expect(await select('authenticated', USER, certificates)).toEqual([]);
    expect(await select('anon', null, certificates)).toEqual([]);
  });

  it('keeps the owner read on the image buckets', async () => {
    expect(
      await select(
        'authenticated',
        USER,
        `SELECT name FROM storage.objects WHERE bucket_id = 'provider-images'`,
      ),
    ).toEqual([{ name: `providers/${USER}-mine.jpg` }]);
  });

  it('runs twice without error', async () => {
    await expect(db.exec(M163)).resolves.toBeDefined();
  });
});
