'use client';
/* eslint-disable @next/next/no-img-element */

import { use, useEffect, useState } from 'react';
import { Icon } from '@iconify/react';
import { PageHeader } from '@/components/layout/PageHeader';
import { HeaderSpacer } from '@/components/layout/HeaderSpacer';
import { toast } from 'sonner';

import { FooterAction } from '@/components/ui/FooterAction';
import { IMAGE_TYPES, pickAllowedImages } from '@/lib/validations/image';
import { useLanguage } from '@/providers/LanguageProvider';
import { useBackOrParent } from '@/hooks/useBackOrFallback';
import { storedImageUrls } from '@/utils/imageUtils';
import type { z } from 'zod';
import type { communityServiceEditUpdateSchema } from '@/lib/validations/adminSchemas';

/**
 * Images sub-page for community service edit.
 *
 * Adapts the provider edit images sub-page (Plan 083 — M3):
 *  - Queries community_services table (not providers)
 *  - Reads community_service_images as TEXT[] directly — NO JSON.parse needed
 *    (provider_images is a JSON string; community_service_images is a native Postgres array)
 *  - Saves via /api/admin/edit-community-service with communityServiceImages as string[]
 *  - Uses admin_cs_edit_images_${id} localStorage key (not admin_edit_images_${id})
 */
export default function CsEditImagesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: communityServiceId } = use(params);
  const [images, setImages] = useState<File[]>([]);
  const [existingImageUrls, setExistingImageUrls] = useState<string[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  // Saving replaces the stored list, so it waits until the current photos are known.
  const [loadState, setLoadState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const goBack = useBackOrParent();
  const { t } = useLanguage();

  useEffect(() => {
    const loadExistingImages = async () => {
      try {
        // Admin API (service role): the browser client's RLS can hide a pending listing's row.
        const res = await fetch(`/api/admin/community-services/${communityServiceId}`);
        if (!res.ok) throw new Error(`load failed: ${res.status}`);
        const { data } = (await res.json()) as { data?: { provider_images?: unknown } };
        // Every stored shape must load, or the save would drop photos; an unknown shape counts as failed (#1285).
        const urls = storedImageUrls(data?.provider_images);
        if (!urls) throw new Error('unknown provider_images shape');
        setExistingImageUrls(urls);
        setLoadState('loaded');
      } catch (error) {
        console.error('Error loading existing images:', error);
        setLoadState('failed');
      }
    };

    void loadExistingImages();
  }, [communityServiceId]);

  useEffect(() => {
    return () => {
      images.forEach((file) => {
        const url = URL.createObjectURL(file);
        URL.revokeObjectURL(url);
      });
    };
  }, [images]);

  const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const newImages = pickAllowedImages(event.target.files, () =>
      toast.error(t('common.imageTooLargeOrType')),
    );
    if (newImages.length) setImages((prev) => [...prev, ...newImages]);
    // Lets the same file name be picked again.
    event.target.value = '';
  };

  const removeImage = (index: number, isExisting: boolean) => {
    if (isExisting) {
      setExistingImageUrls((prev) => prev.filter((_, i) => i !== index));
    } else {
      setImages((prev) => prev.filter((_, i) => i !== index));
    }
  };

  // The schema only takes https:// URLs; a stored entry that isn't blocks the save until it is removed.
  const hasInvalidStoredUrl = existingImageUrls.some((url) => !url.startsWith('https://'));
  const canSave = loadState === 'loaded' && !hasInvalidStoredUrl;

  const handleSave = async () => {
    if (!canSave) return;
    setIsUploading(true);
    try {
      const uploadedUrls: string[] = [];

      for (const imageFile of images) {
        const formData = new FormData();
        formData.append('file', imageFile);

        const res = await fetch('/api/admin/upload-image', {
          method: 'POST',
          body: formData,
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'Upload failed');
        }

        const { url } = await res.json();
        uploadedUrls.push(url);
      }

      const allImages = [...existingImageUrls, ...uploadedUrls];

      // Save via admin API with communityServiceImages as string[] (CS native format)
      const saveRes = await fetch('/api/admin/edit-community-service', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          communityServiceId,
          communityServiceImages: allImages.length > 0 ? allImages : null,
        } satisfies z.input<typeof communityServiceEditUpdateSchema>),
      });

      if (!saveRes.ok) {
        const errData = await saveRes.json().catch(() => ({}));
        throw new Error(errData.error || 'Failed to save');
      }

      // CS-specific localStorage key — store as JSON string for compatibility with parent form
      if (allImages.length > 0) {
        localStorage.setItem(
          `admin_cs_edit_images_${communityServiceId}`,
          JSON.stringify({ urls: allImages }),
        );
      } else {
        localStorage.removeItem(`admin_cs_edit_images_${communityServiceId}`);
      }

      toast.success(t('editProvider.editImages.success'));
      goBack();
    } catch (error) {
      console.error('Error saving images:', error);
      toast.error(t('editProvider.editImages.error'));
    } finally {
      setIsUploading(false);
    }
  };

  const allDisplayImages = [
    ...existingImageUrls.map((url, index) => ({ type: 'existing' as const, url, index })),
    ...images.map((file, index) => ({ type: 'new' as const, file, index })),
  ];

  return (
    <div className="h-screen-fix flex flex-col bg-gradient-to-b from-[#F5F5F5] to-[#FBFBFB]">
      <PageHeader
        title={t('editProvider.editImages.title')}
        variant="back-and-title"
        onBack={goBack}
      />
      {/* Phones only: from md the clearance is padding inside the scrolling main, so no band opens when the desktop header hides (#1122). */}
      <HeaderSpacer className="md:hidden" />

      <main className="flex-1 overflow-y-auto md:pt-page-header-clearance-md">
        <div className="px-safe-24 w-full pb-24 pt-8">
          <div className="flex w-full flex-col gap-4">
            <div className="relative">
              <input
                multiple
                accept={IMAGE_TYPES.join(',')}
                className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                type="file"
                onChange={handleImageUpload}
              />
              <button
                className="flex h-[54px] w-full flex-col items-start justify-center gap-4 rounded-[12px] border border-[#D4D4D4] bg-white p-4 hover:bg-gray-50"
                type="button"
              >
                <div className="flex h-6 w-full flex-row items-center gap-3 p-0">
                  <Icon className="h-6 w-6 text-[#232323]" icon="lucide:image-up" />
                  <span className="font-inter-tight text-base font-semibold leading-[19px] text-[#232323]">
                    {t('editProvider.editImages.uploadButton')}
                  </span>
                </div>
              </button>
            </div>
          </div>

          {loadState === 'failed' && (
            <p className="mt-6 text-sm text-red-600" role="alert">
              {t('editProvider.editImages.loadError')}
            </p>
          )}

          {loadState === 'loaded' && hasInvalidStoredUrl && (
            <p className="mt-6 text-sm text-red-600" role="alert">
              {t('editProvider.editImages.invalidStoredUrl')}
            </p>
          )}

          {allDisplayImages.length > 0 && (
            <div className="mt-8 flex w-full flex-col gap-4">
              <h3 className="text-sm font-medium text-[#232323]">
                {t('editProvider.editImages.selectedImages').replace(
                  '{{count}}',
                  allDisplayImages.length.toString(),
                )}
              </h3>
              <div className="grid grid-cols-2 gap-4">
                {allDisplayImages.map((item, idx) => {
                  const imageUrl =
                    item.type === 'existing' ? item.url : URL.createObjectURL(item.file);
                  return (
                    <div
                      key={idx}
                      className="relative h-[160px] w-full overflow-hidden rounded-[12px] bg-gray-100"
                    >
                      <img
                        alt={`Preview ${idx + 1}`}
                        className="h-full w-full object-cover"
                        src={imageUrl}
                        onError={(e) => {
                          console.error('Error loading image preview:', e);
                          e.currentTarget.style.display = 'none';
                        }}
                      />
                      <button
                        className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-[6px] border border-[#CDCDCD] bg-white/70 backdrop-blur-[1.25px]"
                        type="button"
                        onClick={() => {
                          if (item.type === 'new') {
                            URL.revokeObjectURL(imageUrl);
                          }
                          removeImage(item.index, item.type === 'existing');
                        }}
                      >
                        <Icon
                          className="h-4 w-4 text-[#232323]"
                          icon="material-symbols:close-rounded"
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {allDisplayImages.length === 0 && (
            <div className="mt-12 flex flex-1 flex-col items-center justify-center gap-4">
              <Icon className="h-16 w-16 text-gray-300" icon="lucide:image" />
              <div className="text-center">
                <p className="mb-2 text-sm text-gray-500">
                  {t('editProvider.editImages.noImagesSelected')}
                </p>
                <p className="text-xs text-gray-400">
                  {t('editProvider.editImages.clickToUpload')}
                </p>
              </div>
            </div>
          )}
        </div>
      </main>

      <FooterAction
        actionButton={{
          label: isUploading
            ? t('editProvider.editImages.saving')
            : t('editProvider.editImages.save'),
          icon: isUploading ? 'lucide:loader-2' : 'lucide:save',
          onClick: handleSave,
          variant: 'primary',
          disabled: isUploading || !canSave,
          loading: isUploading,
          'aria-label': t('editProvider.editImages.saveAria'),
        }}
      />
    </div>
  );
}
