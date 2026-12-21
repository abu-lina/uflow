'use client';

import { X } from 'lucide-react';

import { Logo } from '@/components/ui/Logo';
import { Modal } from '@/components/ui/Modal';
import { useLanguage } from '@/providers/LanguageProvider';

/** Keyboard focus ring for buttons and links inside the auth windows. */
export const AUTH_FOCUS_RING =
  'rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2';
/** Ring on the field box while its input has focus (FormInput hides the input's own outline). */
export const AUTH_FIELD_RING = 'focus-within:ring-2 focus-within:ring-primary';

interface AuthDialogProps {
  /** Accessible name of the dialog. */
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}

/**
 * Shell of the login and sign-up windows; every size rule for them lives here.
 * Below md: fills the visible screen (dvh, so it follows the on-screen keyboard) and the form scrolls inside.
 * From md: a 571px one-column card. From lg: the two-column card with the logo, 1142px wide where the
 * screen allows (992px at 1024). From md the card is 694px tall, capped at the screen height minus 2rem.
 */
export function AuthDialog({ title, onClose, children }: AuthDialogProps) {
  const { t } = useLanguage();

  return (
    // A stray click next to the card must not throw away what was typed.
    <Modal
      isOpen
      closeOnBackdropClick={false}
      // h-screen first: browsers without dvh keep a full-height, scroll-contained box.
      contentClassName="relative z-10 h-screen h-dvh w-full md:h-auto"
      title={title}
      onClose={onClose}
    >
      <div
        className="relative mx-auto flex h-full w-full overflow-hidden bg-white md:h-[694px] md:max-h-[calc(100dvh-2rem)] md:w-[571px] md:rounded-3xl md:shadow-2xl lg:w-[min(1142px,calc(100vw-2rem))]"
        data-testid="auth-dialog-card"
      >
        <div className="relative hidden h-full w-1/2 shrink-0 flex-col items-center justify-center bg-gradient-to-b from-[#F5F5F5] to-[#FBFBFB] p-[52px_49px] lg:flex">
          <div className="relative flex size-[384px] items-center justify-center">
            <Logo
              className="absolute start-[7.39px] top-[7.39px] size-[369.23px]"
              height={369.23}
              width={369.23}
            />
          </div>
        </div>
        <div
          data-auth-scroll
          className="flex h-full w-full flex-col overflow-y-auto bg-white px-6 pb-8 pt-16 sm:px-10 md:p-12 lg:w-1/2 lg:rounded-se-[48px] lg:p-16"
        >
          {/* my-auto centres the form without clipping its top when it is taller than the card. */}
          <div className="my-auto w-full">{children}</div>
        </div>
        <button
          aria-label={t('common.close')}
          className="absolute end-4 top-4 z-20 flex size-11 items-center justify-center rounded-full text-content-heading hover:bg-neutral-light focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary md:end-8 md:top-8"
          type="button"
          onClick={onClose}
        >
          <X aria-hidden="true" className="size-8" strokeWidth={1.5} />
        </button>
      </div>
    </Modal>
  );
}
