/** Allowed image file extensions (Plan 060 H-1: prevent MIME spoofing + SVG XSS) */
// Matches the provider-images bucket's allowed types (#1021: no gif).
export const ALLOWED_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
