import { createRequire } from 'node:module';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const nextConfig = require(resolve(__dirname, '../../../next.config.js')) as {
  redirects: () => Promise<{ source: string; destination: string; permanent: boolean }[]>;
};

describe('#1376 /dashboard', () => {
  // A config redirect answers 307 before any render. A page-level redirect() under the root loading.tsx
  // streamed the /dashboard shell first, so the browser loaded two documents and prefetched every link twice.
  it('when I open /dashboard directly, I am redirected to the provider review queue', async () => {
    expect(await nextConfig.redirects()).toContainEqual({
      source: '/dashboard',
      destination: '/dashboard/providers/review',
      permanent: false,
    });
  });
});
