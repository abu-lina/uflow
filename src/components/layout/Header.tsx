'use client';

import { useCallback, useState, useRef, useEffect } from 'react';

import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useRouter, usePathname } from 'next/navigation';

import { ChevronDown, Plus } from 'lucide-react';

import { Logo } from '@/components/ui/Logo';
import { ProfileIcon } from '@/components/ui/icons/ProfileIcon';
import { SearchBar } from '@/features/search/components/SearchBar';
import { SectionSelector } from '@/features/search/components/SectionSelector';
import { useAuth } from '@/providers/auth-provider';
import { useSearch } from '@/providers/search-provider';
import type { Section } from '@/providers/search-provider';
import { useScrollDirection } from '@/hooks/useScrollDirection';
import { useLanguage } from '@/providers/LanguageProvider';
import { useIsAdmin } from '@/hooks/useIsAdmin';
import {
  AdminStatusFilter,
  type ReviewStatusFilter,
} from '@/features/admin/components/AdminStatusFilter';
import { toast } from 'sonner';
import { SECTION_META } from '@/config/sectionFilters';
import {
  buildResultsUrl,
  getResultsPathForSection,
  resolveSectionFromRoute,
} from '@/features/search/discoveryQuery';

// Dynamic imports for modals (Plan 007: reduce shared bundle)
const SignupModal = dynamic(
  () =>
    import('@/features/auth/components/SignupModal').then((mod) => ({ default: mod.SignupModal })),
  { ssr: false },
);
const LoginModal = dynamic(
  () =>
    import('@/features/auth/components/LoginModal').then((mod) => ({ default: mod.LoginModal })),
  { ssr: false },
);

export function Header() {
  const [showSignupModal, setShowSignupModal] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const profileTriggerRef = useRef<HTMLButtonElement>(null);
  // Set when the header's login window closes. The Login button it would hand focus back to is replaced by the
  // profile menu once the session arrives, so focus moves there instead of falling to the page body.
  const focusProfileAfterLoginRef = useRef(false);
  const { user, signOut, isLoading: loading } = useAuth();

  useEffect(() => {
    if (!focusProfileAfterLoginRef.current) return;
    if (loading) return;
    if (user) {
      focusProfileAfterLoginRef.current = false;
      profileTriggerRef.current?.focus();
      return;
    }
    // Closed without logging in: drop the wish so a later sign-in elsewhere does not move focus.
    const timer = setTimeout(() => {
      focusProfileAfterLoginRef.current = false;
    }, 5000);
    return () => clearTimeout(timer);
  }, [user, loading, showLoginModal]);
  const router = useRouter();
  const pathname = usePathname();
  const { selectedSection, setSelectedSection } = useSearch();
  const { isVisible } = useScrollDirection(pathname);
  const { t } = useLanguage();
  const { isAdmin } = useIsAdmin();

  // Plan 235: Admin status filter — mirrors mobile pattern from ProvidersContent.
  // Read from window.location.search instead of useSearchParams to avoid adding a
  // Suspense boundary requirement to the layout-level Header component.
  const [adminStatus, setAdminStatus] = useState<ReviewStatusFilter>(null);

  // Sync admin status from URL on mount and when pathname changes
  useEffect(() => {
    if (!isAdmin) return;
    const params = new URLSearchParams(window.location.search);
    const status = params.get('status');
    setAdminStatus(
      status === 'approved' ||
        status === 'pending' ||
        status === 'rejected' ||
        status === 'needs_revision'
        ? status
        : null,
    );
  }, [isAdmin, pathname]);

  const handleStatusChange = useCallback(
    (newStatus: ReviewStatusFilter) => {
      setAdminStatus(newStatus);
      const params = new URLSearchParams(window.location.search);
      if (newStatus) {
        params.set('status', newStatus);
      } else {
        params.delete('status');
      }
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  const handleSectionChange = (section: Section) => {
    if (!SECTION_META[section].active) {
      const label = t(SECTION_META[section].labelKey);
      toast.info(`${label} is coming soon`, {
        description: "We're working on it — stay tuned.",
        position: 'bottom-center',
      });
      return;
    }
    setSelectedSection(section);
    router.push(getResultsPathForSection(section));
  };

  // Handle search submission - navigate to providers page
  const handleSearchSubmit = (query: string, location: string, filters?: string[]) => {
    const section = resolveSectionFromRoute(pathname, new URLSearchParams());
    // Use filters passed from SearchBar if provided; otherwise fall back to URL params
    const resolvedFilters = filters !== undefined ? filters : currentFiltersFromUrl();
    const url = buildResultsUrl({
      section,
      city: location || null,
      query: query || null,
      filters: resolvedFilters,
      status: adminStatus || null,
    });
    router.push(url);
  };

  function currentFiltersFromUrl(): string[] | undefined {
    const current = new URLSearchParams(window.location.search);
    return current.get('filters')?.split(',').filter(Boolean);
  }

  // Handle clear search - navigate to providers without query
  const handleClearSearch = () => {
    const section = resolveSectionFromRoute(pathname, new URLSearchParams());
    router.push(buildResultsUrl({ section, status: adminStatus || null }));
  };

  // Handle location change - navigate to providers with new location
  const handleLocationChange = (location: string) => {
    const section = resolveSectionFromRoute(pathname, new URLSearchParams());
    const current = new URLSearchParams(window.location.search);
    const q = current.get('q');
    const filters = current.get('filters')?.split(',').filter(Boolean);
    const url = buildResultsUrl({
      section,
      city: location || null,
      query: q || null,
      filters,
      status: adminStatus || null,
    });
    router.push(url);
  };

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    }
    if (dropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    } else {
      document.removeEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [dropdownOpen]);

  // Handle About link click - scroll to section on home page, navigate otherwise
  const handleAboutClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (pathname === '/') {
      e.preventDefault();
      const aboutSection = document.getElementById('about');
      if (aboutSection) {
        aboutSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
    // If not on home page, let the default Link behavior handle navigation
  };

  // Publish the header's measured height as a CSS custom property so
  // downstream pages (e.g. ProvidersContent) can size their top-padding
  // dynamically instead of relying on a hardcoded px value.
  useEffect(() => {
    const el = headerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) {
        const height = entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight;
        document.documentElement.style.setProperty('--desktop-header-height', `${height}px`);
      }
    });
    ro.observe(el, { box: 'border-box' });
    return () => ro.disconnect();
  }, []);

  return (
    <>
      {/* globals.css slides it away below xl (#1123) and decides when focus or an open menu
          (aria-expanded) keeps it shown; data-scroll-hidden is only the scroll direction. */}
      <header
        ref={headerRef}
        className="header-gradient fixed left-0 right-0 top-0 z-50 w-full pt-[calc(env(safe-area-inset-top)+16px)] transition-all duration-300"
        data-desktop-header=""
        data-scroll-hidden={isVisible ? undefined : ''}
      >
        <nav className="flex w-full flex-col items-center gap-4 py-2">
          {/* Top row: Logo + About + SectionSelector + Auth. Below xl the selector
              drops to its own row; a fixed 800px center column clipped the sides (#1113). */}
          <div className="grid w-full grid-cols-[1fr_auto] items-center gap-x-6 gap-y-4 px-12 xl:grid-cols-[1fr_minmax(0,800px)_1fr]">
            {/* Left: Logo + About */}
            <div className="flex h-14 items-center justify-start gap-8 whitespace-nowrap">
              <Link
                aria-label="Zur Startseite"
                className="relative flex flex-shrink-0 items-center justify-center"
                href="/"
              >
                <div className="flex items-center gap-1">
                  <Logo className="size-8 flex-shrink-0 text-white" height={32} width={32} />
                  <span className="font-inter-tight text-lg font-semibold text-primary">
                    UMMAH FLOW
                  </span>
                </div>
              </Link>
              {!user && (
                <Link
                  className="flex h-12 items-center justify-start rounded-xl px-5 text-base font-medium text-content-heading hover:bg-neutral-light hover:text-content"
                  href="/about"
                  onClick={handleAboutClick}
                >
                  {t('navigation.about')}
                </Link>
              )}
            </div>

            {/* Center: SectionSelector */}
            <div className="col-span-2 row-start-2 mx-auto w-full max-w-[800px] xl:col-span-1 xl:col-start-2 xl:row-start-1">
              <SectionSelector
                selectedSection={selectedSection}
                onSectionChange={handleSectionChange}
              />
            </div>

            {/* Right: Auth */}
            <div className="col-start-2 row-start-1 flex h-12 items-center justify-end gap-4 whitespace-nowrap xl:col-start-3">
              <Link
                aria-label={t('navigation.create')}
                className="hidden h-10 w-10 items-center justify-center rounded-xl border border-border text-content md:flex"
                href="/create"
              >
                <Plus aria-hidden="true" className="h-icon-sm w-icon-sm" />
              </Link>
              {loading ? (
                // Sized by the real Login/Register labels so the grid, and the tabs in it,
                // do not shift when auth resolves (#1113).
                <div
                  aria-hidden="true"
                  className="flex h-10 animate-pulse items-center gap-4 rounded-xl bg-neutral-100 font-inter-tight"
                >
                  <span className="invisible border px-5 text-base font-medium">
                    {t('navigation.login')}
                  </span>
                  <span className="invisible px-5 text-base font-medium">
                    {t('navigation.register')}
                  </span>
                </div>
              ) : user ? (
                <>
                  <div ref={dropdownRef} className="relative">
                    <button
                      ref={profileTriggerRef}
                      aria-expanded={dropdownOpen}
                      aria-label="Profil Dropdown öffnen"
                      className="flex items-center gap-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                      data-testid="profile-menu-trigger"
                      onClick={() => setDropdownOpen((open) => !open)}
                    >
                      <ProfileIcon className="shrink-0" isActive={dropdownOpen} />
                      <ChevronDown
                        aria-hidden="true"
                        className={`-ms-2 size-6 text-content transition-transform duration-200 ${dropdownOpen ? 'rotate-180' : ''}`}
                      />
                    </button>
                    {dropdownOpen && (
                      <div className="absolute end-0 top-full z-40 mt-1 w-48 rounded-lg bg-white py-1 shadow-lg ring-1 ring-black/5">
                        {isAdmin && (
                          <>
                            <p className="px-4 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">
                              {t('navigation.admin')}
                            </p>
                            <Link
                              className="block px-4 py-2 text-left text-base hover:bg-neutral-50"
                              href="/dashboard/providers/review"
                              onClick={() => setDropdownOpen(false)}
                            >
                              {t('navigation.providerReview')}
                            </Link>
                            <Link
                              className="block px-4 py-2 text-left text-base hover:bg-neutral-50"
                              href="/dashboard/halal-review"
                              onClick={() => setDropdownOpen(false)}
                            >
                              {t('navigation.halalReview')}
                            </Link>
                            <Link
                              className="block px-4 py-2 text-left text-base hover:bg-neutral-50"
                              href="/dashboard/enrichment"
                              onClick={() => setDropdownOpen(false)}
                            >
                              {t('navigation.enrichment')}
                            </Link>
                            <hr className="my-1 border-neutral-100" />
                          </>
                        )}
                        <button
                          className="block w-full px-4 py-2 text-left text-base hover:bg-neutral-50"
                          onClick={() => {
                            setDropdownOpen(false);
                            router.push('/profile');
                          }}
                        >
                          {t('profile.accountSettings')}
                        </button>
                        <button
                          className="block w-full px-4 py-2 text-left text-base text-danger hover:bg-neutral-50"
                          data-testid="logout-button"
                          onClick={async () => {
                            setDropdownOpen(false);
                            await signOut();
                            router.push('/');
                          }}
                        >
                          {t('auth.logout')}
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <button
                    className="flex items-center self-stretch rounded-xl border border-neutral px-5 text-base font-medium text-content"
                    onClick={() => setShowLoginModal(true)}
                  >
                    {t('navigation.login')}
                  </button>
                  <button
                    className="flex items-center self-stretch rounded-xl bg-primary px-5 text-base font-medium text-white hover:bg-primary/90"
                    onClick={() => setShowSignupModal(true)}
                  >
                    {t('navigation.register')}
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Bottom row: SearchBar centered */}
          <div className="flex w-full justify-center px-12">
            <SearchBar
              adminSlot={
                isAdmin ? (
                  <AdminStatusFilter
                    selectedStatus={adminStatus}
                    onStatusChange={handleStatusChange}
                  />
                ) : undefined
              }
              className="w-full max-w-[800px] !shadow-none"
              onClearSearch={handleClearSearch}
              onLocationChange={handleLocationChange}
              onSearchSubmit={handleSearchSubmit}
            />
          </div>
        </nav>
      </header>

      {showSignupModal && (
        <SignupModal
          onClose={() => setShowSignupModal(false)}
          onSwitchMode={() => {
            setShowSignupModal(false);
            setShowLoginModal(true);
          }}
        />
      )}
      {showLoginModal && (
        <LoginModal
          onClose={() => {
            focusProfileAfterLoginRef.current = true;
            setShowLoginModal(false);
          }}
          onSwitchMode={() => {
            setShowLoginModal(false);
            setShowSignupModal(true);
          }}
        />
      )}
    </>
  );
}
