/**
 * Validation schemas for admin API endpoints
 */

import { z } from 'zod';
import { sanitizeTextInput } from '@/utils/sanitizeInput';
import { STORE_HALAL_QUESTIONS } from '@/features/admin/utils/storeHalal';

// #1319: the eight store answers, tri-state; strict so no other column can ride along.
const storeAnswersSchema = z
  .object(
    Object.fromEntries(
      STORE_HALAL_QUESTIONS.map((q) => [q, z.boolean().nullable().optional()]),
    ) as Record<(typeof STORE_HALAL_QUESTIONS)[number], z.ZodOptional<z.ZodNullable<z.ZodBoolean>>>,
  )
  .strict()
  .optional();

/**
 * Provider review update schema
 *
 * Plan 059/062: reviewFeedback is required when reviewStatus is 'rejected'.
 * For 'approved' and 'needs_revision', feedback remains optional.
 */
export const providerReviewUpdateSchema = z
  .object({
    providerId: z.string().uuid('Invalid provider ID format'),
    reviewStatus: z.enum(['approved', 'rejected', 'needs_revision'], {
      error: 'reviewStatus must be one of: approved, rejected, needs_revision',
    }),
    reviewFeedback: z.string().max(5000).optional().nullable(),
    expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
    // #548: the halal check page submits the answers it is showing so one
    // request persists them together with the status change. Tri-state:
    // an explicit null ("not sure") must survive validation.
    halal: z
      .object({
        noAlcohol: z.boolean().nullable().optional(),
        noPork: z.boolean().nullable().optional(),
        noGambling: z.boolean().nullable().optional(),
        verificationMethod: z.enum(['online', 'onsite']).nullable().optional(),
        hasCertificate: z.boolean().optional(),
        certificateUrl: z.string().url().max(2000).nullable().optional(),
        storeAnswers: storeAnswersSchema,
      })
      .optional(),
  })
  .refine(
    (data) => {
      if (data.reviewStatus === 'rejected') {
        return typeof data.reviewFeedback === 'string' && data.reviewFeedback.trim().length > 0;
      }
      return true;
    },
    {
      message:
        'Rejection reason is required. Please provide feedback explaining why this provider is being rejected.',
      path: ['reviewFeedback'],
    },
  );

const menuItemSchema = z.object({
  name_de: z.string().min(1),
  name_en: z.string().nullable().optional(),
  description_de: z.string().nullable().optional(),
  price_cents: z.number().int().min(0).nullable().optional(),
  category: z.string().nullable().optional(),
  sort_order: z.number().int().min(0),
  is_available: z.boolean(),
});

const deliveryLinkSchema = z.object({
  platform: z.enum(['wolt', 'lieferando', 'ubereats', 'website']),
  platform_url: z.string().url(),
  platform_slug: z.string().optional(),
  is_active: z.boolean(),
});

const locationSchema = z.object({
  location_id: z.string(),
  location_name: z.string().nullable().optional(),
  address_street: z.string().nullable().optional(),
  address_zip: z.string().nullable().optional(),
  address_city: z.string().nullable().optional(),
  address_country: z.string().nullable().optional(),
  contact_phone: z.string().nullable().optional(),
  is_primary: z.boolean(),
});

/**
 * Provider edit update schema (admin/moderator editing provider fields)
 */
export const providerEditUpdateSchema = z.object({
  providerId: z.string().uuid('Invalid provider ID format'),
  providerName: z.string().min(1).max(200).optional(),
  providerDescription: z.string().max(5000).nullable().optional(),
  categoryId: z.string().uuid().optional(),
  listingType: z.enum(['food', 'store', 'ummah']).nullable().optional(),
  addressStreet: z.string().max(500).nullable().optional(),
  addressZip: z.string().max(20).nullable().optional(),
  addressCity: z.string().max(200).nullable().optional(),
  addressCountry: z.string().max(200).nullable().optional(),
  contactEmail: z.string().email().max(320).nullable().optional(),
  contactPhone: z.string().max(50).nullable().optional(),
  socialWebsite: z.string().url().max(2000).nullable().optional(),
  socialInstagram: z.string().max(200).nullable().optional(),
  providerImages: z
    .string()
    .max(10000)
    .nullable()
    .optional()
    .refine(
      (val) => {
        if (val === null || val === undefined) return true;
        try {
          const parsed = JSON.parse(val);
          // Accept null/empty objects and arrays as valid (treat as 'no images')
          if (parsed === null) return true;
          if (Array.isArray(parsed)) return parsed.every((u: unknown) => typeof u === 'string');
          if (typeof parsed === 'object') {
            // Accept { urls: string[] } or empty object
            if (!('urls' in parsed)) return Object.keys(parsed).length === 0;
            return (
              Array.isArray(parsed.urls) && parsed.urls.every((u: unknown) => typeof u === 'string')
            );
          }
          return false;
        } catch {
          return false;
        }
      },
      { message: 'providerImages must be valid JSON' },
    ),
  communityServiceIds: z.array(z.string().uuid()).optional(),
  // #254: replace-list of Secondary Category ids; 4 secondaries + 1 primary = 5 max.
  secondaryCategoryIds: z.array(z.string().uuid()).max(4).optional(),
  openingHours: z.any().optional(),
  verificationMethod: z.enum(['online', 'onsite']).nullable().optional(),
  hasCertificate: z.boolean().optional(),
  certificateUrl: z.string().url().max(2000).nullable().optional(),
  // Tri-state (#415): NULL round-trips so "not sure" stays unknown.
  noAlcohol: z.boolean().nullable().optional(),
  noPork: z.boolean().nullable().optional(),
  noGambling: z.boolean().nullable().optional(),
  storeAnswers: storeAnswersSchema,
  muslimOwned: z.boolean().optional(),
  hasPrayerSpace: z.boolean().optional(),
  familyFriendly: z.boolean().optional(),
  womenFriendly: z.boolean().optional(),
  childrenFriendly: z.boolean().optional(),
  makesDonations: z.boolean().optional(),
  hasParking: z.boolean().optional(),
  economicSolidarity: z.boolean().optional(),
  menuItems: z.array(menuItemSchema).optional(),
  deliveryLinks: z.array(deliveryLinkSchema).optional(),
  // #1370: each sent location can trigger a geocoder lookup; cap the list.
  locations: z.array(locationSchema).max(50).optional(),
});

/**
 * Community service edit update schema (admin/moderator editing community service fields)
 * Plan 083 — M1
 *
 * Images are stored as Postgres TEXT[] (native array), not JSON string.
 * The adapter layer (M2 edit page) converts between TEXT[] and JSON string
 * for the ProviderEditForm, but the API contract uses the native format.
 */
export const communityServiceEditUpdateSchema = z.object({
  communityServiceId: z.string().uuid('Invalid community service ID format'),
  // Checked after the same cleaning the service applies, so "   " or "<b></b>" cannot store an empty name.
  serviceName: z
    .string()
    .max(200)
    .refine((name) => sanitizeTextInput(name).length > 0, 'Name is required')
    .optional(),
  serviceDescription: z.string().max(5000).nullable().optional(),
  categoryId: z.string().uuid().optional(),
  addressStreet: z.string().max(500).nullable().optional(),
  addressZip: z.string().max(20).nullable().optional(),
  addressCity: z.string().max(200).nullable().optional(),
  addressCountry: z.string().max(200).nullable().optional(),
  contactEmail: z.string().email().max(320).nullable().optional(),
  contactPhone: z.string().max(50).nullable().optional(),
  socialWebsite: z.string().url().max(2000).nullable().optional(),
  socialInstagram: z.string().max(200).nullable().optional(),
  // https only: no javascript:, data: or plain http: links in stored photos.
  communityServiceImages: z
    .array(z.string().url().startsWith('https://'))
    .max(20)
    .nullable()
    .optional(),
});

/**
 * Community service review update schema (admin/moderator setting review status)
 * Plan 083 — M1
 *
 * Mirrors providerReviewUpdateSchema with community-service-specific field names.
 */
export const communityServiceReviewUpdateSchema = z
  .object({
    communityServiceId: z.string().uuid('Invalid community service ID format'),
    reviewStatus: z.enum(['approved', 'rejected', 'needs_revision'], {
      error: 'reviewStatus must be one of: approved, rejected, needs_revision',
    }),
    reviewFeedback: z.string().max(5000).optional().nullable(),
    expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
  })
  .refine(
    (data) => {
      if (data.reviewStatus === 'rejected') {
        return typeof data.reviewFeedback === 'string' && data.reviewFeedback.trim().length > 0;
      }
      return true;
    },
    {
      message:
        'Rejection reason is required. Please provide feedback explaining why this community service is being rejected.',
      path: ['reviewFeedback'],
    },
  );
