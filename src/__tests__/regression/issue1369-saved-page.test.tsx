// @vitest-environment jsdom
/**
 * #1369: a saved delivery-only listing shows "Delivery only" with its city, never the marker street.
 * Mocks follow src/__tests__/app/(public)/saved/page-i18n.test.tsx.
 */
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const SAVED = [
  {
    id: 'loco-ulm',
    name: 'Loco Chicken | Ulm',
    type: 'provider',
    listing_type: 'food',
    address_street: 'This is a virtual venue',
    address_city: 'Ulm',
    images: null,
    category: { name_de: 'Hähnchen', category_images: null },
  },
  {
    id: 'fleischgut-ulm',
    name: 'Fleischgut Celik',
    type: 'provider',
    listing_type: 'food',
    address_street: 'Karlstraße 10',
    address_city: 'Ulm',
    images: null,
    category: { name_de: 'Döner', category_images: null },
  },
];

vi.mock('@/hooks/useListingPaths', () => ({ useListingPaths: () => (id: string) => `/p/${id}` }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: () => ({ data: SAVED, isLoading: false, error: null }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));
vi.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'user-1', email: 'user@example.com' }, isLoading: false }),
}));
vi.mock('@/providers/search-provider', () => ({
  useSearch: () => ({
    searchQuery: '',
    setSearchQuery: vi.fn(),
    selectedLocation: '',
    selectedSection: 'food',
  }),
}));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ language: 'en', t: (key: string) => key }),
}));
vi.mock('@/hooks/useAppStage', () => ({ useAppStage: () => ({ stage: 'stage3' }) }));
vi.mock('@/components/layout/PageLayout', () => ({
  PageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/layout/PageContentWrapper', () => ({
  PageContentWrapper: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/features/search/components/HomeSearchBar', () => ({ HomeSearchBar: () => null }));
vi.mock('@/components/ui/Icon', () => ({ Icon: () => null }));
vi.mock('@/components/shared/SelectableCard', () => ({
  SelectableCard: ({ title, bottomText }: { title: string; bottomText?: string }) => (
    <div data-testid={`card-${title}`}>{bottomText}</div>
  ),
}));
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('@/services/bookmarks', () => ({ deleteBookmark: vi.fn() }));
vi.mock('@/services/providers', () => ({ getAllBookmarkedItems: vi.fn() }));
vi.mock('@/lib/auth', () => ({
  signInWithEmailConfirmation: vi.fn(),
  signInWithMagicLink: vi.fn(),
}));

import SavedProvidersPage from '@/app/(public)/saved/page';

describe('#1369 Saved page: delivery-only listing shows the label, never the marker', () => {
  it('labels Loco Chicken and keeps the real street for Fleischgut', () => {
    render(<SavedProvidersPage />);
    expect(screen.getByTestId('card-Loco Chicken | Ulm')).toHaveTextContent(
      'providers.deliveryOnly, Ulm',
    );
    expect(screen.queryByText(/virtual venue/i)).toBeNull();
    expect(screen.getByTestId('card-Fleischgut Celik')).toHaveTextContent('Karlstraße 10, Ulm');
  });
});
