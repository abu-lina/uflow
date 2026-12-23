'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { motion } from 'motion/react';

import { Bismillah } from '@/components/ui/Bismillah';
import { Button } from '@/components/ui/Button';
import { Logo } from '@/components/ui/Logo';
import { useLanguage } from '@/providers/LanguageProvider';
import { useSplash } from '@/providers/splash-provider';
import { useReduceMotion } from '@/hooks/useReduceMotion';
import { trackEvent } from '@/lib/analytics/plausible';

interface SplashContentProps {
  onContinue?: () => void;
}

let splashAnimationUsed = false;

export function SplashContent({ onContinue }: SplashContentProps) {
  const { t, language } = useLanguage();
  const { isFirstVisit } = useSplash();
  const reduceMotion = useReduceMotion();
  const hasSessionFlag =
    typeof window !== 'undefined' && sessionStorage.getItem('splash-animated') === 'true';
  const shouldAnimate = !reduceMotion && !hasSessionFlag && !splashAnimationUsed;
  if (!splashAnimationUsed && !hasSessionFlag) {
    splashAnimationUsed = true;
  }
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!sessionStorage.getItem('splash-animated')) {
      sessionStorage.setItem('splash-animated', 'true');
    }
  }, []);

  return (
    <motion.div
      className="flex w-full flex-col items-center gap-16"
      {...(shouldAnimate && {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        transition: { duration: 0.8, ease: 'easeOut' },
      })}
    >
      {/* Body Content */}
      <div className="flex w-full flex-col items-center gap-8">
        {/* Bismillah + Translation */}
        <motion.div
          className="flex w-full flex-col items-center gap-1 px-12"
          {...(shouldAnimate && {
            initial: { opacity: 0, y: 20 },
            animate: { opacity: 1, y: 0 },
            transition: { duration: 0.6, delay: 0.2, ease: 'easeOut' },
          })}
        >
          {/* Arabic Calligraphy */}
          <Bismillah className="h-auto w-full max-w-[345px]" shouldAnimate={false} />

          {/* Translation - Hidden for Arabic since the Arabic text is already shown above */}
          {language !== 'ar' && (
            <p className="w-full bg-gold-gradient bg-clip-text text-center font-baskerville text-xs leading-[13px] text-transparent">
              {t('landing.bismillah.translation')}
            </p>
          )}
        </motion.div>

        {/* Logo + Text + CTA */}
        <div className="flex w-full max-w-[345px] flex-col items-center gap-8">
          {/* Logo */}
          <motion.div
            className="flex items-center justify-center"
            {...(shouldAnimate && {
              initial: { opacity: 0, scale: 0.9 },
              animate: { opacity: 1, scale: 1 },
              transition: { duration: 0.6, delay: 0.4, ease: 'easeOut' },
            })}
          >
            <Logo className="h-24 w-24" height={96} width={96} />
          </motion.div>

          {/* Title + Subtitle */}
          <motion.div
            className="flex w-full flex-col items-center gap-2"
            {...(shouldAnimate && {
              initial: { opacity: 0, y: 20 },
              animate: { opacity: 1, y: 0 },
              transition: { duration: 0.6, delay: 0.6, ease: 'easeOut' },
            })}
          >
            {/* Title */}
            <h1 className="text-center font-inter-tight text-3xl font-medium leading-[40px] text-content-heading">
              {(() => {
                const title = t('splash.title');
                // Parse title: highlight Muslim-related words and add line break after first Muslim word
                const words = title.split(/(\s+)/);
                const result: React.ReactNode[] = [];
                let key = 0;
                let foundFirstMuslim = false;

                words.forEach((word, index) => {
                  const trimmed = word.trim();
                  if (!trimmed && word) {
                    result.push(word);
                    return;
                  }

                  if (!trimmed) return;

                  const lowerWord = trimmed.toLowerCase();
                  const isMuslimWord =
                    lowerWord.includes('muslim') ||
                    lowerWord.includes('مسلم') ||
                    lowerWord.includes('müslüman');

                  if (isMuslimWord) {
                    result.push(
                      <span key={key++} className="text-primary">
                        {trimmed}
                      </span>,
                    );
                    if (!foundFirstMuslim) {
                      foundFirstMuslim = true;
                      const nextNonWhitespace = words.slice(index + 1).find((w) => w.trim());
                      if (nextNonWhitespace) {
                        result.push(<br key={key++} />);
                      }
                    }
                  } else {
                    result.push(<span key={key++}>{word}</span>);
                  }
                });

                return result;
              })()}
            </h1>

            {/* Subtitle */}
            <p className="text-center font-inter text-base font-normal leading-[19px] text-content">
              {t('splash.subtitle')}
            </p>
          </motion.div>

          {/* CTA Button + secondary sign-up link */}
          <motion.div
            className="flex w-full flex-col items-center gap-3"
            {...(shouldAnimate && {
              initial: { opacity: 0, y: 20 },
              animate: { opacity: 1, y: 0 },
              transition: { duration: 0.6, delay: 0.8, ease: 'easeOut' },
            })}
          >
            <div className={isFirstVisit ? 'flex w-full' : 'flex justify-center'}>
              <Button
                className="h-12 w-full rounded-md"
                icon="lucide:store"
                variant="primary"
                onClick={() => {
                  trackEvent('landing_cta_tap', { location: 'splash' });
                  onContinue?.();
                }}
              >
                {t('splash.discoverProviders')}
              </Button>
            </div>
            <Link
              className="inline-flex min-h-11 items-center px-4 font-inter text-base text-content underline underline-offset-4 focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              data-keep-splash=""
              href="/signup"
              onClick={() => trackEvent('landing_signup_tap', { location: 'splash' })}
            >
              {t('splash.signup')}
            </Link>
          </motion.div>
        </div>
      </div>
    </motion.div>
  );
}
