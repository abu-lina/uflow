// @vitest-environment jsdom
/**
 * Issue #1038: food providers are never asked for offers or needs, and a
 * missing offer never blocks saving one. Business (store) and community
 * (ummah) providers keep both rows as before.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ProviderFormData } from '@/providers/form-provider';

const categories = [
  { category_id: 'cat-food', name_de: 'Türkisch', applicable_section: 'food' },
  { category_id: 'cat-store', name_de: 'Kleidung', applicable_section: 'store' },
];

type CategoriesResult = { data: typeof categories | null; error: { message: string } | null };
const loadedCategories = async (): Promise<CategoriesResult> => ({ data: categories, error: null });

let formData: ProviderFormData;
const mockProviderOffersInsert = vi.fn();
const mockCreateProviderOrService = vi.fn();
let categorySection = 'food';
let fetchCategories: () => Promise<CategoriesResult> = loadedCategories;
let providerListingType = 'food';
const mockReplace = vi.fn();

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        order: () =>
          table === 'categories' ? fetchCategories() : Promise.resolve({ data: [], error: null }),
        eq: (_column: string, id: string) => ({
          maybeSingle: async () => ({
            data: categories.find((c) => c.category_id === id) ?? null,
            error: null,
          }),
          single: async () => ({ data: { listing_type: providerListingType }, error: null }),
        }),
      }),
    }),
  },
}));

vi.mock('@/features/providers/services/mutations', () => ({
  createProviderOrService: (...args: unknown[]) => mockCreateProviderOrService(...args),
}));

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: () => ({
    rpc: async (_fn: string, a: { p_city: string }) => ({ data: a.p_city, error: null }), // canonical_city stand-in (#1368)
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
const router = { push: vi.fn(), replace: (...args: unknown[]) => mockReplace(...args) };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@iconify/react', () => ({ Icon: () => null }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('@/components/ui/AddressAutocomplete', () => ({ AddressAutocomplete: () => null }));

import { toast } from 'sonner';
import { ProviderCreateForm } from '@/features/providers/ProviderCreateForm';
import MediaUploadPage from '@/app/(public)/create/media/page';
import { UnifiedProviderCreateForm } from '@/features/providers/UnifiedProviderCreateForm';
import { ownerSubmissionSchema } from '@/lib/validations/submissionSchemas';
import {
  createProviderOrServiceServer,
  type CreateProviderPayload,
} from '@/features/providers/services/create-provider.server';
import { hasOffersAndNeeds, listingTypeForCategory } from '@/features/providers/utils/listingType';
import { useRedirectFoodProvider } from '@/features/providers/hooks/useRedirectFoodProvider';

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
  fetchCategories = loadedCategories;
});

const neverResolves = () => new Promise<CategoriesResult>(() => {});
const failedFetch = async (): Promise<CategoriesResult> => ({
  data: null,
  error: { message: 'network down' },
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

describe('offers and needs for a category', () => {
  it('is unknown while the category is not loaded or not found', () => {
    expect(hasOffersAndNeeds(undefined)).toBeNull();
  });

  it('food and unmapped "all" categories have none', () => {
    expect(hasOffersAndNeeds({ applicable_section: 'food' })).toBe(false);
    expect(hasOffersAndNeeds({ applicable_section: 'all', name_de: 'Unbekannt' })).toBe(false);
  });

  it('store and ummah categories have them', () => {
    expect(hasOffersAndNeeds({ applicable_section: 'store' })).toBe(true);
    expect(hasOffersAndNeeds({ applicable_section: 'ummah' })).toBe(true);
  });
});

describe('mobile create form (ProviderCreateForm)', () => {
  it('while categories load, the rows are hidden and Next stays disabled', async () => {
    fetchCategories = neverResolves;
    render(<ProviderCreateForm />);
    expect(screen.queryByText('create.basics.whatIOffer')).toBeNull();
    expect(screen.getByRole('button', { name: /common.next/ })).toBeDisabled();
  });

  it('when the categories fetch fails, Next stays disabled', async () => {
    fetchCategories = failedFetch;
    formData = baseFormData({ category: 'cat-store' });
    render(<ProviderCreateForm />);
    await waitFor(() => expect(screen.getByRole('button', { name: /common.next/ })).toBeDisabled());
    expect(screen.queryByText('create.basics.whatIOffer')).toBeNull();
  });

  it('when I switch back to a business category, leftover offers still count', async () => {
    formData = baseFormData({ category: 'cat-store', offers_ids: ['o-1'] });
    render(<ProviderCreateForm />);
    expect(await screen.findByText('create.basics.whatIOffer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /common.next/ })).toBeEnabled();
  });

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
  const registerButton = () =>
    screen.getByRole('button', { name: 'create.media.registerProvider' });

  it('while categories load, the rows are hidden and Register stays disabled', async () => {
    fetchCategories = neverResolves;
    render(<UnifiedProviderCreateForm />);
    expect(screen.queryByText('create.basics.whatIOffer')).toBeNull();
    expect(registerButton()).toBeDisabled();
  });

  it('when the categories fetch fails, Register stays disabled', async () => {
    fetchCategories = failedFetch;
    formData = baseFormData({ category: 'cat-store' });
    render(<UnifiedProviderCreateForm />);
    await waitFor(() => expect(registerButton()).toBeDisabled());
    expect(screen.queryByText('create.basics.whatIOffer')).toBeNull();
  });

  it('when I submit a business provider without offers, I am told offers are required', async () => {
    formData = baseFormData({ category: 'cat-store' });
    render(<UnifiedProviderCreateForm />);
    await screen.findByText('create.basics.whatIOffer');
    // The button is disabled, so dispatch the form submit (e.g. Enter in a field).
    fireEvent.submit(registerButton());
    expect(toast.error).toHaveBeenCalledWith('submissionValidation.fieldRequired');
    expect(mockCreateProviderOrService).not.toHaveBeenCalled();
  });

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
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await createProviderOrServiceServer({
      formData: serverPayload(),
      actor: { userId: 'user-1', isOwner: true },
    });
    expect(mockProviderOffersInsert).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'offers_needs_dropped_for_food', offers: 1, needs: 1 }),
    );
    warn.mockRestore();
  });

  it('an owner cannot save a business provider without offers', async () => {
    categorySection = 'store';
    await expect(
      createProviderOrServiceServer({
        formData: { ...serverPayload(), offers_ids: [] },
        actor: { userId: 'user-1', isOwner: true },
      }),
    ).rejects.toMatchObject({ code: 'OFFERS_REQUIRED' });
  });

  it('a recommendation of a business provider without offers is still saved', async () => {
    categorySection = 'store';
    await expect(
      createProviderOrServiceServer({
        formData: { ...serverPayload(), creationMode: 'recommendation', offers_ids: [] },
        actor: { userId: 'user-1', isOwner: false },
      }),
    ).resolves.toBeDefined();
  });

  it('the last wizard step blocks a business provider without offers', async () => {
    formData = baseFormData({ category: 'cat-store' });
    render(<MediaUploadPage />);
    fireEvent.click(screen.getByRole('button', { name: /create.media.registerProvider/ }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith('submissionValidation.fieldRequired'),
    );
    expect(mockCreateProviderOrService).not.toHaveBeenCalled();
  });

  it('the last wizard step submits a food provider without offers', async () => {
    mockCreateProviderOrService.mockResolvedValue({ provider_id: 'p-1' });
    render(<MediaUploadPage />);
    fireEvent.click(screen.getByRole('button', { name: /create.media.registerProvider/ }));
    await waitFor(() => expect(mockCreateProviderOrService).toHaveBeenCalled());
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

describe('profile offers and needs edit pages', () => {
  it('a food provider is sent back to its edit page', async () => {
    providerListingType = 'food';
    renderHook(() => useRedirectFoodProvider('p-1'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/profile/providers/p-1/edit'));
  });

  it('a business provider stays on the page', async () => {
    providerListingType = 'store';
    renderHook(() => useRedirectFoodProvider('p-1'));
    await new Promise((r) => setTimeout(r, 0));
    expect(mockReplace).not.toHaveBeenCalled();
  });
});
