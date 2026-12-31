import { describe, expect, it, vi } from 'vitest';

const redirect = vi.fn();
vi.mock('next/navigation', () => ({ redirect: (path: string) => redirect(path) }));

describe('#1376 /dashboard', () => {
  it('when I open /dashboard directly, I am redirected to the provider review queue', async () => {
    const { default: DashboardPage } = await import('./page');
    DashboardPage();
    expect(redirect).toHaveBeenCalledWith('/dashboard/providers/review');
  });
});
