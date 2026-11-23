/**
 * Image upload constraints (#1021). Same types and size as the provider-images and
 * community-service-images buckets (migration 160) and /api/admin/upload-image.
 */

export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

export function isImageAllowed(file: File): boolean {
  return IMAGE_TYPES.includes(file.type) && file.size <= IMAGE_MAX_BYTES;
}

/** Keeps the picked files the buckets accept; calls onRejected once if any were dropped. */
export function pickAllowedImages(files: FileList | File[] | null, onRejected: () => void): File[] {
  const picked = Array.from(files ?? []);
  const allowed = picked.filter(isImageAllowed);
  if (allowed.length < picked.length) onRejected();
  return allowed;
}
