'use client';

import { useState, useRef, useEffect, type KeyboardEvent } from 'react';
import { useLanguage } from '@/providers/LanguageProvider';
import { Icon } from '@/components/ui/Icon';

interface LanguageSwitcherProps {
  className?: string;
}

const FOCUS_RING =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background';

export function LanguageSwitcher({ className = '' }: LanguageSwitcherProps) {
  const { language, setLanguage, isLoading: busy, t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const languages = [
    { code: 'en' as const, name: t('language.english'), iso: 'EN' },
    { code: 'de' as const, name: t('language.german'), iso: 'DE' },
    { code: 'ar' as const, name: t('language.arabic'), iso: 'AR' },
    { code: 'tr' as const, name: t('language.turkish'), iso: 'TR' },
    { code: 'ur' as const, name: t('language.urdu'), iso: 'UR' },
    { code: 'ps' as const, name: t('language.pashtu'), iso: 'PS' },
  ].sort((a, b) => a.name.localeCompare(b.name));

  const currentIndex = languages.findIndex((lang) => lang.code === language);
  const currentLanguage = languages[currentIndex];

  // Close on outside click
  useEffect(() => {
    if (!isOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setIsOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen]);

  // Opening moves focus to the current language.
  useEffect(() => {
    if (isOpen) itemRefs.current[currentIndex]?.focus();
    // Only on open: a language change while open must not steal focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const close = () => {
    setIsOpen(false);
    buttonRef.current?.focus();
  };

  // Always sent, even for the language already showing: the saved language may be a lazy
  // one that is loading or failed on page load, and this pick must win and be saved. The
  // provider is last-request-wins, so a pick while another load is pending replaces it.
  const pick = (langCode: typeof language) => {
    setLanguage(langCode);
    close();
  };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const count = languages.length;
    const index = itemRefs.current.indexOf(document.activeElement as HTMLButtonElement);
    const target = {
      ArrowDown: (index + 1) % count,
      ArrowUp: (index - 1 + count) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (target !== undefined) {
      event.preventDefault();
      itemRefs.current[target]?.focus();
    } else if (event.key === 'Enter') {
      // preventDefault stops the native click, so the pick runs once.
      event.preventDefault();
      if (index >= 0) pick(languages[index].code);
    } else if (event.key === ' ') {
      // Space picks on keyup (below): Firefox would turn the keyup into a click on the
      // trigger once focus has moved back to it, reopening the menu.
      event.preventDefault();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      close();
    }
  };

  return (
    <div
      ref={rootRef}
      className={`relative ${className}`}
      dir={['ar', 'ur', 'ps'].includes(language) ? 'rtl' : 'ltr'}
    >
      <button
        ref={buttonRef}
        aria-busy={busy}
        aria-expanded={isOpen}
        aria-haspopup="true"
        // Ends with the visible code so voice control can say it (WCAG 2.5.3).
        aria-label={`${t('language.label', { language: currentLanguage?.name ?? language })} (${currentLanguage?.iso})`}
        className={`flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg bg-neutral-100 px-3 transition-colors hover:bg-neutral-200 motion-reduce:transition-none ${FOCUS_RING}`}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
      >
        <span className="text-xs font-medium uppercase">{currentLanguage?.iso}</span>
        {busy ? (
          <Icon
            aria-hidden="true"
            className="h-4 w-4 animate-spin motion-reduce:animate-none"
            icon="lucide:loader-2"
          />
        ) : (
          <Icon
            aria-hidden="true"
            className={`h-4 w-4 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`}
            icon="lucide:chevron-down"
          />
        )}
      </button>

      {isOpen && (
        <div
          aria-label={t('language.current')}
          className="absolute end-0 top-full z-20 mt-1 w-48 rounded-lg border border-border bg-background py-1 shadow-lg"
          role="menu"
          onKeyDown={handleMenuKeyDown}
          onKeyUp={(event) => {
            const index = itemRefs.current.indexOf(document.activeElement as HTMLButtonElement);
            if (event.key === ' ' && index >= 0) pick(languages[index].code);
          }}
          // A press on the menu padding must not blur the item, or the keys stop working.
          onMouseDown={(event) => event.preventDefault()}
        >
          {languages.map((lang, i) => (
            <button
              key={lang.code}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              aria-label={lang.name}
              className={`flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-neutral-50 focus:bg-neutral-50 motion-reduce:transition-none ${FOCUS_RING} focus-visible:ring-inset focus-visible:ring-offset-0 ${
                language === lang.code ? 'bg-primary/10 font-medium text-primary' : 'text-content'
              }`}
              role="menuitem"
              tabIndex={-1}
              type="button"
              onClick={() => pick(lang.code)}
            >
              <span className="text-xs font-medium uppercase">{lang.iso}</span>
              <span className="flex-1 text-sm font-medium">{lang.name}</span>
              {language === lang.code && (
                <Icon aria-hidden="true" className="h-4 w-4 text-primary" icon="lucide:check" />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
