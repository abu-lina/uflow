'use client';

import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';

import { PageHeader } from '@/components/layout/PageHeader';
import Image from 'next/image';
import { PageLayout } from '@/components/layout/PageLayout';
import { HeaderSpacer } from '@/components/layout/HeaderSpacer';
import { PageContentWrapper } from '@/components/layout/PageContentWrapper';
import { AboutCard } from '@/components/shared/AboutCard';
import { Button } from '@/components/ui/Button';
import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';
import { useLanguage } from '@/providers/LanguageProvider';
import { useBackOrFallback } from '@/hooks/useBackOrFallback';

interface AboutPageContentProps {
  onComplete?: () => void;
  showSplashHeader?: boolean;
}

export function AboutPageContent({ onComplete, showSplashHeader = false }: AboutPageContentProps) {
  const router = useRouter();
  const goBack = useBackOrFallback('/');
  const { t } = useLanguage();

  // Get translated quotes
  const translatedQuotes = [
    {
      heading: t('about.quotes.second.heading'),
      quote: t('about.quotes.second.quote'),
    },
    {
      heading: t('about.quotes.third.heading'),
      quote: t('about.quotes.third.quote'),
    },
  ];
  const [currentCardIndex, setCurrentCardIndex] = useState(0);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [isMounted, setIsMounted] = useState(false);
  const touchStartX = useRef<number>(0);
  const touchEndX = useRef<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.targetTouches[0].clientX;
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    touchEndX.current = e.targetTouches[0].clientX;
  };

  const handleTouchEnd = () => {
    if (!touchStartX.current || !touchEndX.current) return;

    const distance = touchStartX.current - touchEndX.current;
    const isLeftSwipe = distance > 50;
    const isRightSwipe = distance < -50;

    if (isLeftSwipe && currentCardIndex < translatedQuotes.length - 1) {
      setIsTransitioning(true);
      setCurrentCardIndex(currentCardIndex + 1);
    }
    if (isRightSwipe && currentCardIndex > 0) {
      setIsTransitioning(true);
      setCurrentCardIndex(currentCardIndex - 1);
    }
  };

  const changeCard = (newIndex: number) => {
    if (newIndex !== currentCardIndex && newIndex >= 0 && newIndex < translatedQuotes.length) {
      setIsTransitioning(true);
      setCurrentCardIndex(newIndex);
    }
  };

  useEffect(() => {
    if (isTransitioning) {
      const timer = setTimeout(() => {
        setIsTransitioning(false);
      }, 300); // Match transition duration
      return () => clearTimeout(timer);
    }
  }, [isTransitioning]);

  // Splash/onboarding mode has no header, so the switcher floats there; otherwise it sits
  // in the phone header below and, on desktop, in the footer (DesktopFooter), so it covers nothing (#1147).
  const languageSwitcherPortal =
    showSplashHeader && isMounted && typeof document !== 'undefined' && document.body
      ? createPortal(
          <div
            className="fixed end-2 top-2 z-[9999] md:hidden"
            style={{
              paddingTop: 'max(env(safe-area-inset-top), 0.25rem)',
              // Both insets: the end side is the left one in RTL.
              paddingInlineEnd:
                'max(env(safe-area-inset-left), env(safe-area-inset-right), 0.25rem)',
            }}
          >
            <LanguageSwitcher />
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      {languageSwitcherPortal}
      <PageLayout hasBackground={false} maxWidth="full">
        {/* HEADER SECTION - Only render when NOT in splash/onboarding mode
          In splash mode (showSplashHeader=true), no header is rendered to avoid
          the frosted/blurred overlay covering the map illustration (Plan 022).
          The language switcher floats via the portal above in that mode. */}
        {!showSplashHeader && (
          <div className="md:hidden">
            <PageHeader
              rightIcon={
                <div className="flex items-center gap-2">
                  <LanguageSwitcher />
                  <Image
                    alt="UFlow Logo"
                    className="h-12 w-12 rounded-full"
                    height={48}
                    src="/icons/icon-round-512.png"
                    width={48}
                  />
                </div>
              }
              title={t('about.title')}
              variant="back-title-icon"
              onBack={goBack}
            />
            <HeaderSpacer />
          </div>
        )}

        {/* CONTENT SECTION - Flexible middle area with proper centering */}
        <PageContentWrapper
          centerVertically={true}
          contentClassName="flex flex-col items-center gap-8 pb-8"
          includeMobileNavSpacing={false}
          maxWidth="2xl"
          padding="lg-safe"
        >
          {/* Card Container */}
          <div
            ref={containerRef}
            className="flex w-full justify-center transition-all duration-300 ease-in-out"
            onTouchEnd={handleTouchEnd}
            onTouchMove={handleTouchMove}
            onTouchStart={handleTouchStart}
          >
            <div
              className={`transform transition-all duration-300 ease-in-out ${
                isTransitioning ? 'scale-95 opacity-80' : 'scale-100 opacity-100'
              }`}
            >
              <AboutCard cardIndex={currentCardIndex} quote={translatedQuotes[currentCardIndex]} />
            </div>
          </div>

          {/* CTA Button - 32px below content (gap-8 = 32px) */}
          <Button
            fullWidth
            trailingIcon="material-symbols:chevron-right"
            variant="primary"
            onClick={() => {
              if (currentCardIndex < translatedQuotes.length - 1) {
                changeCard(currentCardIndex + 1);
              } else {
                if (onComplete) {
                  onComplete();
                } else {
                  router.push('/');
                }
              }
            }}
          >
            {currentCardIndex < translatedQuotes.length - 1
              ? t('about.continue')
              : t('about.discover')}
          </Button>
        </PageContentWrapper>
      </PageLayout>
    </>
  );
}
