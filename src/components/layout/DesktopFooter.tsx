'use client';

import Link from 'next/link';
import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';
import { useLanguage } from '@/providers/LanguageProvider';

export function DesktopFooter() {
  const { t } = useLanguage();

  return (
    <footer className="relative z-10 mt-auto hidden border-t border-border bg-background md:block">
      {/* py-3 + the 44 px switcher keeps the footer at its old ~68 px height (#1147). */}
      <div className="mx-auto w-full max-w-7xl px-4 py-3">
        <div className="flex flex-col flex-wrap items-center justify-between gap-x-6 gap-y-3 sm:flex-row">
          {/* Copyright */}
          <div className="text-sm text-text-secondary">
            © {new Date().getFullYear()} Ummah Flow. All rights reserved.
          </div>

          {/* Legal Links */}
          {/* Below lg the links take the first row, so copyright, email and switcher share the
              second: two rows at 768 px in every language instead of three. */}
          <div className="order-first flex basis-full flex-wrap items-center justify-start gap-x-6 gap-y-2 whitespace-nowrap text-sm lg:order-none lg:basis-auto lg:justify-center">
            <Link
              className="text-text-secondary transition-colors hover:text-primary-dark"
              href="/privacy-policy"
            >
              {t('legal.privacyPolicy') || 'Privacy Policy'}
            </Link>
            <Link
              className="text-text-secondary transition-colors hover:text-primary-dark"
              href="/terms"
            >
              {t('legal.termsOfService') || 'Terms of Service'}
            </Link>
            <Link
              className="text-text-secondary transition-colors hover:text-primary-dark"
              href="/impressum"
            >
              {t('legal.impressum') || 'Impressum'}
            </Link>
            <Link
              className="text-text-secondary transition-colors hover:text-primary-dark"
              href="/about"
            >
              {t('navigation.about') || 'About'}
            </Link>
          </div>

          {/* Contact + language: the desktop switcher lives here, bottom end (#1147). */}
          <div className="flex items-center gap-4 text-sm text-text-secondary sm:ms-auto">
            <a className="text-primary-dark" href="mailto:support@ummahflow.com">
              support@ummahflow.com
            </a>
            <LanguageSwitcher placement="footer" />
          </div>
        </div>
      </div>
    </footer>
  );
}
