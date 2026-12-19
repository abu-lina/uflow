'use client';

import Link from 'next/link';
import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';
import { useLanguage } from '@/providers/LanguageProvider';

export function DesktopFooter() {
  const { t } = useLanguage();

  return (
    <footer className="relative z-10 mt-auto hidden border-t border-border bg-background md:block">
      <div className="mx-auto w-full max-w-7xl px-4 py-6">
        <div className="flex flex-col flex-wrap items-center justify-between gap-x-6 gap-y-3 sm:flex-row">
          {/* Copyright */}
          <div className="text-sm text-content-muted">
            © {new Date().getFullYear()} Ummah Flow. All rights reserved.
          </div>

          {/* Legal Links */}
          <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 whitespace-nowrap text-sm">
            <Link
              className="text-content-muted transition-colors hover:text-primary"
              href="/privacy-policy"
            >
              {t('legal.privacyPolicy') || 'Privacy Policy'}
            </Link>
            <Link className="text-content-muted transition-colors hover:text-primary" href="/terms">
              {t('legal.termsOfService') || 'Terms of Service'}
            </Link>
            <Link
              className="text-content-muted transition-colors hover:text-primary"
              href="/impressum"
            >
              {t('legal.impressum') || 'Impressum'}
            </Link>
            <Link className="text-content-muted transition-colors hover:text-primary" href="/about">
              {t('navigation.about') || 'About'}
            </Link>
          </div>

          {/* Contact + language: the desktop switcher lives here, bottom end (#1147). */}
          <div className="flex items-center gap-4 text-sm text-content-muted sm:ms-auto">
            <a className="transition-colors hover:text-primary" href="mailto:support@ummahflow.com">
              support@ummahflow.com
            </a>
            <LanguageSwitcher placement="footer" />
          </div>
        </div>
      </div>
    </footer>
  );
}
