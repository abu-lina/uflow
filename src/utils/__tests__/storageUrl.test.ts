// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { parseStoragePublicUrl } from '@/utils/storageUrl';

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
});
