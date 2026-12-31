import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

import { isLocalDemoServiceKey } from './local-demo-key';

// The real demo keys stay out of the repo, so the positive case reads them from a running local stack.
function localStackKeys(): string[] {
  try {
    const status = JSON.parse(
      execFileSync('supabase', ['status', '-o', 'json'], { encoding: 'utf-8', stdio: 'pipe' }),
    ) as Record<string, string>;
    return [status.SECRET_KEY, status.SERVICE_ROLE_KEY].filter(Boolean);
  } catch {
    return [];
  }
}
const keys = localStackKeys();

describe('isLocalDemoServiceKey (#1374)', () => {
  it.each([
    ['a hosted project JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJzdXBhYmFzZSJ9.sig'],
    ['a look-alike demo JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIn0.sig'],
    ['a remote secret key', 'sb_secret_someRemoteProjectKey0000000000'],
    ['an empty key', ''],
    ['no key', undefined],
  ])('rejects %s', (_label, key) => {
    expect(isLocalDemoServiceKey(key)).toBe(false);
  });

  it.skipIf(keys.length === 0)('accepts the running local stack demo keys', () => {
    for (const key of keys) expect(isLocalDemoServiceKey(key)).toBe(true);
  });
});
