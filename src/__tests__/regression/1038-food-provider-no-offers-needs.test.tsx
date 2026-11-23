// @vitest-environment jsdom
/**
 * Issue #1038: food providers are never asked for offers or needs, and a
 * missing offer never blocks saving one. Business (store) and community
 * (ummah) providers keep both rows as before.
 */

import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { ProviderFormData } from '@/providers/form-provider';

const categories = [
  { category_id: 'cat-food', name_de: 'Türkisch', applicable_section: 'food' },
  { category_id: 'cat-store', name_de: 'Kleidung', applicable_section: 'store' },
];

let formData: ProviderFormData;
const mockProviderOffersInsert = vi.fn();
let categorySection = 'food';

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        order: async () => ({ data: table === 'categories' ? categories : [], error: null }),
      }),
    }),
  },
}));

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'providers') {
        return {
          insert: async () => ({ error: null }),
          delete: () => ({ eq: async () => ({ error: null }) }),
          select: () => ({
            not: () => ({
              in: () => ({
                gt: () => ({
                  order: () => ({ limit: async () => ({ data: [], error: null }) }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'provider_offers' || table === 'provider_needs') {
        return {
          delete: () => ({ eq: async () => ({ error: null }) }),
          insert: async (rows: unknown) => {
            mockProviderOffersInsert(table, rows);
            return { error: null };
          },
        };
      }
      if (table === 'badge_types') {
        return { select: () => ({ in: async () => ({ data: [], error: null }) }) };
      }
      return {
        insert: async () => ({ error: null }),
        upsert: async () => ({ error: null }),
        select: () => ({
          eq: () => ({
            single: async () => ({ data: { applicable_section: categorySection }, error: null }),
          }),
        }),
      };
    },
  }),
}));

vi.mock('@/providers/form-provider', () => ({
  useFormData: () => ({ formData, updateFormData: vi.fn(), clearFormData: vi.fn() }),
}));
vi.mock('@/providers/auth-provider', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ t: (key: string) => key, language: 'de' }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@iconify/react', () => ({ Icon: () => null }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('@/components/ui/AddressAutocomplete', () => ({ AddressAutocomplete: () => null }));

import { ProviderCreateForm } from '@/features/providers/ProviderCreateForm';
import { UnifiedProviderCreateForm } from '@/features/providers/UnifiedProviderCreateForm';
import { ownerSubmissionSchema } from '@/lib/validations/submissionSchemas';
import {
  createProviderOrServiceServer,
  type CreateProviderPayload,
} from '@/features/providers/services/create-provider.server';
import { listingTypeForCategory } from '@/features/providers/utils/listingType';

function baseFormData(over: Partial<ProviderFormData> = {}): ProviderFormData {
  return {
    creationMode: 'owner',
    entityType: 'provider',
    title: 'Bistro Nur',
    category: 'cat-food',
    description: '',
    isOnlineBusiness: false,
    street: 'Hauptstr. 1',
    zip: '10115',
    city: 'Berlin',
    country: 'Deutschland',
    latitude: null,
    longitude: null,
    showAddress: true,
    website: '',
    instagram: '',
    phone: '',
    email: '',
    offers_ids: [],
    needs_ids: [],
    images: [new File(['x'], 'x.png')],
    selectedCommunityServiceIds: [],
    tags: [],
    socialCategory: '',
    socialTitle: '',
    socialDescription: '',
    no_alcohol: true,
    no_pork: true,
    no_gambling: true,
    verification_method: 'online',
    has_certificate: false,
    certificate_file: null,
    certificate_url: '',
    ...over,
  };
}

/** A food or store owner submission carrying one offer and one need. */
function serverPayload(): CreateProviderPayload {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { images, certificate_file, ...payload } = baseFormData({
    offers_ids: ['o-1'],
    needs_ids: ['n-1'],
  });
  return payload;
}

beforeEach(() => {
  vi.clearAllMocks();
  formData = baseFormData();
  categorySection = 'food';
});

describe('listing type of a category', () => {
  it('uses the applicable section when it names a listing type', () => {
    expect(listingTypeForCategory({ applicable_section: 'store' })).toBe('store');
  });

  it('falls back to the slug map for "all" categories', () => {
    expect(
      listingTypeForCategory({ applicable_section: 'all', name_de: 'Gemeinschaft & Spenden' }),
    ).toBe('ummah');
  });

  it('returns null when an "all" category cannot be mapped', () => {
    expect(listingTypeForCategory({ applicable_section: 'all', name_de: 'Unbekannt' })).toBeNull();
  });
});

describe('mobile create form (ProviderCreateForm)', () => {
  it('when I create a food provider, I am not asked for offers or needs', async () => {
    render(<ProviderCreateForm />);
    await screen.findByText('Türkisch');
    expect(screen.queryByText('create.basics.whatIOffer')).toBeNull();
    expect(screen.queryByText('create.basics.whatILookingFor')).toBeNull();
  });

  it('when I continue a food provider without offers, Next is not blocked', async () => {
    render(<ProviderCreateForm />);
    await screen.findByText('Türkisch');
    expect(screen.getByRole('button', { name: /common.next/ })).toBeEnabled();
  });

  it('when I create a business provider, the offers and needs rows still appear', async () => {
    formData = baseFormData({ category: 'cat-store' });
    render(<ProviderCreateForm />);
    expect(await screen.findByText('create.basics.whatIOffer')).toBeInTheDocument();
    expect(screen.getByText('create.basics.whatILookingFor')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /common.next/ })).toBeDisabled();
  });
});

describe('desktop create form (UnifiedProviderCreateForm)', () => {
  it('when I create a food provider, I am not asked for offers or needs', async () => {
    render(<UnifiedProviderCreateForm />);
    await screen.findByText('Türkisch');
    expect(screen.queryByText('create.basics.whatIOffer')).toBeNull();
    expect(screen.queryByText('create.basics.whatILookingFor')).toBeNull();
  });

  it('when I save a food provider without offers, the save is not blocked', async () => {
    render(<UnifiedProviderCreateForm />);
    await screen.findByText('Türkisch');
    expect(screen.getByRole('button', { name: 'create.media.registerProvider' })).toBeEnabled();
  });

  it('when I create a business provider, the offers and needs rows still appear', async () => {
    formData = baseFormData({ category: 'cat-store' });
    render(<UnifiedProviderCreateForm />);
    expect(await screen.findByText('create.basics.whatIOffer')).toBeInTheDocument();
    expect(screen.getByText('create.basics.whatILookingFor')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'create.media.registerProvider' })).toBeDisabled(),
    );
  });
});

describe('final submit (/create/media and desktop)', () => {
  it('when I save a food provider without offers, the owner schema does not block it', () => {
    expect(ownerSubmissionSchema.safeParse(baseFormData()).success).toBe(true);
  });

  it('when a food provider is saved, no offers or needs are written for it', async () => {
    await createProviderOrServiceServer({
      formData: serverPayload(),
      actor: { userId: 'user-1', isOwner: true },
    });
    expect(mockProviderOffersInsert).not.toHaveBeenCalled();
  });

  it('when a business provider is saved, its offers and needs are still written', async () => {
    categorySection = 'store';
    await createProviderOrServiceServer({
      formData: serverPayload(),
      actor: { userId: 'user-1', isOwner: true },
    });
    expect(mockProviderOffersInsert).toHaveBeenCalledWith('provider_offers', expect.anything());
    expect(mockProviderOffersInsert).toHaveBeenCalledWith('provider_needs', expect.anything());
  });
});
