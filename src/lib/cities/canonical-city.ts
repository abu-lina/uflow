/**
 * #1368: the database function canonical_city() (migration 181) is the only city-spelling map, and a trigger
 * stores its result on every write. Name + city duplicate checks must compare the source city in that same
 * spelling, or "Frankfurt am Main" from a source never matches the stored "Frankfurt" and the listing is inserted
 * a second time. One RPC per distinct (city, country); throws on error, because a wrong key in write mode inserts
 * a duplicate.
 */
// Structural, so typed, untyped and the scripts' loosely typed supabase-js clients all fit.
interface RpcClient {
  rpc(fn: string, args: object): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

export type CanonicalCity = (
  city: string | null | undefined,
  country?: string | null,
) => Promise<string | null>;

export function createCanonicalCity(client: RpcClient): CanonicalCity {
  const cache = new Map<string, Promise<string | null>>();
  return (city, country = null) => {
    if (city == null) return Promise.resolve(null);
    const key = `${country ?? ''}\u0000${city}`;
    let result = cache.get(key);
    if (!result) {
      result = (async () => {
        const { data, error } = await client.rpc('canonical_city', {
          p_city: city,
          p_country: country,
        });
        if (error) throw new Error(`canonical_city failed for "${city}": ${error.message}`);
        return typeof data === 'string' ? data : null;
      })();
      cache.set(key, result);
    }
    return result;
  };
}
