// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { parseStoragePublicUrl, providerCertificatePath } from '@/utils/storageUrl';

const STORAGE = 'https://ci-build-test.supabase.co/storage/v1/object/public';

describe('parseStoragePublicUrl', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ci-build-test.supabase.co');
  });

  it('ignores a ?query or #hash on a public URL and returns the object path', () => {
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images/providers/a%20b.jpg?t=1`)).toEqual({
      bucket: 'provider-images',
      path: 'providers/a b.jpg',
    });
    expect(parseStoragePublicUrl(`${STORAGE}/provider-certificates/c/x.pdf#page=2`)).toEqual({
      bucket: 'provider-certificates',
      path: 'c/x.pdf',
    });
  });

  it('returns null instead of throwing when the Storage URL setting is missing or malformed', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'not a url');
    expect(
      parseStoragePublicUrl('not a url/storage/v1/object/public/provider-images/x.jpg'),
    ).toBeNull();
  });

  it('rejects a path with .. segments, raw or percent-encoded', () => {
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images/../other-bucket/x.jpg`)).toBeNull();
    expect(
      parseStoragePublicUrl(`${STORAGE}/provider-images/%2e%2e/other-bucket/x.jpg`),
    ).toBeNull();
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images/a/%2E%2E/x.jpg`)).toBeNull();
  });

  it('rejects a path with backslashes, raw or percent-encoded, that URL parsing would turn into dot segments', () => {
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images\\..\\other/x.jpg`)).toBeNull();
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images/a/..\\x.jpg`)).toBeNull();
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images/a/..%5cx.jpg`)).toBeNull();
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images/a/..%5Cx.jpg`)).toBeNull();
  });

  it('rejects a path with a tab, CR or LF that URL parsing would drop', () => {
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images/a/.\t./x.jpg`)).toBeNull();
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images/a/.\r./x.jpg`)).toBeNull();
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images/a/.\n./x.jpg`)).toBeNull();
    expect(parseStoragePublicUrl(`${STORAGE}/provider-images/a/.%0a./x.jpg`)).toBeNull();
  });
});

describe('providerCertificatePath (#1044)', () => {
  const P = '123e4567-e89b-12d3-a456-426614174000';
  const OTHER = '22222222-2222-4222-8222-222222222222';
  const cert = (path: string) => `${STORAGE}/provider-certificates/${path}`;

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://ci-build-test.supabase.co');
  });

  it('returns the path of a file uploaded for this provider', () => {
    expect(providerCertificatePath(cert(`${P}/x.pdf`), P)).toBe(`${P}/x.pdf`);
  });

  it.each([
    ['..', `${P}/../${OTHER}/x.pdf`],
    ['%2e%2e', `${P}/%2e%2e/${OTHER}/x.pdf`],
    ['%252e%252e (decoded twice)', `${P}/%252e%252e/${OTHER}/x.pdf`],
    ['\\', `${P}/..\\${OTHER}/x.pdf`],
    ['an encoded %', `${P}/a%2525b.pdf`],
    ['an encoded ?', `${P}/x.pdf%3F.png`],
    ['an encoded #', `${P}/x.pdf%23.png`],
  ])('rejects a path with %s that stays under this provider’s prefix', (_label, path) => {
    expect(providerCertificatePath(cert(path), P)).toBeNull();
  });
});
