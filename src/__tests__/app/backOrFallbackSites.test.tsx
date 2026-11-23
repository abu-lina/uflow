// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { Suspense, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { back, push, replace, nav } = vi.hoisted(() => ({
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  nav: { pathname: '/' },
}));

// React 18 in tests has no `use`; the edit sub-pages unwrap params with it.
vi.mock('react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react')>()),
  use: <T,>(x: T): T => x,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ back, push, replace }),
  usePathname: () => nav.pathname,
}));
vi.mock('@/components/layout/PageHeader', () => ({
  PageHeader: ({ onBack }: { onBack: () => void }) => (
    <button onClick={onBack} aria-label="back">
      back
    </button>
  ),
}));
vi.mock('@/components/layout/EditSubPageLayout', () => ({
  EditSubPageLayout: ({
    primaryButton,
  }: {
    primaryButton: { label: string; onClick: () => void };
  }) => <button onClick={primaryButton.onClick}>{primaryButton.label}</button>,
}));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ language: 'en', t: (key: string) => key }),
}));
vi.mock('@/providers/auth-provider', () => ({ useAuth: () => ({ user: null, isLoading: false }) }));
vi.mock('@/features/auth/services/authService', () => ({ authService: {} }));
vi.mock('@/config/feature-flags', () => ({ getFeatureFlag: () => true }));
vi.mock('@/features/chat/components/ChatWidget', () => ({ ChatWidget: () => null }));

type Site = {
  name: string;
  path: string;
  button: string;
  fallback: string;
  load: () => Promise<ReactElement>;
};

const user = { id: 'u1', email: 'a@b.de', user_metadata: { full_name: 'Amina K' } };

const sites: Site[] = [
  {
    name: 'terms',
    path: '/terms',
    button: 'back',
    fallback: '/',
    load: async () => {
      const { TermsOfServiceContent } = await import('@/app/(public)/terms/TermsOfServiceContent');
      return <TermsOfServiceContent />;
    },
  },
  {
    name: 'privacy',
    path: '/privacy-policy',
    button: 'back',
    fallback: '/',
    load: async () => {
      const { PrivacyPolicyContent } =
        await import('@/app/(public)/privacy-policy/PrivacyPolicyContent');
      return <PrivacyPolicyContent />;
    },
  },
  {
    name: 'impressum',
    path: '/impressum',
    button: 'back',
    fallback: '/',
    load: async () => {
      const { ImpressumContent } = await import('@/app/(public)/impressum/ImpressumContent');
      return <ImpressumContent />;
    },
  },
  {
    name: 'chat',
    path: '/chat',
    button: 'common.close',
    fallback: '/',
    load: async () => {
      const { default: ChatPage } = await import('@/app/(public)/chat/page');
      return <ChatPage />;
    },
  },
  {
    name: 'profile edit',
    path: '/profile/edit',
    button: 'back',
    fallback: '/',
    load: async () => {
      const { ProfileEditContent } = await import('@/app/(public)/profile/edit/ProfileEditContent');
      return <ProfileEditContent user={user as never} />;
    },
  },
  {
    name: 'edit sub-page Save (hours)',
    path: '/dashboard/providers/p1/edit/hours',
    button: 'Save',
    fallback: '/dashboard/providers/p1/edit',
    load: async () => {
      const { default: EditHoursPage } =
        await import('@/app/(dashboard)/dashboard/providers/[id]/edit/hours/page');
      return <EditHoursPage params={{ id: 'p1' } as unknown as Promise<{ id: string }>} />;
    },
  },
];

// The hook tracks the entry page in module state; reload the hook and the page per test.
async function setup(site: Site, enteredFrom: string) {
  vi.resetModules();
  const { useTrackInAppNavigation } = await import('@/hooks/useBackOrFallback');
  nav.pathname = enteredFrom;
  const tracker = renderHook(() => useTrackInAppNavigation());
  nav.pathname = site.path;
  tracker.rerender();
  const page = await site.load();
  await act(async () => {
    render(<Suspense>{page}</Suspense>);
  });
}

describe('back and close at the remaining router.back() sites (#995)', () => {
  beforeEach(() => {
    back.mockClear();
    push.mockClear();
    replace.mockClear();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ json: () => Promise.resolve({}) })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe.each(sites)('$name', (site) => {
    it(`opened by direct link, lands on ${site.fallback} without keeping the page in history`, async () => {
      await setup(site, site.path);

      fireEvent.click(await screen.findByRole('button', { name: site.button }));

      expect(replace).toHaveBeenCalledWith(site.fallback);
      expect(push).not.toHaveBeenCalled();
      expect(back).not.toHaveBeenCalled();
    });

    it('reached from inside the app, returns to the previous page', async () => {
      await setup(site, '/food');

      fireEvent.click(await screen.findByRole('button', { name: site.button }));

      expect(back).toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
    });
  });

  it('every router.back() call site in src/ goes through useBackOrFallback or is listed here', () => {
    const src = join(process.cwd(), 'src');
    const allowed = new Set([
      'hooks/useBackOrFallback.ts',
      // Owner decision on #995: search keeps its window.history.length guard.
      'app/(public)/search/page.tsx',
    ]);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (entry !== '__tests__' && entry !== '__mocks__') walk(full);
        } else if (/\.tsx?$/.test(entry) && !allowed.has(relative(src, full))) {
          if (/router\.back\(\)/.test(readFileSync(full, 'utf8')))
            offenders.push(relative(src, full));
        }
      }
    };
    walk(src);

    expect(offenders).toEqual([]);
  });
});
