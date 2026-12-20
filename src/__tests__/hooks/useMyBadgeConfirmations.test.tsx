// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const { eq, inFn, select, from } = vi.hoisted(() => {
  const eq = vi.fn();
  const inFn = vi.fn(() => ({ eq }));
  const select = vi.fn(() => ({ in: inFn }));
  const from = vi.fn(() => ({ select }));
  return { eq, inFn, select, from };
});
vi.mock('@/lib/supabase/client', () => ({ supabase: { from } }));

import { useMyBadgeConfirmations } from '@/hooks/useMyBadgeConfirmations';

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {children}
  </QueryClientProvider>
);

beforeEach(() => vi.clearAllMocks());

describe('useMyBadgeConfirmations', () => {
  it('asks only for the viewer’s own rows on the given badges and returns their ids', async () => {
    eq.mockResolvedValue({ data: [{ provider_badge_id: 'b1' }], error: null });
    const { result } = renderHook(() => useMyBadgeConfirmations('u1', ['b1', 'b2']), { wrapper });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(from).toHaveBeenCalledWith('badge_confirmations');
    expect(inFn).toHaveBeenCalledWith('provider_badge_id', ['b1', 'b2']);
    expect(eq).toHaveBeenCalledWith('user_id', 'u1');
    expect(Array.from(result.current.data)).toEqual(['b1']);
  });

  it.each([
    ['signed out', null, ['b1']],
    ['no badges', 'u1', []],
  ])('does not query when %s', (_n, userId, ids) => {
    const { result } = renderHook(() => useMyBadgeConfirmations(userId, ids), { wrapper });
    expect(from).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data.size).toBe(0);
  });

  it('reports a failed read instead of hiding it behind an empty set', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    eq.mockResolvedValue({ data: null, error: { code: 'x', message: 'boom' } });
    const { result } = renderHook(() => useMyBadgeConfirmations('u1', ['b1']), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data.size).toBe(0);
  });
});
