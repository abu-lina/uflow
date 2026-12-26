// @vitest-environment jsdom
/**
 * #1238: landing CTAs are tracked in Plausible (no personal data).
 * #1265: no secondary /signup link under the CTA (the header Register button covers it).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, fireEvent } from '@testing-library/react';
import type { ReactElement } from 'react';
import { LanguageProvider } from '@/providers/LanguageProvider';
import { SplashContent } from '@/components/shared/SplashContent';
import { LandingHero } from '@/components/shared/LandingHero';
import { shouldRedirectToWaitlist } from '@/lib/middleware-utils';

const render = (ui: ReactElement) => rtlRender(<LanguageProvider>{ui}</LanguageProvider>);
const push = vi.fn();
vi.mock('@/lib/analytics/plausible', () => ({ trackEvent: vi.fn() }));
const redirect = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
vi.mock('@/providers/splash-provider', () => ({
  useSplash: () => ({ isFirstVisit: false }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  redirect: (url: string) => redirect(url),
}));
const launched = vi.hoisted(() => ({ value: false }));
vi.mock('@/config/feature-flags', async (orig) => ({
  ...(await orig<typeof import('@/config/feature-flags')>()),
  getFeatureFlag: (key: string) => (key === 'isAppLaunched' ? launched.value : false),
}));

import { trackEvent } from '@/lib/analytics/plausible';

beforeEach(() => {
  vi.clearAllMocks();
  launched.value = false;
});

describe('mobile splash', () => {
  it('tapping the main CTA records a tap event with only the location and keeps its destination', () => {
    const onContinue = vi.fn();
    render(<SplashContent onContinue={onContinue} />);
    fireEvent.click(screen.getByRole('button', { name: /Discover Muslim Providers/i }));
    expect(onContinue).toHaveBeenCalled();
    expect(trackEvent).toHaveBeenCalledWith('landing_cta_tap', { location: 'splash' });
  });

  it('#1265: shows no Sign up link under the main button', () => {
    render(<SplashContent onContinue={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Discover Muslim Providers/i })).toBeInTheDocument();
    expect(document.querySelector('a[href^="/signup"]')).toBeNull();
    expect(screen.queryByRole('link', { name: /sign up/i })).toBeNull();
  });
});

describe('desktop hero', () => {
  // Returning visitor: skips the typewriter reveal so the button is there at once.
  beforeEach(() => localStorage.setItem('hasVisitedLanding', 'true'));

  it('tapping the main CTA records a tap event and still opens /food', async () => {
    render(<LandingHero />);
    fireEvent.click(await screen.findByRole('button', { name: /Discover your Ummah/i }));
    expect(push).toHaveBeenCalledWith('/food');
    expect(trackEvent).toHaveBeenCalledWith('landing_cta_tap', { location: 'hero' });
  });

  it('#1265: shows "Discover your Ummah" and no Sign up link under it', async () => {
    render(<LandingHero />);
    await screen.findByRole('button', { name: /Discover your Ummah/i });
    expect(document.querySelector('a[href^="/signup"]')).toBeNull();
    expect(screen.queryByRole('link', { name: /sign up/i })).toBeNull();
  });
});

describe('utm_source on /', () => {
  it('is not dropped by the middleware redirect check', async () => {
    expect(await shouldRedirectToWaitlist('/', false)).toBe(false);
  });

  it('stays in the URL when the app is launched and / redirects', async () => {
    launched.value = true;
    const { default: Home } = await import('@/app/page');
    await expect(
      Home({ searchParams: Promise.resolve({ utm_source: 'instagram' }) }),
    ).rejects.toThrow(/REDIRECT:.*utm_source=instagram/);
  });

  it('is left alone on the landing page when the app is not launched', async () => {
    const { default: Home } = await import('@/app/page');
    await expect(
      Home({ searchParams: Promise.resolve({ utm_source: 'instagram' }) }),
    ).resolves.toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });
});
