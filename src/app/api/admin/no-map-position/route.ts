import { NextResponse } from 'next/server';
import { isAdminOrModerator } from '@/lib/auth/roles';
import { logger, getRequestMetadata } from '@/lib/logging/structuredLogger';
import { getNoMapPositionQueue } from '@/services/admin/noMapPositionQueue';

/** GET /api/admin/no-map-position: approved listings with no map position (#1370). Admin/moderator only. */
export async function GET(request: Request) {
  try {
    const { getUserFromCookie } = await import('@/lib/supabase/getUserFromCookie');
    const user = await getUserFromCookie();
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    if (!(await isAdminOrModerator(user.id))) {
      logger.warn('Forbidden access attempt to no-map-position API', {
        userId: user.id,
        ...getRequestMetadata(request),
      });
      return NextResponse.json(
        { error: 'Forbidden - Admin or Moderator access required' },
        { status: 403 },
      );
    }

    return NextResponse.json({ data: await getNoMapPositionQueue() });
  } catch (err) {
    logger.error('Error loading no-map-position list', err instanceof Error ? err : undefined, {
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
