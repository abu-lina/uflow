import 'server-only';
import type { NextResponse } from 'next/server';

const COOKIE_OPTIONS = {
  httpOnly: true,
  path: '/',
  sameSite: 'lax',
  secure: process.env.NODE_ENV === 'production',
} as const;

/** The app's session cookies, read by getUserFromCookie and the middleware. */
export function setSessionCookies(res: NextResponse, accessToken: string, refreshToken: string) {
  res.cookies.set('sb-access-token', accessToken, COOKIE_OPTIONS);
  res.cookies.set('sb-refresh-token', refreshToken, COOKIE_OPTIONS);
}
