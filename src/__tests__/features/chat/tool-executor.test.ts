import { describe, it, expect, vi, beforeEach } from 'vitest';

const { mockRpcSearch } = vi.hoisted(() => ({
  mockRpcSearch: vi.fn(),
}));

const mockSupabase = {
  rpc: mockRpcSearch,
  from: vi.fn().mockReturnThis(),
  select: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(),
  ilike: vi.fn().mockReturnThis(),
  in: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(),
  limit: vi.fn().mockResolvedValue({ data: null, error: null }),
  maybeSingle: vi.fn(),
  insert: vi.fn().mockReturnValue({ error: null }),
  upsert: vi.fn().mockResolvedValue({ error: null }),
  delete: vi.fn().mockReturnThis(),
};

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(() => mockSupabase),
}));

vi.mock('@/lib/supabase/admin', () => ({
  getSupabaseAdmin: vi.fn(() => mockSupabase),
}));

// Also mock the client-side supabase for providerService
vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    ilike: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn(),
    insert: vi.fn().mockReturnValue({ error: null }),
    upsert: vi.fn().mockResolvedValue({ error: null }),
    delete: vi.fn().mockReturnThis(),
    update: vi.fn().mockReturnThis(),
    rpc: vi.fn(),
    storage: {
      from: vi.fn().mockReturnThis(),
      upload: vi.fn(),
      getPublicUrl: vi.fn().mockReturnValue({ data: { publicUrl: 'https://test.com/img.jpg' } }),
    },
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
    },
  },
}));

vi.mock('@/services/providers', () => ({
  getProviderById: vi.fn(),
  fetchProviderCities: vi.fn(),
  checkCityExists: vi.fn(),
  searchProviders: vi.fn(),
}));

// #606: register_provider shares the recommend path's city chain — the
// server-side geocoder is mocked so no test hits Nominatim.
vi.mock('@/features/providers/services/city-geocode.server', () => ({
  lookupCanonicalCity: vi.fn(),
}));

const { mockGetOpenStatus } = vi.hoisted(() => ({
  mockGetOpenStatus: vi.fn(),
}));

vi.mock('@/utils/openStatus', () => ({
  getOpenStatus: mockGetOpenStatus,
}));

import { executeToolCall, TOOL_DEFINITIONS } from '@/features/chat/services/tool-executor';
import type { ToolCall } from '@/features/chat/types';
import { getProviderById, fetchProviderCities, checkCityExists } from '@/services/providers';

describe('Tool Executor', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mockGetOpenStatus.mockReturnValue({
      visible: false,
      isOpen: false,
      nextChangeTime: null,
      nextChangeDay: null,
    });
    // Default: a lookup that ran and found nothing. Tests exercise the
    // catalog-hit or fail-open branches by stubbing explicitly — 'Berlin'
    // below goes through a real catalog match, not fail-open.
    const { lookupCanonicalCity } =
      await import('@/features/providers/services/city-geocode.server');
    vi.mocked(lookupCanonicalCity).mockResolvedValue({ kind: 'no_match' });
  });

  describe('TOOL_DEFINITIONS', () => {
    it('defines all required tools', () => {
      const toolNames = TOOL_DEFINITIONS.map((t) => t.function.name);
      expect(toolNames).toContain('search_providers');
      expect(toolNames).toContain('get_provider_details');
      expect(toolNames).toContain('get_categories');
      expect(toolNames).toContain('get_cities');
      expect(toolNames).toContain('register_provider');
    });

    it('each tool has valid type and function shape', () => {
      for (const tool of TOOL_DEFINITIONS) {
        expect(tool.type).toBe('function');
        expect(tool.function.name).toBeTruthy();
        expect(tool.function.description).toBeTruthy();
        expect(tool.function.parameters.type).toBe('object');
      }
    });
  });

  describe('executeToolCall', () => {
    it('throws for unknown tool name', async () => {
      const toolCall: ToolCall = {
        id: 'call_1',
        type: 'function',
        function: { name: 'nonexistent_tool', arguments: '{}' },
      };

      await expect(executeToolCall(toolCall)).rejects.toThrow('Unknown tool: nonexistent_tool');
    });

    describe('get_cities', () => {
      it('calls fetchProviderCities', async () => {
        const mockCities = ['Berlin', 'Köln', 'München'];
        vi.mocked(fetchProviderCities).mockResolvedValue(mockCities);

        const toolCall: ToolCall = {
          id: 'call_1',
          type: 'function',
          function: { name: 'get_cities', arguments: '{}' },
        };

        const result = await executeToolCall(toolCall);
        const parsed = JSON.parse(result);

        expect(fetchProviderCities).toHaveBeenCalled();
        expect(parsed.cities).toEqual(mockCities);
      });
    });

    describe('get_provider_details', () => {
      it('calls getProviderById with parsed arguments', async () => {
        const mockProvider = {
          provider_id: 'prov-123',
          provider_name: 'Test Restaurant',
          address_city: 'Berlin',
        };
        vi.mocked(getProviderById).mockResolvedValue(mockProvider as never);

        const toolCall: ToolCall = {
          id: 'call_2',
          type: 'function',
          function: {
            name: 'get_provider_details',
            arguments: JSON.stringify({ provider_id: 'prov-123' }),
          },
        };

        const result = await executeToolCall(toolCall);
        const parsed = JSON.parse(result);

        expect(getProviderById).toHaveBeenCalledWith('prov-123');
        expect(parsed.provider_id).toBe('prov-123');
      });

      it('#1369: omits the street of a delivery-only listing and says it is delivery only', async () => {
        vi.mocked(getProviderById).mockResolvedValue({
          provider_id: 'loco-ulm',
          provider_name: 'Loco Chicken | Ulm',
          address_street: 'This is a virtual venue',
          address_city: 'Ulm',
        } as never);
        const result = await executeToolCall({
          id: 'call_1369',
          type: 'function',
          function: {
            name: 'get_provider_details',
            arguments: JSON.stringify({ provider_id: 'loco-ulm' }),
          },
        });
        expect(result).not.toMatch(/virtual venue/i);
        expect(JSON.parse(result)).toMatchObject({
          address_street: null,
          address_city: 'Ulm',
          delivery_only: true,
        });
      });

      it('#1369: keeps the street of a real-street listing, delivery_only false', async () => {
        vi.mocked(getProviderById).mockResolvedValue({
          provider_id: 'fleischgut-ulm',
          provider_name: 'Fleischgut Celik',
          address_street: 'Karlstraße 10',
          address_city: 'Ulm',
        } as never);
        const result = await executeToolCall({
          id: 'call_1369_real',
          type: 'function',
          function: {
            name: 'get_provider_details',
            arguments: JSON.stringify({ provider_id: 'fleischgut-ulm' }),
          },
        });
        expect(JSON.parse(result)).toMatchObject({
          address_street: 'Karlstraße 10',
          delivery_only: false,
        });
      });

      it('throws if provider_id is missing', async () => {
        const toolCall: ToolCall = {
          id: 'call_3',
          type: 'function',
          function: {
            name: 'get_provider_details',
            arguments: '{}',
          },
        };

        await expect(executeToolCall(toolCall)).rejects.toThrow('provider_id is required');
      });
    });

    describe('get_categories', () => {
      it('queries categories table', async () => {
        const mockCategories = [
          { category_id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', name_de: 'Türkisch' },
          { category_id: 'b2c3d4e5-f6a7-8901-bcde-f12345678901', name_de: 'Arabisch' },
        ];

        mockSupabase.maybeSingle.mockResolvedValue({ data: null, error: null });
        mockSupabase.limit.mockReturnValue({ data: mockCategories, error: null });

        const toolCall: ToolCall = {
          id: 'call_4',
          type: 'function',
          function: {
            name: 'get_categories',
            arguments: JSON.stringify({ listing_type: 'food' }),
          },
        };

        const result = await executeToolCall(toolCall);
        const parsed = JSON.parse(result);

        expect(parsed.categories).toEqual(mockCategories);
      });
    });

    describe('search_providers', () => {
      it('calls search_providers_chat RPC with parsed arguments', async () => {
        const mockResults = [
          {
            provider_id: 'p1',
            provider_name: 'Döner Haus',
            address_city: 'Berlin',
            category_name: 'Türkisch',
          },
        ];

        mockRpcSearch.mockResolvedValue({
          data: mockResults,
          error: null,
        });

        const toolCall: ToolCall = {
          id: 'call_5',
          type: 'function',
          function: {
            name: 'search_providers',
            arguments: JSON.stringify({
              query: 'Döner',
              city: 'Berlin',
              listing_type: 'food',
              limit: 5,
            }),
          },
        };

        const result = await executeToolCall(toolCall);
        const parsed = JSON.parse(result);

        expect(mockRpcSearch).toHaveBeenCalledWith('search_providers_chat', {
          p_search_query: '',
          p_category_filter: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
          p_city_filter: 'Berlin',
          p_listing_type_filter: 'food',
          p_muslim_owned: null,
          p_has_prayer_space: null,
          p_family_friendly: null,
          p_women_friendly: null,
          p_limit_count: 5,
        });
        expect(parsed.results).toHaveLength(1);
        expect(parsed.results[0].provider_name).toBe('Döner Haus');
      });

      it('returns all results when query is missing', async () => {
        const toolCall: ToolCall = {
          id: 'call_6',
          type: 'function',
          function: {
            name: 'search_providers',
            arguments: '{}',
          },
        };

        const result = await executeToolCall(toolCall);
        const parsed = JSON.parse(result);
        expect(parsed.results).toBeDefined();
      });

      it('[Plan 199] annotates each result with is_open computed from opening_hours', async () => {
        const mockResults = [
          {
            provider_id: 'p1',
            provider_name: 'Open Burger',
            opening_hours: { monday: { open: '00:00', close: '23:59' } },
          },
          { provider_id: 'p2', provider_name: 'Closed Burger', opening_hours: { monday: null } },
          { provider_id: 'p3', provider_name: 'No Hours Data Burger', opening_hours: null },
        ];
        mockRpcSearch.mockResolvedValue({ data: mockResults, error: null });
        mockGetOpenStatus.mockImplementation((hours: unknown) => {
          if (hours === null)
            return { visible: false, isOpen: false, nextChangeTime: null, nextChangeDay: null };
          const h = hours as { monday: unknown };
          return h.monday
            ? { visible: true, isOpen: true, nextChangeTime: null, nextChangeDay: null }
            : { visible: true, isOpen: false, nextChangeTime: null, nextChangeDay: null };
        });

        const toolCall: ToolCall = {
          id: 'call_open_1',
          type: 'function',
          function: {
            name: 'search_providers',
            arguments: JSON.stringify({ city: 'Stuttgart' }),
          },
        };

        const result = await executeToolCall(toolCall);
        const parsed = JSON.parse(result);

        expect(parsed.results).toHaveLength(3);
        expect(
          parsed.results.find((r: { provider_id: string }) => r.provider_id === 'p1').is_open,
        ).toBe(true);
        expect(
          parsed.results.find((r: { provider_id: string }) => r.provider_id === 'p2').is_open,
        ).toBe(false);
        expect(
          parsed.results.find((r: { provider_id: string }) => r.provider_id === 'p3').is_open,
        ).toBeNull();
      });

      it('[Plan 199] open_now: true filters out closed and unknown-status providers', async () => {
        const mockResults = [
          {
            provider_id: 'p1',
            provider_name: 'Open Burger',
            opening_hours: { monday: { open: '00:00', close: '23:59' } },
          },
          { provider_id: 'p2', provider_name: 'Closed Burger', opening_hours: { monday: null } },
          { provider_id: 'p3', provider_name: 'No Hours Data Burger', opening_hours: null },
        ];
        mockRpcSearch.mockResolvedValue({ data: mockResults, error: null });
        mockGetOpenStatus.mockImplementation((hours: unknown) => {
          if (hours === null)
            return { visible: false, isOpen: false, nextChangeTime: null, nextChangeDay: null };
          const h = hours as { monday: unknown };
          return h.monday
            ? { visible: true, isOpen: true, nextChangeTime: null, nextChangeDay: null }
            : { visible: true, isOpen: false, nextChangeTime: null, nextChangeDay: null };
        });

        const toolCall: ToolCall = {
          id: 'call_open_2',
          type: 'function',
          function: {
            name: 'search_providers',
            arguments: JSON.stringify({ city: 'Stuttgart', open_now: true }),
          },
        };

        const result = await executeToolCall(toolCall);
        const parsed = JSON.parse(result);

        expect(parsed.results).toHaveLength(1);
        expect(parsed.results[0].provider_id).toBe('p1');
        expect(parsed.results[0].is_open).toBe(true);
      });

      it('[Plan 199] search_providers tool definition exposes open_now parameter', () => {
        const searchTool = TOOL_DEFINITIONS.find((t) => t.function.name === 'search_providers');
        expect(searchTool?.function.parameters.properties).toHaveProperty('open_now');
      });
    });

    describe('register_provider', () => {
      it('validates required fields and creates provider', async () => {
        // Catalog hit for 'Berlin' — the shared chain must resolve it
        // without touching the geocoder.
        const { getSupabaseAdmin } = await import('@/lib/supabase/admin');
        vi.mocked(getSupabaseAdmin).mockReturnValue({
          from: vi.fn((table: string) =>
            table === 'cities'
              ? { select: async () => ({ data: [{ city_name: 'Berlin' }], error: null }) }
              : mockSupabase.from(table),
          ),
        } as any);

        const toolCall: ToolCall = {
          id: 'call_7',
          type: 'function',
          function: {
            name: 'register_provider',
            arguments: JSON.stringify({
              name: 'Test Restaurant',
              listing_type: 'food',
              category_id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
              city: 'Berlin',
            }),
          },
        };

        const result = await executeToolCall(toolCall, 'user-123');
        const parsed = JSON.parse(result);

        expect(parsed.success).toBe(true);
        expect(parsed.review_status).toBe('pending');
        expect(parsed.provider_id).toBeDefined();

        const { lookupCanonicalCity } =
          await import('@/features/providers/services/city-geocode.server');
        expect(lookupCanonicalCity).not.toHaveBeenCalled();
      });

      it('rejects invalid listing_type', async () => {
        const toolCall: ToolCall = {
          id: 'call_8',
          type: 'function',
          function: {
            name: 'register_provider',
            arguments: JSON.stringify({
              name: 'Test',
              listing_type: 'invalid',
              category_id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
              city: 'Berlin',
            }),
          },
        };

        await expect(executeToolCall(toolCall, 'user-123')).rejects.toThrow(
          'listing_type must be one of: food, store, ummah',
        );
      });

      it('rejects registration when the city resolves nowhere', async () => {
        // Catalog miss AND a geocoder lookup that ran and matched nothing —
        // the same reject condition as the recommend path (#606).
        const mockAdminForCity = {
          from: vi.fn().mockReturnThis(),
          select: vi.fn().mockResolvedValue({ data: [], error: null }),
          ilike: vi.fn().mockReturnThis(),
          limit: vi.fn().mockResolvedValue({ data: [], error: null }),
        };
        const { getSupabaseAdmin } = await import('@/lib/supabase/admin');
        vi.mocked(getSupabaseAdmin).mockReturnValue(mockAdminForCity as any);
        const { lookupCanonicalCity } =
          await import('@/features/providers/services/city-geocode.server');
        vi.mocked(lookupCanonicalCity).mockResolvedValue({ kind: 'no_match' });

        const toolCall: ToolCall = {
          id: 'call_9',
          type: 'function',
          function: {
            name: 'register_provider',
            arguments: JSON.stringify({
              name: 'Test',
              listing_type: 'food',
              category_id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
              city: 'FakeCity',
            }),
          },
        };

        await expect(executeToolCall(toolCall, 'user-123')).rejects.toThrow(
          'City "FakeCity" not found',
        );
      });

      it('[G3] maps chat args to typed registration form data', async () => {
        const { mapChatArgsToFormData } = await import('@/features/chat/services/tool-executor');

        const args = {
          name: 'Test Restaurant',
          listing_type: 'food',
          category_id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
          city: 'Berlin',
          phone: '+4930123456',
          muslim_owned: true,
        };

        const result = await mapChatArgsToFormData(args, 'user-123');

        expect(result.formData.title).toBe('Test Restaurant');
        expect(result.formData.category).toBe('a1b2c3d4-e5f6-7890-abcd-ef1234567890');
        expect(result.formData.city).toBe('Berlin');
        expect(result.formData.phone).toBe('+4930123456');
        expect(result.formData.tags).toContain('muslim');
        expect(result.formData.creationMode).toBe('owner');
        expect(result.formData.entityType).toBe('provider');
        expect(result.formData.isOnlineBusiness).toBe(false);
        expect(result.formData.country).toBe('DE');
        expect(result.user.id).toBe('user-123');
      });

      it('[G3] validates that formData has all required ProviderFormData fields', async () => {
        const { mapChatArgsToFormData } = await import('@/features/chat/services/tool-executor');

        const args = {
          name: 'Minimal Store',
          listing_type: 'store',
          category_id: 'b2c3d4e5-f6a7-8901-bcde-f12345678901',
          city: 'Köln',
        };

        const result = await mapChatArgsToFormData(args, 'user-456');

        const requiredFields = [
          'creationMode',
          'entityType',
          'title',
          'category',
          'description',
          'isOnlineBusiness',
          'street',
          'zip',
          'city',
          'country',
          'website',
          'instagram',
          'phone',
          'email',
          'offers_ids',
          'needs_ids',
          'images',
          'selectedCommunityServiceIds',
          'tags',
          'socialCategory',
          'socialTitle',
          'socialDescription',
        ] as const;

        for (const field of requiredFields) {
          expect(result.formData).toHaveProperty(field);
        }
      });
    });
  });
});
