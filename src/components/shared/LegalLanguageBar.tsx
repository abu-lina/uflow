'use client';

import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';

/** Switcher row for the legal pages: one 44 px row on the end edge of the content column. */
export function LegalLanguageBar() {
  return (
    <div className="flex h-11 justify-end">
      {/* The shared menu is hard-coded to right-0, so RTL flips it here until #1147 fixes it there. */}
      <LanguageSwitcher className="[&>button]:min-h-11 rtl:[&_[role=menu]]:left-0 rtl:[&_[role=menu]]:right-auto" />
    </div>
  );
}
