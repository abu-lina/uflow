// @vitest-environment jsdom
/** #1173: signed out, Save asks for a login in the login window and stays on the provider. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import type { ReactElement } from 'react';

import { mockProviders } from '@/__tests__/mocks/providerData';
import { ProviderDetailModal } from '@/features/providers/pages/ProviderDetailModal';
import { ProviderDetailPage } from '@/features/providers/pages/ProviderDetailPage';

const { push, replace, mobile, auth } = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  mobile: { value: false },
  auth: { value: { user: null as null | { id: string }, isLoading: false } },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back: vi.fn(), push, replace, prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/p/provider-1',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => mobile.value }));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ t: (key: string) => key, language: 'de' }),
}));
vi.mock('@/providers/auth-provider', () => ({ useAuth: () => auth.value }));
vi.mock('@/features/auth/components/LoginModal', () => ({
  LoginModal: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="login-modal">
      <button type="button" onClick={onClose}>
        close login
      </button>
    </div>
  ),
}));

const render = (ui: ReactElement) =>
  rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

beforeEach(() => {
  push.mockClear();
  replace.mockClear();
  localStorage.setItem('uf_halal_popup_view_count', '10');
  auth.value = { user: null, isLoading: false };
});

describe('when I am signed out and press Save, the login window opens and I stay on the provider', () => {
  it.each([
    ['phone page', true],
    ['desktop page', false],
  ])('ProviderDetailPage (%s)', async (_label, isMobile) => {
    mobile.value = isMobile;
    render(<ProviderDetailPage provider={mockProviders[0]} />);

    fireEvent.click(screen.getAllByText('actions.save')[0]);

    expect(await screen.findByTestId('login-modal')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('ProviderDetailModal (pop-up from the list)', async () => {
    render(<ProviderDetailModal provider={mockProviders[0]} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /providers\.save/ }));

    expect(await screen.findByTestId('login-modal')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('closing the login window leaves the provider pop-up open', async () => {
    const onClose = vi.fn();
    render(<ProviderDetailModal provider={mockProviders[0]} onClose={onClose} />);

    fireEvent.click(screen.getByRole('button', { name: /providers\.save/ }));
    // The stub renders inline, inside the pop-up's aria-hidden background; the real LoginModal is its own portal.
    fireEvent.click(await screen.findByRole('button', { name: 'close login', hidden: true }));

    expect(screen.queryByTestId('login-modal')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('while the session is still loading, Save does not ask a signed-in visitor to log in', () => {
  it.each([
    ['ProviderDetailPage phone', () => <ProviderDetailPage provider={mockProviders[0]} />, true],
    ['ProviderDetailPage desktop', () => <ProviderDetailPage provider={mockProviders[0]} />, false],
  ])('%s', async (_l, ui, isMobile) => {
    mobile.value = isMobile;
    auth.value = { user: null, isLoading: true };
    render(ui());
    fireEvent.click(screen.getAllByText('actions.save')[0]);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('login-modal')).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it('ProviderDetailModal', async () => {
    auth.value = { user: null, isLoading: true };
    render(<ProviderDetailModal provider={mockProviders[0]} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /providers\.save/ }));
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('login-modal')).toBeNull();
  });
});
