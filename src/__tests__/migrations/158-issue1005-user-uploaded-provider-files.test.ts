import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const MIGRATION = readFileSync(
  join(__dirname, '../../../supabase/migrations/158_issue1005_user_uploaded_provider_files.sql'),
  'utf-8',
);

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

// Minimal stand-in for Supabase's storage.objects (owner_id is the uploader's auth uid as text; owner is the legacy uuid column).
const SCHEMA = `
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA storage;
  CREATE TABLE storage.objects (bucket_id text, name text, owner_id text, owner uuid);
  INSERT INTO storage.objects VALUES
    ('provider-images', 'providers/mine.jpg', '${USER}', NULL),
    ('provider-images', 'providers/legacy.jpg', NULL, '${USER}'),
    ('provider-certificates', 'certificates/mine.pdf', '${USER}', NULL),
    ('community-service-images', 'community-services/mine.jpg', '${USER}', NULL),
    ('provider-images', 'providers/theirs.jpg', '${OTHER}', NULL),
    ('provider-images', 'providers/admin.jpg', NULL, NULL);
`;

const CALL = `SELECT bucket_id, name FROM public.user_uploaded_provider_files($1) ORDER BY bucket_id, name`;

describe('migration 158: user_uploaded_provider_files (#1005)', () => {
  let db: PGlite;

  // Booting PGlite (WASM Postgres) can exceed the 10s hook default under full-suite load.
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(SCHEMA);
    await db.exec(MIGRATION);
  }, 60_000);

  async function callAs(role: string) {
    await db.exec(`SET ROLE ${role}`);
    try {
      return await db.query(CALL, [USER]);
    } finally {
      await db.exec('RESET ROLE');
    }
  }

  it('service_role gets only the files the user uploaded to provider-images and provider-certificates', async () => {
    const res = await callAs('service_role');
    expect(res.rows).toEqual([
      { bucket_id: 'provider-certificates', name: 'certificates/mine.pdf' },
      { bucket_id: 'provider-images', name: 'providers/legacy.jpg' },
      { bucket_id: 'provider-images', name: 'providers/mine.jpg' },
    ]);
  });

  it.each(['anon', 'authenticated'])('%s is refused', async (role) => {
    await expect(callAs(role)).rejects.toThrow(/permission denied/);
  });

  it('runs as SECURITY DEFINER with a fixed search_path', async () => {
    const res = await db.query<{ prosecdef: boolean; proconfig: string[] }>(
      `SELECT prosecdef, proconfig FROM pg_proc WHERE proname = 'user_uploaded_provider_files'`,
    );
    expect(res.rows).toEqual([{ prosecdef: true, proconfig: ['search_path=""'] }]);
  });
});
