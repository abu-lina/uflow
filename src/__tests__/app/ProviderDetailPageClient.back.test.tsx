// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

import { mockProviders } from '@/__tests__/mocks/providerData';
import type { Provider } from '@/services/providers';
import type { ProviderDetailPageClient as Client } from '@/app/(public)/p/[id]/ProviderDetailPageClient';

const { back, push, replace } = vi.hoisted(() => ({
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back, push, replace }),
  usePathname: () => '/p/provider-1',
  notFound: vi.fn(),
}));

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
    matches: true, // desktop: the modal branch mounts
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })),
});

vi.mock('@/hooks/useIsAdmin', () => ({ useIsAdmin: () => ({ isAdmin: false }) }));
vi.mock('@/hooks/useProvider', () => ({
  useProvider: () => ({
    data: { ...mockProviders[0], offers: [], needs: [] } as Provider,
    isLoading: false,
    error: null,
  }),
}));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ t: (key: string) => key, language: 'en' }),
}));
vi.mock('@/features/admin/components/AdminProviderDetailButtons', () => ({
  AdminProviderDetailButtons: () => null,
}));
vi.mock('@/features/providers/pages/ProviderDetailModal', () => ({
  ProviderDetailModal: ({ onClose }: { onClose: () => void }) => (
    <button onClick={onClose}>close</button>
  ),
}));
vi.mock('@/features/providers/pages/ProviderDetailPage', () => ({
  ProviderDetailPage: () => null,
}));
vi.mock('next/dynamic', () => ({
  default: (loader: () => Promise<{ default: React.ComponentType }>) => {
    let Component: React.ComponentType | null = null;
    const promise = loader().then((mod) => {
      Component = mod.default;
    });
    const DynamicComponent = (props: Record<string, unknown>) => {
      if (!Component) throw promise;
      return <Component {...props} />;
    };
    return DynamicComponent;
  },
}));

let ProviderDetailPageClient: typeof Client;

beforeAll(async () => {
  ProviderDetailPageClient = (await import('@/app/(public)/p/[id]/ProviderDetailPageClient'))
    .ProviderDetailPageClient;
}, 60_000);

describe('ProviderDetailPageClient back behaviour (#995)', () => {
  it('desktop close on a direct link replaces the page with /food instead of pushing', async () => {
    render(<ProviderDetailPageClient providerId="provider-1" />);

    fireEvent.click(await screen.findByText('close'));

    expect(replace).toHaveBeenCalledWith('/food');
    expect(push).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });
});
