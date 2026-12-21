/**
 * Opaque sentinel codes returned by /api/auth/signup (and produced locally
 * for network failures) mapped to translation keys. Any code not in this
 * table falls back to `signup.genericError`, so a new server code can never
 * render blank or leak a raw internal string to the user.
 */
const SIGNUP_ERROR_KEYS: Record<string, string> = {
  ACCESS_RESTRICTED: 'signup.accessRestricted',
  RATE_LIMIT_EXCEEDED: 'signup.rateLimited',
  CONSENT_REQUIRED: 'legal.consentRequired',
  INVALID_REQUEST: 'signup.genericError',
  EMAIL_REQUIRED: 'signup.emailRequired',
  PASSWORD_REQUIRED: 'signup.passwordRequired',
  EMAIL_INVALID: 'signup.emailInvalid',
  EMAIL_DISPOSABLE: 'signup.emailDisposable',
  PASSWORD_TOO_SHORT: 'signup.passwordTooShort',
  PASSWORD_NEEDS_LETTER: 'signup.passwordNeedsLetter',
  PASSWORD_NEEDS_NUMBER: 'signup.passwordNeedsNumber',
  EMAIL_ALREADY_REGISTERED: 'signup.emailAlreadyRegistered',
  SIGNUP_FAILED: 'signup.genericError',
  NETWORK_ERROR: 'signup.networkError',
};

/** Translation key for a sign-up error; raw server text and codes are never shown. */
export function signupErrorKey(error: unknown): string {
  const code = (error as { code?: string } | null)?.code;
  // Object.hasOwn: codes like "constructor" or "__proto__" must not resolve to inherited values.
  return code && Object.hasOwn(SIGNUP_ERROR_KEYS, code)
    ? SIGNUP_ERROR_KEYS[code]
    : 'signup.genericError';
}
