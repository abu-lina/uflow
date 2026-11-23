/**
 * #1021: POST /api/admin/upload-image takes only what the provider-images bucket takes
 * (jpeg, png, webp, 5 MB), so a refusal is a clear 400 instead of a Storage 500.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/getUserFromCookie', () => ({
  getUserFromCookie: vi.fn(async () => ({ id: 'admin-1' })),
}));
vi.mock('@/lib/auth/roles', () => ({ isAdminOrModerator: vi.fn(async () => true) }));
vi.mock('@/lib/rate-limit', () => ({
  getClientIdentifier: vi.fn(() => 'admin-1'),
  rateLimiters: { adminReview: { perHour: () => true, perMinute: () => true } },
}));
vi.mock('@/lib/logging/structuredLogger', () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
  getRequestMetadata: vi.fn(() => ({})),
}));
const mockUpload = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    storage: {
      from: () => ({
        upload: mockUpload,
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
      }),
    },
  }),
}));

import { POST } from '@/app/api/admin/upload-image/route';

function upload(name: string, type: string, size = 10) {
  const form = new FormData();
  form.set('file', new File([new Uint8Array(size)], name, { type }));
  return POST(
    new Request('http://localhost/api/admin/upload-image', { method: 'POST', body: form }),
  );
}

describe('POST /api/admin/upload-image: same types and size as the bucket (#1021)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpload.mockResolvedValue({ error: null });
  });

  it.each([
    ['photo.jpg', 'image/jpeg'],
    ['photo.png', 'image/png'],
    ['photo.webp', 'image/webp'],
  ])('uploads %s', async (name, type) => {
    const res = await upload(name, type);
    expect(res.status).toBe(200);
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['anim.gif', 'image/gif'],
    ['photo.jpg', 'image/avif'],
    ['photo.jpg', 'image/heic'],
  ])('refuses %s (%s) with a 400 before Storage', async (name, type) => {
    const res = await upload(name, type);
    expect(res.status).toBe(400);
    expect(mockUpload).not.toHaveBeenCalled();
  });

  it('refuses a file over 5 MB with a 400 before Storage', async () => {
    const res = await upload('big.jpg', 'image/jpeg', 5 * 1024 * 1024 + 1);
    expect(res.status).toBe(400);
    expect(mockUpload).not.toHaveBeenCalled();
  });
});
