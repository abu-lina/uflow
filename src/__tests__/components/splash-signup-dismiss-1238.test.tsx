// @vitest-environment jsdom
/**
 * #1238 review: the /signup link on the splash must not mark the splash as seen.
 * Goes through MobileSplashScreen, where the dismiss handler lives.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { LanguageProvider } from '@/providers/LanguageProvider';
import { SplashProvider, useSplash } from '@/providers/splash-provider';
import { MobileSplashScreen } from '@/components/shared/MobileSplashScreen';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('@/lib/analytics/plausible', () => ({ trackEvent: vi.fn() }));
vi.mock('@/hooks/useWaitlistFlow', () => ({
  useWaitlistFlow: () => ({
    currentState: 'splash',
    flowData: {},
    isInitialized: true,
    handleContinue: vi.fn(),
    handleAboutComplete: vi.fn(),
    handleWaitlistSuccess: vi.fn(),
    handleSuccessComplete: vi.fn(),
    handleAboutCompleteFromEarlyAccess: vi.fn(),
    handleProviderQuestion: vi.fn(),
    handleWaitlistComplete: vi.fn(),
  }),
}));

function Probe() {
  const { isSplashVisible } = useSplash();
  return <output data-testid="splash-visible">{String(isSplashVisible)}</output>;
}

function renderSplash() {
  render(
    <LanguageProvider>
      <SplashProvider>
        <Probe />
        <MobileSplashScreen />
      </SplashProvider>
    </LanguageProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

describe('splash dismissal', () => {
  it('still dismisses the splash when the main CTA is tapped', () => {
    renderSplash();
    expect(screen.getByTestId('splash-visible')).toHaveTextContent('true');
    fireEvent.click(screen.getByRole('button', { name: /Discover Muslim Providers/i }));
    expect(screen.getByTestId('splash-visible')).toHaveTextContent('false');
  });

  it('keeps the splash unseen when the /signup link is tapped', () => {
    renderSplash();
    expect(screen.getByTestId('splash-visible')).toHaveTextContent('true');
    const link = document.querySelector('a[href="/signup"]') as HTMLAnchorElement;
    fireEvent.click(link);
    expect(screen.getByTestId('splash-visible')).toHaveTextContent('true');
  });
});
