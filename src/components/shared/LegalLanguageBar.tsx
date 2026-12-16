'use client';

import { LanguageSwitcher } from '@/components/ui/LanguageSwitcher';

/**
 * Language switcher row shared by the legal pages (impressum, privacy policy, terms).
 * justify-end follows the text direction, so the switcher sits on the end edge of the
 * column (right in LTR, left in RTL). The switcher menu is hard-coded to `right-0`, so
 * RTL flips it to `left-0` here to keep it inside the viewport.
 */
export function LegalLanguageBar() {
  return (
    <div className="mb-4 flex min-h-11 justify-end">
      <LanguageSwitcher className="[&>button]:min-h-11 [&>button]:min-w-11 rtl:[&_[role=menu]]:left-0 rtl:[&_[role=menu]]:right-auto" />
    </div>
  );
}
