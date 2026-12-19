// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useConfirmBadge, useRevokeBadge, BadgeApiError } from '@/hooks/useBadges';

const respond = (status: number, body: unknown) =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('useConfirmBadge / useRevokeBadge with the typed error shape', () => {
  it('throws BadgeApiError carrying the code from { error: { code } }', async () => {
    respond(403, { data: null, error: { code: 'OWNER_CANNOT_ENDORSE', message: 'nope' } });
    const { result } = renderHook(() => useConfirmBadge());
    let caught: unknown;
    await act(async () => {
      caught = await result.current.confirmBadge('p1', 'PRAYER_FRIENDLY').catch((e: unknown) => e);
    });
    expect(caught).toBeInstanceOf(BadgeApiError);
    expect((caught as BadgeApiError).code).toBe('OWNER_CANNOT_ENDORSE');
    expect(result.current.error).toBe('nope');
  });

  it('revoke throws BadgeApiError with INELIGIBLE_ACCOUNT code', async () => {
    respond(403, { data: null, error: { code: 'INELIGIBLE_ACCOUNT', message: 'x' } });
    const { result } = renderHook(() => useRevokeBadge());
    let caught: unknown;
    await act(async () => {
      caught = await result.current.revokeBadge('b1').catch((e: unknown) => e);
    });
    expect((caught as BadgeApiError).code).toBe('INELIGIBLE_ACCOUNT');
  });

  it('falls back to UNKNOWN when the body is not JSON (e.g. a proxy 502)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>', { status: 502 }));
    const { result } = renderHook(() => useConfirmBadge());
    let caught: unknown;
    await act(async () => {
      caught = await result.current.confirmBadge('p1', 'PRAYER_FRIENDLY').catch((e: unknown) => e);
    });
    expect((caught as BadgeApiError).code).toBe('UNKNOWN');
  });

  it('returns data including confirmation_count on success', async () => {
    respond(200, {
      data: {
        id: 'b1',
        trust_level: 'COMMUNITY_CONFIRMED',
        confirmed: true,
        confirmation_count: 5,
      },
      error: null,
    });
    const { result } = renderHook(() => useConfirmBadge());
    let data: unknown;
    await act(async () => {
      data = await result.current.confirmBadge('p1', 'PRAYER_FRIENDLY');
    });
    expect(data).toMatchObject({ confirmation_count: 5, confirmed: true });
  });
});
