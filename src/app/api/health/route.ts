import { NextResponse } from 'next/server';

/**
 * @swagger
 * /api/health:
 *   get:
 *     summary: Health check endpoint
 *     description: Returns the health status of the API
 *     tags: [System]
 *     responses:
 *       200:
 *         description: Service is healthy
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "healthy"
 *                 timestamp:
 *                   type: string
 *                   format: date-time
 *                 uptime:
 *                   type: number
 *                   example: 12345.67
 *                 environment:
 *                   type: string
 *                   example: "production"
 *                 appEnv:
 *                   type: string
 *                   enum: [uat, production, development]
 *                 supabaseProjectRef:
 *                   type: string
 *                   nullable: true
 *                   example: "abcd1234"
 *                 localSupabaseOrigin:
 *                   type: string
 *                   nullable: true
 *                   example: "http://127.0.0.1:54321"
 *                 localResendKeySet:
 *                   type: boolean
 *                   nullable: true
 *                 version:
 *                   type: string
 *                   example: "1.0.0"
 *       500:
 *         description: Service is unhealthy
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status:
 *                   type: string
 *                   example: "unhealthy"
 *                 error:
 *                   type: string
 *                 timestamp:
 *                   type: string
 *                   format: date-time
 */
const APP_ENVS = ['uat', 'production', 'development'] as const;

function getAppEnv(): (typeof APP_ENVS)[number] {
  const value = process.env.APP_ENV;
  return APP_ENVS.find((env) => env === value) ?? 'development';
}

function getSupabaseUrl(): { url: URL; local: boolean } | null {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '');
    return { url, local: url.hostname === '127.0.0.1' || url.hostname === 'localhost' };
  } catch {
    return null;
  }
}

export async function GET() {
  try {
    const supabase = getSupabaseUrl();
    // Basic health check
    const healthCheck = {
      status: 'healthy',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      environment: process.env.NODE_ENV,
      appEnv: getAppEnv(),
      supabaseProjectRef: supabase?.local ? 'local' : supabase?.url.hostname.split('.')[0] || null,
      // For the e2e reused-server guard (#1261): local Supabase only, null for any remote project,
      // so prod and UAT reveal nothing new. Origin drops userinfo, path and query.
      localSupabaseOrigin: supabase?.local ? supabase.url.origin : null,
      localResendKeySet: supabase?.local ? Boolean(process.env.RESEND_API_KEY) : null,
      version: process.env.npm_package_version || '1.0.0',
    };

    return NextResponse.json(healthCheck, { status: 200 });
  } catch {
    return NextResponse.json(
      {
        status: 'unhealthy',
        error: 'Health check failed',
        timestamp: new Date().toISOString(),
      },
      { status: 500 },
    );
  }
}
