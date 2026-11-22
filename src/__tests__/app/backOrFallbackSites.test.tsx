// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { back, push, replace, nav } = vi.hoisted(() => ({
  back: vi.fn(),
  push: vi.fn(),
  replace: vi.fn(),
  nav: { pathname: '/' },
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
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ language: 'en', t: (key: string) => key }),
}));
vi.mock('@/providers/auth-provider', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('@/config/feature-flags', () => ({ getFeatureFlag: () => true }));
vi.mock('@/features/chat/components/ChatWidget', () => ({ ChatWidget: () => null }));

type Site = {
  name: string;
  path: string;
  label: string;
  load: () => Promise<ComponentType>;
};

const sites: Site[] = [
  {
    name: 'terms',
    path: '/terms',
    label: 'back',
    load: async () =>
      (await import('@/app/(public)/terms/TermsOfServiceContent')).TermsOfServiceContent,
  },
  {
    name: 'privacy',
    path: '/privacy-policy',
    label: 'back',
    load: async () =>
      (await import('@/app/(public)/privacy-policy/PrivacyPolicyContent')).PrivacyPolicyContent,
  },
  {
    name: 'impressum',
    path: '/impressum',
    label: 'back',
    load: async () => (await import('@/app/(public)/impressum/ImpressumContent')).ImpressumContent,
  },
  {
    name: 'chat',
    path: '/chat',
    label: 'common.close',
    load: async () => (await import('@/app/(public)/chat/page')).default,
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
  const Page = await site.load();
  render(<Page />);
}

describe('back and close at the remaining router.back() sites (#995)', () => {
  beforeEach(() => {
    back.mockClear();
    push.mockClear();
  });

  describe.each(sites)('$name', (site) => {
    it('opened by direct link, back or close lands on /', async () => {
      await setup(site, site.path);

      fireEvent.click(screen.getByRole('button', { name: site.label }));

      expect(push).toHaveBeenCalledWith('/');
      expect(back).not.toHaveBeenCalled();
    });

    it('reached from inside the app, back or close returns to the previous page', async () => {
      await setup(site, '/food');

      fireEvent.click(screen.getByRole('button', { name: site.label }));

      expect(back).toHaveBeenCalled();
      expect(push).not.toHaveBeenCalled();
    });
  });

  it('every router.back() call site in src/ goes through useBackOrFallback', () => {
    const src = join(process.cwd(), 'src');
    const allowed = new Set(['hooks/useBackOrFallback.ts']);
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

  it('every useBackOrFallback call outside the #986 detail pages falls back to /', () => {
    const src = join(process.cwd(), 'src');
    // Provider and community-service detail keep the /food default from #986.
    const detailPages = new Set([
      'app/(public)/community-services/[community_service_id]/CommunityServiceDetailPageClient.tsx',
      'app/(public)/p/[id]/ProviderDetailPageClient.tsx',
      'features/providers/components/MobileProviderDetail.tsx',
      'features/providers/pages/ProviderDetailPage.tsx',
    ]);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (entry !== '__tests__' && entry !== '__mocks__' && entry !== 'hooks') walk(full);
        } else if (/\.tsx?$/.test(entry) && !detailPages.has(relative(src, full))) {
          const calls = readFileSync(full, 'utf8').match(/useBackOrFallback\([^)]*\)/g) ?? [];
          if (calls.some((call) => call !== "useBackOrFallback('/')"))
            offenders.push(relative(src, full));
        }
      }
    };
    walk(src);

    expect(offenders).toEqual([]);
  });
});
