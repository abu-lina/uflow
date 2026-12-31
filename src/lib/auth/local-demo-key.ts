import 'server-only';
import { createHash } from 'node:crypto';

// SHA-256 of the Supabase CLI's local demo service keys (the sb_secret key and the legacy
// "supabase-demo" JWT), which are the same on every machine. Hashes, so no key text is in the repo.
const LOCAL_DEMO_KEY_HASHES = new Set([
  'c85debb55f2f204d868cc1552c42faa143b4c675f61363ab040dd50b5b5304cd',
  '70541e07fd4f900b66e289f5be55c85f9bef1def4924a5b0c518c45ea1688c12',
]);

/** True only for a local stack's demo service key; a hosted project's key (even tunnelled to localhost) never matches. */
export function isLocalDemoServiceKey(key: string | undefined): boolean {
  return !!key && LOCAL_DEMO_KEY_HASHES.has(createHash('sha256').update(key).digest('hex'));
}
