/** #1185 review: sign-up error codes map to translation keys; anything else is the generic message. */
import { describe, it, expect } from 'vitest';

import { signupErrorKey } from '@/features/auth/signupErrors';

describe('signupErrorKey', () => {
  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an error without a code', { message: 'raw' }],
    ['an unknown code', { code: 'NOT_A_REAL_CODE' }],
    ['"constructor"', { code: 'constructor' }],
    ['"__proto__"', { code: '__proto__' }],
    ['"toString"', { code: 'toString' }],
  ])('gives the generic message for %s', (_label, error) => {
    expect(signupErrorKey(error)).toBe('signup.genericError');
  });

  it('maps a known password code to its own message', () => {
    expect(signupErrorKey({ code: 'PASSWORD_TOO_SHORT' })).toBe('signup.passwordTooShort');
  });
});
