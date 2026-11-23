// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import type { ReactElement } from 'react';

import { mockProviders } from '@/__tests__/mocks/providerData';
import { MobileProviderDetail } from '@/features/providers/components/MobileProviderDetail';
import { ProviderDetailPage } from '@/features/providers/pages/ProviderDetailPage';

const { back, push, replace, mobile } = vi.hoisted(() => ({
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  mobile: { value: false },
}));

// Own next/navigation mock: test-utils' mock hands out a fresh router per call.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ back, push, replace, prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/p/provider-1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => mobile.value }));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ t: (key: string) => key, language: 'de' }),
}));
vi.mock('@/providers/auth-provider', () => ({ useAuth: () => ({ user: null, isLoading: false }) }));

const render = (ui: ReactElement) =>
  rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

// No useTrackInAppNavigation mounted: every render here is a direct link.
describe('provider detail back on a direct link replaces with /food (#995)', () => {
  beforeEach(() => {
    back.mockClear();
    push.mockClear();
    replace.mockClear();
  });

  it('ProviderDetailPage desktop back', () => {
    mobile.value = false;
    render(<ProviderDetailPage provider={mockProviders[0]} />);

    fireEvent.click(screen.getByRole('button', { name: 'providerDetail.container.back' }));

    expect(replace).toHaveBeenCalledWith('/food');
    expect(push).not.toHaveBeenCalled();
  });

  it('ProviderDetailPage mobile back', () => {
    mobile.value = true;
    render(<ProviderDetailPage provider={mockProviders[0]} />);

    fireEvent.click(screen.getByRole('button', { name: 'providerDetail.container.back' }));

    expect(replace).toHaveBeenCalledWith('/food');
    expect(push).not.toHaveBeenCalled();
  });

  it('MobileProviderDetail back without an onBack prop', () => {
    render(<MobileProviderDetail provider={mockProviders[0]} />);

    fireEvent.click(screen.getByRole('button', { name: 'providerDetail.container.back' }));

    expect(replace).toHaveBeenCalledWith('/food');
    expect(push).not.toHaveBeenCalled();
  });
});
