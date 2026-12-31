import { describe, expect, it, vi } from 'vitest';
import { createCanonicalCity } from '@/lib/cities/canonical-city';

function client(result: { data: unknown; error: { message: string } | null }) {
  return { rpc: vi.fn(async () => result) };
}

describe('createCanonicalCity (#1368)', () => {
  it('returns the spelling the database function gives, asking once per distinct city and country', async () => {
    const c = client({ data: 'Frankfurt', error: null });
    const canonicalCity = createCanonicalCity(c);

    expect(await canonicalCity('Frankfurt am Main', 'DE')).toBe('Frankfurt');
    expect(await canonicalCity('Frankfurt am Main', 'DE')).toBe('Frankfurt');
    expect(c.rpc).toHaveBeenCalledTimes(1);
    expect(c.rpc).toHaveBeenCalledWith('canonical_city', {
      p_city: 'Frankfurt am Main',
      p_country: 'DE',
    });

    await canonicalCity('Frankfurt am Main', 'US');
    expect(c.rpc).toHaveBeenCalledTimes(2);
  });

  it('returns null for a missing city without asking the database', async () => {
    const c = client({ data: 'x', error: null });
    expect(await createCanonicalCity(c)(null)).toBeNull();
    expect(c.rpc).not.toHaveBeenCalled();
  });

  it('throws when the database call fails, so a write run never builds a wrong duplicate key', async () => {
    const canonicalCity = createCanonicalCity(client({ data: null, error: { message: 'boom' } }));
    await expect(canonicalCity('Munich')).rejects.toThrow(
      'canonical_city failed for "Munich": boom',
    );
  });
});
