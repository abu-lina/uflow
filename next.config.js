// The PWA is no longer configured here.
//
// @ducanh2912/next-pwa (abandoned; last published 2024-09-18) generated the
// service worker through webpack, which is what pinned every build script to
// `next build --webpack`. It was replaced by @serwist/next in configurator mode,
// which is a separate `serwist build` step rather than a Next.js plugin:
//
//   serwist.config.mjs                  @serwist/cli options (swSrc, swDest, globs)
//   src/lib/pwa/sw.ts                   the worker itself (skipWaiting, fallbacks)
//   src/lib/pwa/runtimeCaching.ts       the two runtime caching rules, and why
//                                       there is deliberately no Iconify route
//   scripts/build-sw.js                 runs it, and implements DISABLE_PWA
//
// `runtimeCaching.ts` carries the Iconify constraint and its post-mortem
// references; read it before touching the worker.
//
// The service worker no longer depends on the bundler at all: `serwist build`
// reads .next/ and public/ off disk, so webpack vs Turbopack is now irrelevant
// to whether public/sw.js is emitted.
//
// `--webpack` is therefore NO LONGER needed for the PWA. It was also masking a
// second blocker request 282 uncovered: swagger-client (via swagger-ui-react,
// reached from the deleted src/app/api-docs/page.tsx) did
// `import jsYaml from 'js-yaml'`, and js-yaml removed its ESM default export in
// 4.2.0. webpack tolerated that and silently yielded `undefined`; Turbopack
// hard-errored with "Export default doesn't exist in target module". Request 283
// deleted `/api-docs` and the swagger deps entirely, so that blocker is gone and
// `--webpack` removal is unblocked; it stays on the scripts until its own
// follow-up request lands.
//
// See: agent-output/requests/282-serwist-migration.md
//      agent-output/requests/283-api-docs-jsyaml.md
//      agent-output/research/282-defaultcache-iconify.md

const isDev = process.env.NODE_ENV === 'development';
// Only enable standalone when explicitly building for Docker
// This allows 'next start' to work for local production testing
const isStandaloneBuild = process.env.STANDALONE_BUILD === 'true';

function buildCsp() {
  // CSP Best Practice for Next.js 15
  // Grade: B+ (Pragmatic, Production-Ready, Industry-Standard)
  //
  // Security is maintained through defense-in-depth:
  // - Input validation (regex, email checks, password complexity)
  // - Output escaping (React automatic XSS protection)
  // - CSRF protection (honeypot field)
  // - Rate limiting (3 signups/hour per IP)
  // - IP-based blocking for suspicious activity
  // - Secure authentication (Supabase session management)
  //
  // This approach is used by major production apps including GitHub and Cloudflare.
  // See docs/guides/CSP_HONEST_ASSESSMENT.md for full analysis.

  const directives = [
    "default-src 'self' https://api.iconify.design https://api.unisvg.com https://api.simplesvg.com https://*.supabase.co",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    `script-src-elem 'self' 'unsafe-inline' ${process.env.NEXT_PUBLIC_PLAUSIBLE_HOST || 'https://plausible.io'}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: https: blob:",
    [
      'connect-src',
      "'self'",
      'https://api.iconify.design',
      'https://api.unisvg.com',
      'https://api.simplesvg.com',
      'https://*.supabase.co',
      // Covers a self-hosted or local Supabase (http://127.0.0.1:54321) in
      // production builds; the hosted URL is already matched by *.supabase.co.
      process.env.NEXT_PUBLIC_SUPABASE_URL || null,
      'https://nominatim.openstreetmap.org',
      'https://tile.openstreetmap.de',
      'https://tiles.stadiamaps.com',
      'https://*.basemaps.cartocdn.com',
      'https://overpass-api.de',
      'https://photon.komoot.io',
      'https://api.foursquare.com',
      process.env.NEXT_PUBLIC_MAWAQIT_API_URL || 'https://api.mawaqit.net',
      process.env.NEXT_PUBLIC_PLAUSIBLE_HOST || 'https://plausible.io',
      isDev ? 'http://localhost:*' : null,
      isDev ? 'http://127.0.0.1:*' : null,
      isDev ? 'ws://localhost:*' : null,
      isDev ? 'ws://127.0.0.1:*' : null,
    ]
      .filter(Boolean)
      .join(' '),
    // Iconify API domains removed from frame-src: they serve JSON data and are
    // never used as iframe/frame sources. They remain in connect-src and default-src.
    "frame-src 'self'",
    "worker-src 'self' blob:",
  ];

  return directives.join('; ') + ';';
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Core Next.js settings
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,

  // Allow dev server to accept requests from:
  // - LAN IP (iPhone on same WiFi); update IP if your Mac's address changes.
  // - ngrok (tunnel URL on phone / office networks that block direct LAN).
  // - 127.0.0.1: Playwright's default baseURL; without it the dev server
  //   blocks cross-origin dev resources and pages never hydrate in tests.
  ...(isDev
    ? {
        allowedDevOrigins: [
          '127.0.0.1',
          'http://192.168.178.48:3000',
          'https://*.ngrok-free.app',
          'https://*.ngrok.io',
          'http://*.ngrok-free.app',
          'http://*.ngrok.io',
        ],
      }
    : {}),

  // Docker/Standalone output for Hetzner deployment
  // Only enable standalone when explicitly building for Docker (STANDALONE_BUILD=true)
  // This allows 'next start' to work for local production testing
  ...(isStandaloneBuild
    ? {
        output: 'standalone',
        // Optimize file tracing for standalone builds
        outputFileTracingIncludes: {
          '/': ['./src/**/*', './public/**/*'],
        },
        // Skip file tracing for routes that may not generate client reference manifests
        outputFileTracingExcludes: {
          '*': ['./node_modules/@swc/core*/**/*'],
        },
      }
    : {}),

  experimental: {
    agentUpgrade: 'security',
    scrollRestoration: true,
    optimizePackageImports: ['motion', 'lucide-react', 'lottie-react', 'sonner', '@iconify/react'],
    // webpack-only. All 7 build scripts still pass `--webpack` today: request
    // 282 decoupled the PWA from the bundler but could not drop the flag,
    // because swagger-ui-react hard-errored under Turbopack. Request 283 deleted
    // that blocker, so once the removal lands `analyze` will be the only script
    // that still needs the flag (@next/bundle-analyzer is a webpack plugin).
    // Harmless under Turbopack (ignored), so it stays for that path.
    webpackBuildWorker: true,
    // `optimizeCss` was removed as inert under App Router: byte-identical CSS
    // output and a 45291-byte SSR response measured with the flag on and off (#554).
  },

  // Deliberately empty, and deliberately present.
  //
  // Empty: there used to be a `rules['*.svg']` entry pointing at
  // `@svgr/webpack`, which is NOT in package.json. It never fired because every
  // build ran webpack; with `--webpack` off (request 282) Turbopack would have
  // tried to resolve that loader for real. Nothing imports an .svg as a
  // component here — every SVG is referenced by URL through next/image or
  // inlined as JSX (src/components/ui/Ornament.tsx) — so the rule was removed
  // rather than the dependency added.
  //
  // Present: Next 16 hard-errors on a Turbopack build that finds a `webpack()`
  // config and no `turbopack` config ("This may be a mistake"). An empty object
  // is the documented way to say the config was reviewed, and it is needed the
  // moment any script stops passing `--webpack`.
  turbopack: {},

  // Image optimization
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**.supabase.co',
      },
      {
        protocol: 'http',
        hostname: 'localhost',
        port: '3000',
      },
      // LAN IP for mobile testing (same WiFi). Update hostname if your Mac's IP changes.
      ...(isDev
        ? [
            {
              protocol: 'http',
              hostname: '192.168.178.48',
              port: '3000',
            },
          ]
        : []),
      {
        protocol: 'https',
        hostname: 'placehold.co',
      },
      {
        protocol: 'https',
        hostname: 'api.iconify.design',
      },
      {
        protocol: 'https',
        hostname: 'api.unisvg.com',
      },
      {
        protocol: 'https',
        hostname: 'api.simplesvg.com',
      },
      // Instagram images
      {
        protocol: 'https',
        hostname: '**.cdninstagram.com',
      },
      {
        protocol: 'https',
        hostname: '**.fbcdn.net',
      },
      {
        protocol: 'https',
        hostname: 'scontent.cdninstagram.com',
      },
      // Google-hosted images
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      },
      {
        protocol: 'https',
        hostname: 'gz0.googleusercontent.com',
      },
    ],
    formats: ['image/webp'],
    minimumCacheTTL: 3600,
    dangerouslyAllowSVG: true,
    contentDispositionType: 'attachment',
    // Configure image qualities to fix the warning
    qualities: [25, 50, 75, 95],
    contentSecurityPolicy: buildCsp(),
  },

  // Environment variables
  // Note: NEXT_PUBLIC_* variables are automatically available in client components
  // This section is only needed if you want to override or transform values
  env: {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    // VAPID key is optional, so we don't require it here
    // It will be checked at runtime in the component
  },

  // Performance monitoring
  onDemandEntries: {
    // period (in ms) where the server will keep pages in the buffer
    maxInactiveAge: 25 * 1000,
    // number of pages that should be kept simultaneously without being disposed
    pagesBufferLength: 2,
  },

  // Webpack optimization
  webpack: (config, { isServer }) => {
    // Exclude archive from compilation
    config.watchOptions = {
      ...config.watchOptions,
      ignored: ['**/node_modules/**', '**/.next/**', '**/docs/archive/**'],
    };
    // Let Next.js manage splitChunks with its own optimized defaults.
    // The previous custom splitChunks config with chunks:'all' was pulling
    // dynamically-imported modules (swagger-ui-react and its ~1.2MB dependency tree)
    // into the shared bundle, inflating First Load JS from ~350kB to 687kB.
    return config;
  },

  // Security headers
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on',
          },
          // Note: CSS preload removed - Next.js generates hashed filenames dynamically
          // Preloading is handled automatically by Next.js
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block',
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          // F-049-06: CSP restored as response header
          {
            key: 'Content-Security-Policy',
            value: buildCsp(),
          },
        ],
      },
      // ADR-004 (Plan 033): Route handlers own Cache-Control for /api/* routes.
      // We no longer set a global Cache-Control for all APIs.
      // Specific routes like /api/manifest can still have explicit headers here.
      // Other API routes (e.g., /api/providers/search) set Cache-Control in their handlers.
      {
        source: '/api/manifest',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=3600, must-revalidate',
          },
        ],
      },
      // Ensure proper MIME types for static assets
      {
        source: '/_next/static/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/_next/static/chunks/:path*.js',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/javascript; charset=utf-8',
          },
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/_next/static/css/:path*.css',
        headers: [
          {
            key: 'Content-Type',
            value: 'text/css; charset=utf-8',
          },
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ];
  },

  // Redirects
  async redirects() {
    return [
      {
        source: '/old-path',
        destination: '/new-path',
        permanent: true,
      },
      {
        source: '/providers',
        destination: '/food',
        permanent: true,
      },
      // No dashboard home; admins start at the review queue (#1376). A config redirect answers 307 before
      // any render; a page redirect() streams under the root loading.tsx and loads two documents.
      // The (dashboard) layout still decides who may see the destination.
      {
        source: '/dashboard',
        destination: '/dashboard/providers/review',
        permanent: false,
      },
      // /providers/:id is redirected by the middleware (#1277): straight to the readable address, one hop.
    ];
  },
};

// Only load bundle analyzer when explicitly enabled (saves 5-15s per build)
// Note: @next/bundle-analyzer is a webpack plugin, so `npm run analyze` is the
// one script that must keep `next build --webpack`.
module.exports =
  process.env.ANALYZE === 'true'
    ? require('@next/bundle-analyzer')({ enabled: true })(nextConfig)
    : nextConfig;
