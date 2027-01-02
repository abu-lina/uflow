import { NextResponse, type NextRequest } from 'next/server';
import { getFeatureFlag } from '@/config/feature-flags';
import { shouldRedirectToWaitlist } from '@/lib/middleware-utils';
import { routeListing, shouldServeFoodNotFound } from '@/lib/route-guard';
import { getTrustedClientIp } from '@/lib/security/clientIp';

// shortcut: per-instance memory, move to a shared store if we scale out
const rateLimitStore = new Map<string, { count: number; resetTime: number }>();

// Rate limiting configuration
const RATE_LIMIT_WINDOW = 60 * 1000; // 1 minute
const RATE_LIMIT_MAX_REQUESTS = 100; // 100 requests per minute per IP
// #1283: shared /api backstop, separate bucket from the page limit. A measured normal session (map, search,
// three listings, sign in, dashboard, an edit page) sends 6 /api requests; 600 lets ~100 such visitors share
// one key per minute, and stays far above the strictest per-route limiter (30/min) so those rules decide.
// shortcut: key is the Cloudflare edge IP until #1290 (nginx real_ip); lower to a per-visitor value after #1290
const API_RATE_LIMIT_MAX_REQUESTS = 600;

// Called by deploy health checks and uptime monitors, often from one IP.
const API_RATE_LIMIT_EXEMPT = new Set(['/api/health']);

// The /api bucket is per IP AND per first path segment, so flooding /api/cities cannot 429 /api/auth for
// everyone behind the same key. Only real top-level folders of src/app/api get their own bucket; anything
// else shares 'other', so made-up paths cannot open unlimited buckets. A test keeps this list in step.
export const API_RATE_LIMIT_SEGMENTS = new Set([
  'admin',
  'auth',
  'badges',
  'chat',
  'check-email-exists',
  'cities',
  'city-interest',
  'confirm-email',
  'generate-confirmation-token',
  'health',
  'instagram',
  'listings',
  'manifest',
  'outreach',
  'places',
  'providers',
  'push',
  'send-auth-email',
  'user',
  'waitlist',
]);

function apiBucket(pathname: string): string {
  const segment = (pathname.split('/')[2] ?? '').toLowerCase();
  return API_RATE_LIMIT_SEGMENTS.has(segment) ? segment : 'other';
}

function tooManyRequests(resetTime: number, headers: Record<string, string> = {}): NextResponse {
  return NextResponse.json(
    { error: 'Too many requests. Please try again later.' },
    {
      status: 429,
      headers: { ...headers, 'Retry-After': String(Math.ceil((resetTime - Date.now()) / 1000)) },
    },
  );
}

export function getRateLimitKey(req: NextRequest): string {
  return getTrustedClientIp(req.headers);
}

// Static assets are exempt from the page rate limit for the same reason
// `_next/static` and `_next/image` are excluded from the matcher below: they are
// immutable files with no auth, no database access and no side effects, and in
// production Cloudflare serves them with `public, max-age=31536000, immutable`.
//
// Rate-limiting them is what broke PWA install (request 282): a service worker
// precache fetches dozens in one burst, the tail gets 429s, and Serwist rejects
// the install event on any non-OK precache response, so the worker never
// activates. No offline page, no push.
//
// The rule is: an EXACT known static file, or a static extension INSIDE a known
// asset directory. Both halves are load-bearing.
//
// Extension alone is not enough, and that was a real bypass: the predicate runs
// on every path, so `/p/anything.json`, `/food.json`, `/city/berlin.png` and
// `/about.html` would all be exempt while still reaching the app. `/p/[slug]`
// does a provider lookup before it 404s, so that is an unmetered database
// request per hit, available to anyone who can append `.json` to a URL.
//
// Equally, do NOT drop the extension test and match on the directory prefix
// alone: `startsWith('/images')` would also exempt a future extensionless
// `/images` page. A request must satisfy both to skip the limiter.
const STATIC_ASSET_PATHNAME =
  /\.(?:css|js|mjs|map|json|webmanifest|html|txt|xml|png|jpe?g|gif|svg|webp|avif|ico|bmp|woff2?|ttf|otf|eot|mp4|webm|wasm)$/i;

// Exact root-level static files served from public/.
const STATIC_ASSET_FILES = new Set([
  '/clear-storage.html',
  '/favicon.ico',
  '/manifest.json',
  '/offline.html',
  '/sw.js',
  '/sw.js.map',
]);

// Asset directories under public/. A request must ALSO carry a static file
// extension to be exempt, so `/images` (a hypothetical future page) is still
// rate-limited while `/images/seals/halal.png` is not.
const STATIC_ASSET_DIRS = ['/animations/', '/icons/', '/images/', '/leaflet/', '/screenshots/'];

export function isStaticAssetRequest(pathname: string): boolean {
  if (STATIC_ASSET_FILES.has(pathname)) return true;
  if (!STATIC_ASSET_PATHNAME.test(pathname)) return false;
  return STATIC_ASSET_DIRS.some((dir) => pathname.startsWith(dir));
}

function checkRateLimit(
  key: string,
  maxRequests: number,
): { allowed: boolean; remaining: number; resetTime: number } {
  const now = Date.now();
  const record = rateLimitStore.get(key);

  // Clean up old entries periodically
  if (rateLimitStore.size > 10000) {
    const entries = Array.from(rateLimitStore.entries());
    for (const [k, v] of entries) {
      if (v.resetTime < now) {
        rateLimitStore.delete(k);
      }
    }
  }

  if (!record || record.resetTime < now) {
    // Create new rate limit record
    const newRecord = {
      count: 1,
      resetTime: now + RATE_LIMIT_WINDOW,
    };
    rateLimitStore.set(key, newRecord);
    return {
      allowed: true,
      remaining: maxRequests - 1,
      resetTime: newRecord.resetTime,
    };
  }

  if (record.count >= maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      resetTime: record.resetTime,
    };
  }

  // Increment count
  record.count++;
  rateLimitStore.set(key, record);

  return {
    allowed: true,
    remaining: maxRequests - record.count,
    resetTime: record.resetTime,
  };
}

function apiRateLimit(req: NextRequest, pathname: string): NextResponse {
  if (API_RATE_LIMIT_EXEMPT.has(pathname)) return NextResponse.next();

  const rateLimit = checkRateLimit(
    `api:${getRateLimitKey(req)}:${apiBucket(pathname)}`,
    API_RATE_LIMIT_MAX_REQUESTS,
  );
  const headers = {
    'X-RateLimit-Limit': String(API_RATE_LIMIT_MAX_REQUESTS),
    'X-RateLimit-Remaining': String(rateLimit.remaining),
    'X-RateLimit-Reset': String(rateLimit.resetTime),
  };
  if (!rateLimit.allowed) return tooManyRequests(rateLimit.resetTime, headers);
  return NextResponse.next({ headers });
}

export async function middleware(req: NextRequest) {
  const pathname = req.nextUrl.pathname;

  // #1283: /api gets its own limit and nothing else; the waitlist redirect and the page 404 guards are for pages.
  if (pathname === '/api' || pathname.startsWith('/api/')) return apiRateLimit(req, pathname);

  const accessToken = req.cookies.get('sb-access-token')?.value;
  const waitlistToken = req.cookies.get('waitlist_token')?.value;

  // Check app launch status and redirect to food if needed
  // This check runs before rate limiting to ensure food page is always accessible
  const isAppLaunched = getFeatureFlag('isAppLaunched');
  const needsRedirect = await shouldRedirectToWaitlist(
    pathname,
    isAppLaunched,
    accessToken,
    waitlistToken,
  );

  if (needsRedirect) {
    return NextResponse.redirect(new URL('/food', req.url));
  }

  if (!isStaticAssetRequest(pathname)) {
    // Rate limiting for regular routes (less strict)
    const key = getRateLimitKey(req);
    const rateLimit = checkRateLimit(key, RATE_LIMIT_MAX_REQUESTS);

    if (!rateLimit.allowed) return tooManyRequests(rateLimit.resetTime);
  }

  // Issue 533: unknown /food/<city>, /food/<city>/<category> and listing pages must answer with a real 404
  // status, not 200 with a 404 body. The page's notFound() runs after the shell (and its status line) has been
  // flushed under the loading.tsx boundaries, so the status is pinned here, before any byte is written; the
  // rewrite to the same URL keeps the render identical. This runs after rate limiting so the lookups stay metered.
  //
  // #1277: listing pages (/p, /providers, /community-services + address or ID) are decided by routeListing:
  // serve, a 308 to the current address (one hop, query kept), or 404. Junk 404s with no lookup. The caller's
  // sb-access-token only reaches the #547 caller-aware check for an ID that is not publicly visible.
  const listing = await routeListing(pathname, accessToken);
  if (listing?.kind === 'redirect') {
    const target = new URL(listing.location, req.url);
    target.search = req.nextUrl.search;
    const res = NextResponse.redirect(target, 308);
    // Short, so a browser forgets it: a listing hidden later must not keep redirecting its owner to a 404.
    res.headers.set('Cache-Control', 'max-age=3600');
    return res;
  }
  const notFound = listing ? listing.kind === 'notFound' : await shouldServeFoodNotFound(pathname);
  if (notFound) {
    return NextResponse.rewrite(req.nextUrl, { status: 404 });
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // All routes, /api included (#1283), except build output and the favicon.
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
