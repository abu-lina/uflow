import { describe, expect, it } from 'vitest';
import { generateWaitlistToken } from '@/lib/utils/waitlist-token';

describe('generateWaitlistToken', () => {
  it('returns 32 random bytes as 64 lowercase hex characters', () => {
    expect(generateWaitlistToken()).toMatch(/^[0-9a-f]{64}$/);
  });

  it('returns a different token on each call', () => {
    expect(generateWaitlistToken()).not.toBe(generateWaitlistToken());
  });
});
