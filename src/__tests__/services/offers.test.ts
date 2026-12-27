/**
 * Tests for offers service — fallback query bounding
 * Plan 008: Verify searchOffers fallback uses explicit columns and limit.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock the Supabase client
const mockRpc = vi.fn();
const mockSelect = vi.fn();
const mockEq = vi.fn();
const mockOr = vi.fn();
const mockOrder = vi.fn();
const mockLimit = vi.fn();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mockFrom = vi.fn((..._args: any[]) => ({
  select: mockSelect,
}));

vi.mock('@/lib/supabase/client', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...(args as [string])),
    rpc: (...args: unknown[]) => mockRpc(...(args as [string])),
  },
}));

// Chain setup
function setupChain() {
  const chain = {
    select: mockSelect,
    eq: mockEq,
    or: mockOr,
    order: mockOrder,
    limit: mockLimit,
  };

  mockSelect.mockReturnValue(chain);
  mockEq.mockReturnValue(chain);
  mockOr.mockReturnValue(chain);
  mockOrder.mockReturnValue(chain);
  mockLimit.mockResolvedValue({ data: [], error: null });
}

import {
  searchFoodCategories,
  searchFoodConcepts,
  searchFoodMenuItems,
  searchOffers,
} from '@/services/offers';
import { searchFoodMenuItems as searchMenuItemsRaw } from '@/services/food-menu';

describe('offers service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupChain();
    mockFrom.mockReturnValue({ select: mockSelect });
  });

  describe('searchOffers — fallback query bounding (Plan 008, M4)', () => {
    it('fallback uses explicit columns instead of select(*)', async () => {
      // RPC returns function-not-found to trigger fallback
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { code: '42883', message: 'function search_offers does not exist' },
      });

      await searchOffers('test-query');

      // Fallback should use explicit columns, not select('*')
      expect(mockSelect).toHaveBeenCalledWith(expect.stringContaining('offer_id'));
      // Must NOT be called with '*'
      const selectCalls = mockSelect.mock.calls;
      const fallbackSelectCall = selectCalls.find(
        (call: unknown[]) =>
          typeof call[0] === 'string' && call[0] !== '*, category:categories(name_de, name_en)',
      );
      expect(fallbackSelectCall).toBeDefined();
      if (fallbackSelectCall) {
        expect(fallbackSelectCall[0]).not.toBe('*');
      }
    });

    it('fallback applies a limit', async () => {
      // RPC returns function-not-found to trigger fallback
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { code: '42883', message: 'function search_offers does not exist' },
      });

      await searchOffers('test-query');

      // Fallback should have a limit
      expect(mockLimit).toHaveBeenCalledWith(100);
    });

    it('returns empty array for empty query', async () => {
      const result = await searchOffers('');
      expect(result).toEqual([]);
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('returns RPC results when available', async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            offer_id: 'o1',
            name_de: 'Angebot',
            name_en: 'Offer',
            category_id: 'c1',
            created_by: 'u1',
            created_at: '2024-01-01',
          },
        ],
        error: null,
      });

      const result = await searchOffers('Angebot');

      expect(result).toHaveLength(1);
      expect(result[0].offer_id).toBe('o1');
      // Fallback should NOT be called
      expect(mockFrom).not.toHaveBeenCalledWith('offers');
    });
  });

  describe('searchFoodConcepts (Plan 097, M2)', () => {
    it('calls search_food_concepts RPC with default limit 10', async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            offer_id: 'offer-1',
            name_de: 'Doener',
            name_en: 'Doner',
            provider_count: 3,
          },
        ],
        error: null,
      });

      const result = await searchFoodConcepts({ search_query: 'doe' });

      expect(mockRpc).toHaveBeenCalledWith('search_food_concepts', {
        search_query: 'doe',
        limit_count: 10,
        city_filter: null,
      });
      expect(result).toEqual([
        {
          offer_id: 'offer-1',
          name_de: 'Doener',
          name_en: 'Doner',
          provider_count: 3,
        },
      ]);
    });

    it('throws when RPC returns an error', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'rpc failed' },
      });

      await expect(
        searchFoodConcepts({ search_query: 'doe', limit_count: 20 }),
      ).rejects.toBeTruthy();
      expect(mockRpc).toHaveBeenCalledWith('search_food_concepts', {
        search_query: 'doe',
        limit_count: 20,
        city_filter: null,
      });
    });
  });

  describe('#1255: suggestion counts for the chosen city', () => {
    it.each([
      ['search_food_concepts', searchFoodConcepts, 10],
      ['search_food_categories', searchFoodCategories, 8],
      ['search_food_menu_items', searchFoodMenuItems, 10],
    ] as const)('%s receives the chosen city', async (rpcName, search, defaultLimit) => {
      mockRpc.mockResolvedValueOnce({ data: [], error: null });

      await search({ search_query: 'türk', city_filter: 'Stuttgart' });

      expect(mockRpc).toHaveBeenCalledWith(rpcName, {
        search_query: 'türk',
        limit_count: defaultLimit,
        city_filter: 'Stuttgart',
      });
    });

    it('food-menu searchFoodMenuItems receives the chosen city', async () => {
      mockRpc.mockResolvedValueOnce({ data: [], error: null });

      await searchMenuItemsRaw('döner', 10, 'Stuttgart');

      expect(mockRpc).toHaveBeenCalledWith('search_food_menu_items', {
        search_query: 'döner',
        limit_count: 10,
        city_filter: 'Stuttgart',
      });
    });
  });
});
