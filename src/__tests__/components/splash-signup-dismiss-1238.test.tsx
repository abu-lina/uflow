// @vitest-environment jsdom
/**
 * #1238 review: the main CTA marks the splash as seen.
 * #1265 removed the /signup link and its keep-splash exception.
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
});
