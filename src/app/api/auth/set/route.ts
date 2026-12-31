import { NextResponse, type NextRequest } from 'next/server';
import { setSessionCookies } from '@/lib/auth/session-cookies';

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const { access_token, refresh_token } = (body ?? {}) as Record<string, unknown>;
  if (!isNonEmptyString(access_token) || !isNonEmptyString(refresh_token)) {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const res = NextResponse.json({ ok: true });
  setSessionCookies(res, access_token, refresh_token);
  return res;
}
