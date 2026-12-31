// @vitest-environment jsdom
/**
 * #1369: Profile > Created, Saved and Recommendations never show the virtual-venue marker as an address.
 * Mocks follow src/__tests__/regression/plan085-profile-nav-links.test.tsx.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// #1278: link targets come from useListingPaths; here they stay in the ID form the hook falls back to.
vi.mock('@/hooks/useListingPaths', () => ({
  useListingPaths: () => (id: string) => `/p/${id}`,
}));
import { render, screen, fireEvent } from '@testing-library/react';

// -- Capturable router spy (overrides global setup mock) ---------------------
const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    prefetch: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => '/profile',
}));

// -- next/dynamic mock -------------------------------------------------------
vi.mock('next/dynamic', () => ({
  default:
    (_loader: unknown, _options?: unknown) =>
    ({ children }: { children?: React.ReactNode }) =>
      children ? <>{children}</> : null,
}));

// -- next/image --------------------------------------------------------------
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => {
    const { src, alt, ...rest } = props;
    return <img alt={alt as string} src={src as string} {...rest} />;
  },
}));

// -- next/link ---------------------------------------------------------------
vi.mock('next/link', () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

// -- Auth / Language / isMobile hooks ----------------------------------------
vi.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({
    user: {
      id: 'user-1',
      email: 'owner@test.com',
      user_metadata: { full_name: 'Owner User' },
    },
    isLoading: false,
  }),
}));

vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({
    t: (key: string) => key,
    language: 'de',
  }),
}));

const mockIsSmallMobile = vi.fn(() => false);
vi.mock('@/hooks/useIsMobile', () => ({
  useIsSmallMobile: () => mockIsSmallMobile(),
  useIsMobile: () => mockIsSmallMobile(),
}));

// -- React Query mock: every provider list holds the virtual venue and a real street --
const MARKER = 'This is a virtual venue';
const lists: Record<string, unknown[]> = {
  'created-providers': [
    {
      provider_id: 'loco-created',
      provider_name: 'Loco Created',
      address_street: MARKER,
      address_city: 'Ulm',
      category: null,
      provider_images: null,
    },
    {
      provider_id: 'real-created',
      provider_name: 'Real Created',
      address_street: 'Karlstraße 10',
      address_city: 'Ulm',
      category: null,
      provider_images: null,
    },
  ],
  'saved-providers': [
    {
      id: 'loco-saved',
      name: 'Loco Saved',
      type: 'provider',
      address_street: MARKER,
      address_city: 'Ulm',
      images: null,
    },
  ],
  recommendations: [
    {
      provider_id: 'loco-rec',
      provider_name: 'Loco Rec',
      address_street: MARKER,
      address_city: 'Ulm',
      category: null,
      provider_images: null,
    },
  ],
};

vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: string[] }) => ({
    data: lists[queryKey[0]] ?? [],
    isLoading: false,
    error: null,
  }),
  useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData: vi.fn() }),
}));

// -- Services (fallback; useQuery mock makes them unreachable in render) -----
vi.mock('@/services/providers', () => ({
  getCreatedProviders: vi.fn(() => Promise.resolve([])),
  getAllBookmarkedItems: vi.fn(() => Promise.resolve([])),
  getRecommendations: vi.fn(() => Promise.resolve([])),
}));

vi.mock('@/services/communityServices', () => ({
  getCreatedCommunityServices: vi.fn(() => Promise.resolve([])),
  getRecommendedCommunityServices: vi.fn(() => Promise.resolve([])),
}));

vi.mock('@/services/dataExport', () => ({
  dataExportService: { exportUserData: vi.fn() },
}));

vi.mock('@/features/auth/services/authService', () => ({
  authService: { signOut: vi.fn() },
}));

// -- UI component mocks ------------------------------------------------------
// MobileProfileProviderCard: render a button so we can click it and capture onClick
vi.mock('@/components/shared/MobileProfileProviderCard', () => ({
  MobileProfileProviderCard: ({ title, onClick }: { title: string; onClick?: () => void }) => (
    <button data-testid={`mobile-card-${title}`} onClick={onClick} type="button">
      {title}
    </button>
  ),
}));

vi.mock('@/components/shared/SelectableCard', () => ({
  SelectableCard: ({ title, bottomText }: { title: string; bottomText?: string }) => (
    <div data-testid={`card-${title}`}>{bottomText}</div>
  ),
}));

// UserNavigationTabs: expose tab buttons so tests can switch tabs
vi.mock('@/components/shared/UserNavigationTabs', () => ({
  UserNavigationTabs: ({
    onTabChange,
  }: {
    activeTab: string;
    onTabChange: (tab: string) => void;
  }) => (
    <div>
      <button data-testid="tab-created" type="button" onClick={() => onTabChange('created')}>
        Created
      </button>
      <button data-testid="tab-saved" type="button" onClick={() => onTabChange('saved')}>
        Saved
      </button>
      <button
        data-testid="tab-recommendations"
        type="button"
        onClick={() => onTabChange('recommendations')}
      >
        Recommendations
      </button>
    </div>
  ),
  UserTab: {},
}));

vi.mock('@/features/providers/ProviderCreateForm', () => ({
  ProviderCreateForm: () => null,
}));

// Layout passthrough mocks
vi.mock('@/components/layout/ScrollablePageLayout', () => ({
  ScrollablePageLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/layout/PageContent', () => ({
  PageContent: ({
    children,
  }: {
    children: React.ReactNode;
    className?: string;
    maxWidth?: string;
  }) => <div>{children}</div>,
}));
vi.mock('@/components/layout/ContentSection', () => ({
  ContentSection: ({ children }: { children: React.ReactNode; className?: string }) => (
    <div>{children}</div>
  ),
}));
vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({ title }: { title: string }) => <div>{title}</div>,
}));

// UI primitive mocks
vi.mock('@/components/ui/LoadingSpinner', () => ({ LoadingSpinner: () => null }));
vi.mock('@/components/ui/SectionHeading', () => ({
  SectionHeading: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/ui/EmptyState', () => ({ EmptyState: () => null }));
vi.mock('@/components/ui/IconWithTitle', () => ({
  IconWithTitle: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/ui/FormInput', () => ({ FormInput: () => null }));
vi.mock('@/components/ui/BrokenHeartIcon', () => ({ BrokenHeartIcon: () => null }));

vi.mock('@/components/common/error-boundary/ErrorBoundary', () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@iconify/react', () => ({ Icon: () => null }));
vi.mock('lucide-react', () => ({
  CircleHelp: () => null,
  LogOut: () => null,
  User: () => null,
  Lock: () => null,
  FileText: () => null,
  AlertTriangle: () => null,
  Heart: () => null,
  Download: () => null,
  Shield: () => null,
  Eye: () => null,
  EyeOff: () => null,
  Scale: () => null,
  Save: () => null,
  ChevronRight: () => null,
}));

vi.mock('@/utils/imageUtils', () => ({
  getFirstImageUrl: () => null,
  getAllTrustedImageUrls: () => [],
  PLACEHOLDER_IMAGE: '/placeholder.jpg',
}));

// -- Import under test -------------------------------------------------------
import { ProfileContent } from '@/app/(public)/profile/ProfileContent';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const serverUser = { id: 'user-1', email: 'user@example.com', user_metadata: {} } as any;

describe('#1369 Profile lists: delivery-only listings show the label, never the marker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsSmallMobile.mockReturnValue(false);
  });

  it.each([
    ['created', 'Loco Created'],
    ['saved', 'Loco Saved'],
    ['recommendations', 'Loco Rec'],
  ])('%s tab', (tab, title) => {
    render(<ProfileContent user={serverUser} />);
    fireEvent.click(screen.getByTestId(`tab-${tab}`));
    expect(screen.getByTestId(`card-${title}`)).toHaveTextContent('providers.deliveryOnly, Ulm');
    expect(screen.queryByText(/virtual venue/i)).toBeNull();
  });

  it('keeps a real street', () => {
    render(<ProfileContent user={serverUser} />);
    fireEvent.click(screen.getByTestId('tab-created'));
    expect(screen.getByTestId('card-Real Created')).toHaveTextContent('Karlstraße 10, Ulm');
  });
});
