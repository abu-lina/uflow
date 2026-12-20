'use client';

import { useEffect, useId, useRef } from 'react';

import { createPortal } from 'react-dom';

import { useAriaHidden } from '@/hooks/useAriaHidden';
import { useDelayedUnmount } from '@/hooks/useDelayedUnmount';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useScrollLock } from '@/hooks/useScrollLock';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  title?: string;
  /** Below md the content fills the screen; from md the content sets its own max height (no 90vh box). */
  fullScreenOnMobile?: boolean;
  closeOnBackdropClick?: boolean;
}

export function Modal({
  isOpen,
  onClose,
  children,
  title,
  fullScreenOnMobile = false,
  closeOnBackdropClick = true,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Track mousedown origin to prevent drag-close (Gap 5)
  const mouseDownTargetRef = useRef<EventTarget | null>(null);

  // Gap 8: delayed unmount for exit animation
  const { shouldRender, isAnimating } = useDelayedUnmount(isOpen);
  // Gap 6: stack-safe scroll lock
  useScrollLock(isOpen);
  // The dialog element only exists once shouldRender is true. A modal that mounts closed and opens later renders its
  // content one render after isOpen flips, so these two must wait for it or they run against a null ref and do nothing.
  const contentMounted = isOpen && shouldRender;
  // Gap 3: hide background from screen readers
  useAriaHidden(dialogRef, contentMounted);
  // Gap 1+2: focus trap + focus restoration
  useFocusTrap(dialogRef, contentMounted);

  // Gap 4: Escape on keyup, scoped via contains(), with stopPropagation
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!dialogRef.current?.contains(e.target as Node)) return;
      e.stopPropagation();
      onClose();
    };

    if (isOpen) {
      document.addEventListener('keyup', handleEscape);
    }

    return () => {
      document.removeEventListener('keyup', handleEscape);
    };
  }, [isOpen, onClose]);

  if (!shouldRender) {
    return null;
  }

  return createPortal(
    <div
      ref={dialogRef}
      aria-labelledby={title ? titleId : undefined}
      aria-modal="true"
      className={`fixed inset-0 z-[999999] flex items-center justify-center transition-opacity duration-300 ${
        isAnimating ? 'opacity-100' : 'opacity-0'
      }`}
      role="dialog"
      tabIndex={-1}
      // Escape closes this modal (on keyup, below). Without this the keydown also reaches page-level Escape handlers, so a
      // modal opened over another dialog would close the one underneath as well.
      // Only while open: during the 300ms exit the dialog is still in the DOM, and a quick second Escape belongs to the page behind.
      onKeyDown={(e) => {
        if (e.key === 'Escape' && isOpen) e.stopPropagation();
      }}
      // Gap 5: track mousedown origin for drag-close prevention
      onMouseDown={(e) => {
        mouseDownTargetRef.current = e.target;
      }}
    >
      {/* Gap 7: visually-hidden title for aria-labelledby */}
      {title && (
        <span className="sr-only" id={titleId}>
          {title}
        </span>
      )}

      {/* Backdrop — Gap 9: no explicit z-index (z-0 relative to wrapper) */}
      <div
        ref={backdropRef}
        aria-hidden="true"
        className="fixed inset-0 z-0 bg-black/40 backdrop-blur-sm"
        onClick={() => {
          // Gap 5: only close if mousedown also originated on the backdrop
          if (
            closeOnBackdropClick &&
            (mouseDownTargetRef.current === backdropRef.current ||
              backdropRef.current?.contains(mouseDownTargetRef.current as Node))
          ) {
            onClose();
          }
          mouseDownTargetRef.current = null;
        }}
      />

      {/* Modal Content — Gap 9: z-10 is higher than backdrop z-0 within same stacking context */}
      <div
        className={`hide-scrollbar relative z-10 mx-auto w-full max-w-[1200px] overflow-y-auto ${
          fullScreenOnMobile ? 'h-full md:h-auto' : 'max-h-[90vh]'
        }`}
        data-testid="modal-content"
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
