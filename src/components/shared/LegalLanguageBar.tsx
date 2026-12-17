'use client';

import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';

/** Switcher row for the legal pages: one 44 px row on the end edge of the content column. */
export function LegalLanguageBar() {
  return (
    <div className="flex h-11 justify-end">
      <LanguageSwitcher />
    </div>
  );
}
