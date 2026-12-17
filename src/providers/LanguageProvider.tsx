'use client';

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  useRef,
  ReactNode,
} from 'react';
import { toast } from 'sonner';
import { getTranslations, loadTranslations, LANGUAGES, type Language } from '@/translations';

// Supported languages mapping
const LANGUAGE_MAPPING: Record<string, Language> = {
  en: 'en',
  de: 'de',
  ar: 'ar',
  tr: 'tr',
  ur: 'ur',
  ps: 'ps',
  'en-us': 'en',
  'en-gb': 'en',
  'en-ca': 'en',
  'en-au': 'en',
  'de-de': 'de',
  'de-at': 'de',
  'de-ch': 'de',
  'ar-sa': 'ar',
  'ar-ae': 'ar',
  'ar-eg': 'ar',
  'ar-ma': 'ar',
  'tr-tr': 'tr',
  'ur-pk': 'ur',
  'ur-in': 'ur',
  'ps-af': 'ps',
  'ps-pk': 'ps',
  // Add more mappings as needed
};

// Valid language codes
const VALID_LANGUAGES: readonly Language[] = LANGUAGES;

// Locales whose document direction is RTL.
const RTL_LANGUAGES: readonly Language[] = ['ar', 'ur', 'ps'];

// U+2066 FIRST STRONG ISOLATE … U+2069 POP DIRECTIONAL ISOLATE.
const FSI = '\u2066';
const PDI = '\u2069';

// Check if a language code is valid
function isValidLanguage(lang: string | null): lang is Language {
  return lang !== null && VALID_LANGUAGES.includes(lang as Language);
}

// Normalize language code (e.g., 'en-US' -> 'en', 'de-DE' -> 'de')
function normalizeLanguageCode(lang: string): string {
  return lang.toLowerCase().split('-')[0].trim();
}

// Language detection with improved reliability
function detectLanguage(): Language {
  if (typeof window === 'undefined') {
    return 'de'; // Default for SSR
  }

  try {
    // Priority 1: Check saved user preference (highest priority)
    // This represents an explicit user choice, so it always takes precedence
    const savedLanguage = localStorage.getItem('preferred-language');
    if (isValidLanguage(savedLanguage)) {
      return savedLanguage;
    }

    // Priority 2: Auto-detect from browser languages (only if no saved preference)
    // Check navigator.languages array (user's language preference list)
    const browserLanguages = navigator.languages || [];

    // Also include navigator.language as fallback if languages array is empty
    const allLanguages =
      browserLanguages.length > 0
        ? browserLanguages
        : navigator.language
          ? [navigator.language]
          : [];

    // Check each language in order of preference
    for (const lang of allLanguages) {
      const normalized = normalizeLanguageCode(lang);

      // Check direct match first (e.g., 'en' -> 'en')
      if (normalized in LANGUAGE_MAPPING) {
        const detected = LANGUAGE_MAPPING[normalized];
        if (isValidLanguage(detected)) {
          return detected;
        }
      }

      // Check full locale match (e.g., 'en-US' -> 'en')
      const fullLang = lang.toLowerCase();
      if (fullLang in LANGUAGE_MAPPING) {
        const detected = LANGUAGE_MAPPING[fullLang];
        if (isValidLanguage(detected)) {
          return detected;
        }
      }
    }

    // Priority 3: Fallback to default (German)
    return 'de';
  } catch (error) {
    console.warn('Error detecting language:', error);
    return 'de'; // Safe fallback
  }
}

interface LanguageContextType {
  /** The language whose catalogue is showing. */
  language: Language;
  setLanguage: (lang: Language) => void;
  /** True while a picked lazy catalogue (ar, tr, ur, ps) is loading. */
  isLoading: boolean;
  /** The last language picked in the UI whose catalogue failed to load (never set by
   *  page-load failures); cleared on the next language change. */
  failedLanguage: Language | null;
  t: (key: string, variables?: Record<string, string | number>) => string;
}

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

interface LanguageProviderProps {
  children: ReactNode;
}

export function LanguageProvider({ children }: LanguageProviderProps) {
  const [language, setLanguageState] = useState<Language>('de'); // Always start with German to prevent hydration issues
  const [isLoading, setIsLoading] = useState(false);
  const [failedLanguage, setFailedLanguage] = useState<Language | null>(null);
  // Last request wins: a late load for an earlier pick never overrides a newer one.
  const requestRef = useRef(0);
  const tRef = useRef<LanguageContextType['t']>((key) => key);

  // Shows `lang` only once its catalogue is loaded; until then the current language stays.
  // `source`: 'pick' = from the UI (loading flag, persist, toast on failure); 'detected' =
  // from the browser (persist once loaded); 'saved' = already stored (a failure keeps it
  // saved so the next visit tries again).
  const applyLanguage = useCallback((lang: Language, source: 'pick' | 'detected' | 'saved') => {
    const request = ++requestRef.current;
    const manual = source === 'pick';
    setFailedLanguage(null);
    const show = () => {
      setLanguageState(lang);
      // A pick that worked makes an earlier failure toast stale.
      if (manual) toast.dismiss('language-load-failed');
      if (source === 'saved') return;
      // localStorage only (no cookies), so no cookie consent is needed under GDPR.
      try {
        localStorage.setItem('preferred-language', lang);
      } catch (error) {
        // Private mode or a full quota: the language still applies for this visit.
        console.warn('Could not save the language preference:', error);
      }
    };

    if (getTranslations(lang) !== undefined) {
      setIsLoading(false);
      show();
      return;
    }

    setIsLoading(manual);
    // Two-argument then: an error inside show() is not a load failure.
    loadTranslations(lang).then(
      () => {
        if (request !== requestRef.current) return;
        setIsLoading(false);
        show();
      },
      (error) => {
        console.warn(`Failed to load "${lang}" translations:`, error);
        if (request !== requestRef.current) return;
        setIsLoading(false);
        if (!manual) return;
        setFailedLanguage(lang);
        // Stable id: repeated failures replace the toast instead of stacking.
        toast.error(tRef.current('language.loadFailed'), { id: 'language-load-failed' });
      },
    );
  }, []);

  // Results that arrive after unmount are dropped like any stale request.
  useEffect(
    () => () => {
      requestRef.current += 1;
    },
    [],
  );

  const setLanguage = useCallback(
    (lang: Language) => {
      if (!isValidLanguage(lang)) {
        console.warn(`Invalid language code: ${lang}. Falling back to 'de'.`);
        lang = 'de';
      }
      applyLanguage(lang, 'pick');
    },
    [applyLanguage],
  );

  // Detect language before paint so children never see the stale SSR default.
  useLayoutEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const savedLanguage = localStorage.getItem('preferred-language');

    if (isValidLanguage(savedLanguage)) {
      applyLanguage(savedLanguage, 'saved');
      return;
    }

    applyLanguage(detectLanguage(), 'detected');
  }, [applyLanguage]);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }

    document.documentElement.dir = RTL_LANGUAGES.includes(language) ? 'rtl' : 'ltr';
    document.documentElement.lang = language;
  }, [language]);

  // Translation function - memoized to prevent recreation on every render
  const t = useCallback(
    (key: string, variables?: Record<string, string | number>): string => {
      const keys = key.split('.');
      let value: unknown = getTranslations(language) ?? getTranslations('de');

      for (const k of keys) {
        if (value && typeof value === 'object' && k in value) {
          value = (value as Record<string, unknown>)[k];
        } else {
          if (process.env.NODE_ENV === 'development') {
            console.warn(`Translation key "${key}" not found for language "${language}"`);
          }
          return key;
        }
      }

      let result = typeof value === 'string' ? value : key;

      // Replace variables in the format {{variableName}}
      if (variables) {
        // #548: in RTL locales, interpolated values (Latin-script provider
        // names, numbers, URLs) are wrapped in Unicode bidi isolation.
        // Without it, a weak-direction value inside an RTL sentence lets
        // surrounding punctuation reorder — the trailing '.' rendered at
        // the start of the line on the halal check page. FSI/PDI are
        // invisible format characters; LTR output is unaffected.
        const isolate = RTL_LANGUAGES.includes(language);
        for (const [varName, varValue] of Object.entries(variables)) {
          const text = isolate ? `${FSI}${String(varValue)}${PDI}` : String(varValue);
          // Function replacer, not a replacement string: a literal '$' in
          // the value must not act as a replacement pattern. This CHANGES
          // output for values containing $-tokens — a string replacer would
          // expand '$&' to the matched '{{name}}', collapse '$$' to '$' and
          // substitute '$1' capture references; the function replacer
          // renders all of them literally. That is a deliberate fix
          // (prices, '$'-prefixed IDs), covered in LanguageProvider-rtl.
          result = result.replace(new RegExp(`\\{\\{${varName}\\}\\}`, 'g'), () => text);
        }
      }

      return result;
    },
    [language],
  );
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  // Memoize context value to prevent unnecessary re-renders
  const contextValue = useMemo(
    () => ({
      language,
      setLanguage,
      isLoading,
      failedLanguage,
      t,
    }),
    [language, setLanguage, isLoading, failedLanguage, t],
  );

  return <LanguageContext.Provider value={contextValue}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (context === undefined) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return context;
}
