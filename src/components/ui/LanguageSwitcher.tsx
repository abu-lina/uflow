'use client';

import { useState, useRef, useEffect, type KeyboardEvent } from 'react';
import { useLanguage } from '@/providers/LanguageProvider';
import { Icon } from '@/components/ui/Icon';

interface LanguageSwitcherProps {
  className?: string;
  /** 'footer': globe + language name, menu opens upward (desktop footer). */
  placement?: 'top' | 'footer';
}

// primary-dark, not primary: about 4.5:1 on the grey page instead of 3.00:1 (#1147).
const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-dark';
const TRIGGER_RING = `${FOCUS_RING} focus-visible:ring-offset-2 focus-visible:ring-offset-background`;

// Each language in its own script, so a reader finds theirs whatever the page language is.
const LANGUAGES = [
  { code: 'en', native: 'English', key: 'language.english', iso: 'EN' },
  { code: 'de', native: 'Deutsch', key: 'language.german', iso: 'DE' },
  { code: 'tr', native: 'Türkçe', key: 'language.turkish', iso: 'TR' },
  { code: 'ar', native: 'العربية', key: 'language.arabic', iso: 'AR' },
  { code: 'ur', native: 'اردو', key: 'language.urdu', iso: 'UR' },
  { code: 'ps', native: 'پښتو', key: 'language.pashtu', iso: 'PS' },
] as const;

export function LanguageSwitcher({ className = '', placement = 'top' }: LanguageSwitcherProps) {
  const { language, setLanguage, isLoading: busy, t } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const footer = placement === 'footer';
  const spinner = (
    <Icon
      aria-hidden="true"
      className="h-4 w-4 animate-spin motion-reduce:animate-none"
      icon="lucide:loader-2"
    />
  );
  const currentIndex = LANGUAGES.findIndex((lang) => lang.code === language);
  const currentLanguage = LANGUAGES[currentIndex];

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
    const count = LANGUAGES.length;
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
      // preventDefault stops the native click, so the pick runs once. A held Enter that
      // opened the menu repeats onto the focused item; repeats never pick.
      event.preventDefault();
      if (index >= 0 && !event.repeat) pick(LANGUAGES[index].code);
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
        aria-label={`${t('language.label', { language: currentLanguage?.native ?? language })} (${currentLanguage?.iso})`}
        // Footer: styled like the footer links (no fill, no chevron); the globe marks it.
        className={`flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-lg px-3 transition-colors motion-reduce:transition-none ${TRIGGER_RING} ${
          footer
            ? // -me-3 lines the text up with the footer edge; the padding still counts for 44 px.
              '-me-3 text-sm text-text-secondary hover:text-primary-dark'
            : 'bg-neutral-100 hover:bg-neutral-200'
        }`}
        type="button"
        onClick={() => setIsOpen(!isOpen)}
      >
        {footer ? (
          <>
            {/* The spinner takes the globe's place, so busy does not shift the footer. */}
            {busy ? spinner : <Icon aria-hidden="true" className="h-4 w-4" icon="lucide:globe" />}
            <span lang={currentLanguage?.code}>{currentLanguage?.native}</span>
          </>
        ) : (
          <>
            <span className="text-xs font-medium uppercase">{currentLanguage?.iso}</span>
            {busy ? (
              spinner
            ) : (
              <Icon
                aria-hidden="true"
                className={`h-4 w-4 transition-transform motion-reduce:transition-none ${isOpen ? 'rotate-180' : ''}`}
                icon="lucide:chevron-down"
              />
            )}
          </>
        )}
      </button>

      {isOpen && (
        <div
          aria-label={t('language.current')}
          className={`absolute end-0 z-20 w-48 rounded-lg border border-border bg-background py-1 shadow-lg ${footer ? 'bottom-full mb-1' : 'top-full mt-1'}`}
          role="menu"
          onKeyDown={handleMenuKeyDown}
          onKeyUp={(event) => {
            const index = itemRefs.current.indexOf(document.activeElement as HTMLButtonElement);
            if (event.key === ' ' && index >= 0) pick(LANGUAGES[index].code);
          }}
          // A press on the menu padding must not blur the item, or the keys stop working.
          onMouseDown={(event) => event.preventDefault()}
        >
          {LANGUAGES.map((lang, i) => (
            <button
              key={lang.code}
              ref={(el) => {
                itemRefs.current[i] = el;
              }}
              aria-checked={language === lang.code}
              className={`flex w-full items-center gap-3 px-4 py-3 text-start transition-colors hover:bg-neutral-50 focus:bg-neutral-50 motion-reduce:transition-none ${FOCUS_RING} focus-visible:ring-inset ${
                language === lang.code
                  ? 'bg-primary/10 font-medium text-primary-dark'
                  : 'text-content'
              }`}
              role="menuitemradio"
              tabIndex={-1}
              type="button"
              onClick={() => pick(lang.code)}
            >
              {/* bdi isolates the script's own direction while the row keeps one start edge. */}
              <span className="flex-1 text-start text-sm font-medium">
                <bdi lang={lang.code}>{lang.native}</bdi>
              </span>
              {/* The name in the page language too, for screen readers, when it differs. */}
              {t(lang.key) !== lang.native && <span className="sr-only">, {t(lang.key)}</span>}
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
