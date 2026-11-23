// @vitest-environment jsdom
/**
 * #1021: browser upload paths match the Storage policies in migration 160.
 * Image names carry the uploader's id; provider-certificates takes no browser writes.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const mockUpload = vi.fn();

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ single: async () => ({ data: { provider_images: null }, error: null }) }),
      }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
    storage: {
      from: () => ({
        upload: (...args: unknown[]) => mockUpload(...args),
        getPublicUrl: (path: string) => ({
          data: { publicUrl: `https://cdn.example.com/${path}` },
        }),
      }),
    },
  },
}));
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  use: <T,>(x: T): T => x,
}));
vi.mock('@/providers/auth-provider', () => ({ useAuth: () => ({ user: { id: USER_ID } }) }));
vi.mock('@/providers/LanguageProvider', () => ({ useLanguage: () => ({ t: (k: string) => k }) }));
vi.mock('@/hooks/useBackOrFallback', () => ({ useBackOrParent: () => vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@iconify/react', () => ({ Icon: () => null }));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/components/layout/HeaderSpacer', () => ({ HeaderSpacer: () => null }));
vi.mock('@/components/ui/FooterAction', () => ({
  FooterAction: ({
    actionButton,
  }: {
    actionButton: { onClick: () => void; 'aria-label': string };
  }) => (
    <button aria-label={actionButton['aria-label']} onClick={actionButton.onClick} type="button" />
  ),
}));

import { validateCertificateFile } from '@/lib/validations/certificate';
import { IMAGE_MAX_BYTES, IMAGE_TYPES, pickAllowedImages } from '@/lib/validations/image';
import { toast } from 'sonner';
import EditImagesPage from '@/app/(public)/profile/providers/[provider_id]/edit/images/page';

describe('#1021 profile edit images page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUpload.mockResolvedValue({ error: null });
  });

  it('uploads an image whose file name starts with my user id', async () => {
    const params = { provider_id: 'p-1' } as unknown as Promise<{ provider_id: string }>;
    const { container } = render(<EditImagesPage params={params} />);
    const save = await screen.findByLabelText('editProvider.editImages.saveAria');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, {
      target: { files: [new File(['x'], 'photo.png', { type: 'image/png' })] },
    });

    fireEvent.click(save);

    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    expect(mockUpload.mock.calls[0][0]).toMatch(new RegExp(`^providers/${USER_ID}-`));
  });

  it('drops an image type the bucket refuses, shows an error and uploads only the rest', async () => {
    const params = { provider_id: 'p-1' } as unknown as Promise<{ provider_id: string }>;
    const { container } = render(<EditImagesPage params={params} />);
    const save = await screen.findByLabelText('editProvider.editImages.saveAria');
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input.accept).toBe('image/jpeg,image/png,image/webp');
    fireEvent.change(input, {
      target: {
        files: [
          new File(['x'], 'anim.gif', { type: 'image/gif' }),
          new File(['x'], 'photo.webp', { type: 'image/webp' }),
        ],
      },
    });

    expect(toast.error).toHaveBeenCalledWith('common.imageTooLargeOrType');
    fireEvent.click(save);
    await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1));
    expect(mockUpload.mock.calls[0][0]).toMatch(/\.webp$/);
  });
});

describe('#1021 image pickers match the image buckets (jpeg, png, webp, 5 MB)', () => {
  const file = (type: string, size = 1) => new File([new Uint8Array(size)], 'f', { type });

  it('keeps allowed images and reports the refused ones', () => {
    const onRejected = vi.fn();
    const ok = IMAGE_TYPES.map((type) => file(type));
    const picked = pickAllowedImages(
      [...ok, file('image/gif'), file('image/heic'), file('image/png', IMAGE_MAX_BYTES + 1)],
      onRejected,
    );
    expect(picked).toEqual(ok);
    expect(onRejected).toHaveBeenCalledTimes(1);
  });

  it('does not report anything when every image is allowed', () => {
    const onRejected = vi.fn();
    expect(pickAllowedImages([file('image/jpeg', IMAGE_MAX_BYTES)], onRejected)).toHaveLength(1);
    expect(pickAllowedImages(null, onRejected)).toEqual([]);
    expect(onRejected).not.toHaveBeenCalled();
  });

  it.each([
    'app/(public)/create/media/images/page.tsx',
    'app/(public)/profile/providers/[provider_id]/edit/images/page.tsx',
    'app/(dashboard)/dashboard/providers/[id]/edit/images/page.tsx',
    'app/(dashboard)/dashboard/community-services/[id]/edit/images/page.tsx',
  ])('%s filters picked files through the shared image check', (page) => {
    const src = readFileSync(resolve(__dirname, '../..', page), 'utf-8');
    expect(src).toContain("accept={IMAGE_TYPES.join(',')}");
    expect(src).toContain('pickAllowedImages(');
    // Re-picking the same file name must fire onChange again.
    expect(src).toContain("event.target.value = '';");
    expect(src).not.toContain('accept="image/*"');
  });
});

describe('#1021 client certificate check matches the upload route', () => {
  it('accepts jpeg, png, webp and pdf; refuses other image types', () => {
    const file = (type: string) => new File(['x'], 'c', { type });
    for (const type of ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']) {
      expect(validateCertificateFile(file(type))).toBe('ok');
    }
    for (const type of ['image/gif', 'image/heic', 'image/svg+xml']) {
      expect(validateCertificateFile(file(type))).toBe('invalidType');
    }
  });
});

describe('#1021 no browser path writes to provider-certificates', () => {
  const SRC = resolve(__dirname, '../..');

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) return entry === '__tests__' ? [] : sourceFiles(full);
      return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
    });
  }

  it('only server routes under src/app/api upload to provider-certificates', () => {
    const writers = sourceFiles(SRC)
      .filter((f) => {
        const src = readFileSync(f, 'utf-8');
        return src.includes("'provider-certificates'") && /\.upload\(/.test(src);
      })
      .map((f) => relative(SRC, f));

    expect(writers).toEqual(['app/api/admin/upload-certificate/route.ts']);
  });
});
