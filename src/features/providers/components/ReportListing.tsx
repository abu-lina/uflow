'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Flag, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import {
  REPORT_DAILY_MAX,
  REPORT_NOTE_MAX,
  REPORT_REASON_GROUPS,
  noteLength,
  type ReportListingType,
  type ReportReason,
} from '@/constants/listingReports';
import { useAuth } from '@/providers/auth-provider';
import { useLanguage } from '@/providers/LanguageProvider';

type FieldError = 'reason' | 'noteRequired' | 'noteTooLong';
type SendError = 'generic' | 'limit' | 'session' | 'gone' | 'ineligible';

const GROUP_LABEL = {
  halal: 'reportListing.groupHalal',
  rules: 'reportListing.groupRules',
  other: 'reportListing.groupOther',
} as const;
const FIELD_ERROR_KEY: Record<FieldError, string> = {
  reason: 'reportListing.errReason',
  noteRequired: 'reportListing.errNoteRequired',
  noteTooLong: 'reportListing.errNoteTooLong',
};
const SEND_ERROR_KEY: Record<SendError, string> = {
  generic: 'reportListing.errGeneric',
  limit: 'reportListing.limit',
  session: 'reportListing.errSession',
  gone: 'reportListing.errGone',
  ineligible: 'reportListing.errIneligible',
};
const SEND_ERROR_BY_CODE: Record<string, SendError> = {
  UNAUTHENTICATED: 'session',
  NOT_FOUND: 'gone',
  INELIGIBLE_ACCOUNT: 'ineligible',
};

const quietAction =
  'inline-flex min-h-11 self-start items-center gap-2 text-sm font-medium text-text-secondary underline-offset-4 hover:text-content hover:underline focus:text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 rounded-md';

interface ReportListingProps {
  listingType: ReportListingType;
  listingId: string;
  listingName: string;
}

/** "Report this listing" (signed in) or "Sign in to report" (signed out), with its form. */
export function ReportListing({ listingType, listingId, listingName }: ReportListingProps) {
  const { t } = useLanguage();
  const { user, isLoading } = useAuth();
  const pathname = usePathname();
  // No prefetch on the login links: each listing page has two copies (phone page + desktop modal), and every
  // prefetch counts against the per-IP page rate limit (#1283).
  const loginHref = `/login?returnUrl=${encodeURIComponent(pathname || '/')}`;
  const [open, setOpen] = useState(false);

  // Nothing until the session is known, so a signed-in user never sees "Sign in to report" flash.
  if (isLoading) return null;

  if (!user) {
    return (
      <Link className={quietAction} href={loginHref} prefetch={false}>
        <Flag aria-hidden="true" className="size-4" />
        {t('reportListing.signInToReport')}
      </Link>
    );
  }

  return (
    <>
      <button className={quietAction} type="button" onClick={() => setOpen(true)}>
        <Flag aria-hidden="true" className="size-4" />
        {t('reportListing.trigger')}
      </button>
      {/* Remount per opening: a closed form starts empty; a failed send keeps input while it stays open. */}
      {open && (
        <ReportListingForm
          listingId={listingId}
          listingName={listingName}
          listingType={listingType}
          loginHref={loginHref}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ReportListingForm({
  listingType,
  listingId,
  listingName,
  loginHref,
  onClose,
}: ReportListingProps & { loginHref: string; onClose: () => void }) {
  const { t } = useLanguage();
  const uid = useId();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState<FieldError | null>(null);
  const [sendError, setSendError] = useState<SendError | null>(null);
  const inFlight = useRef(false);
  const firstRadioRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const signInRef = useRef<HTMLAnchorElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  // States where sending again cannot work: no Send, one way out (signed out mid-session also offers Sign in).
  const deadEnd =
    sendError === 'limit' ||
    sendError === 'gone' ||
    sendError === 'ineligible' ||
    sendError === 'session';
  // Keep focus inside the dialog on every change: the element that had it may be gone (Send in a dead end,
  // Try again once a retry starts), so move it to the one action the new state offers.
  useEffect(() => {
    const target =
      sendError === 'session'
        ? signInRef
        : deadEnd
          ? closeRef
          : sendError === 'generic'
            ? retryRef
            : null;
    target?.current?.focus();
  }, [sendError, deadEnd]);

  const noteId = `${uid}-note`;
  const counterId = `${uid}-counter`;
  const noteErrorId = `${uid}-note-error`;
  const reasonErrorId = `${uid}-reason-error`;
  const length = noteLength(note);
  const tooLong = length > REPORT_NOTE_MAX;
  const noteRequired = reason === 'other';

  async function send() {
    if (inFlight.current) return;
    const error: FieldError | null = !reason
      ? 'reason'
      : tooLong
        ? 'noteTooLong'
        : noteRequired && !/\S/.test(note)
          ? 'noteRequired'
          : null;
    setFieldError(error);
    setSendError(null);
    if (error) {
      (error === 'reason' ? firstRadioRef : noteRef).current?.focus();
      // The message sits below the focused field; bring it into the scroll box too.
      requestAnimationFrame(() =>
        document
          .getElementById(error === 'reason' ? reasonErrorId : noteErrorId)
          ?.scrollIntoView({ block: 'nearest' }),
      );
      return;
    }

    inFlight.current = true;
    // Try again disappears with its message; Send (busy, still focusable) keeps focus in the dialog.
    sendRef.current?.focus();
    setBusy(true);
    let outcome: SendError | 'ok' = 'generic';
    try {
      const res = await fetch('/api/listings/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ listingType, listingId, reason, note }),
      });
      const body = (await res.json().catch(() => ({}))) as { status?: string; code?: string };
      if (res.ok) {
        // Only the two documented answers count; any other 2xx body stays 'generic' (error with retry).
        if (body.status === 'ok') outcome = 'ok';
        else if (body.status === 'limit') outcome = 'limit';
      } else outcome = SEND_ERROR_BY_CODE[body.code ?? ''] ?? 'generic';
    } catch {
      // Network failure: stays 'generic', which offers a retry.
    }
    inFlight.current = false;
    setBusy(false);
    if (outcome === 'ok') {
      toast.success(t('reportListing.thanks'));
      onClose();
    } else {
      setSendError(outcome);
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void send();
  };

  const noteHasError = fieldError === 'noteRequired' || fieldError === 'noteTooLong';

  return (
    <Modal
      isOpen
      contentClassName="relative z-10 w-full self-end md:mx-4 md:max-w-[480px] md:self-center"
      title={t('reportListing.trigger')}
      onClose={busy ? () => {} : onClose}
    >
      <form
        noValidate
        className="relative flex max-h-[90dvh] flex-col rounded-t-2xl bg-white shadow-xl md:rounded-2xl"
        onSubmit={onSubmit}
      >
        <div className="overflow-y-auto px-5 pb-4 pt-5 md:px-6 md:pt-6">
          <h2
            aria-hidden="true"
            className="font-inter-tight text-lg font-semibold text-content-heading md:pe-10"
          >
            {t('reportListing.trigger')}
          </h2>
          <p className="mt-1 break-words text-sm text-text-secondary">{listingName}</p>

          {sendError && (
            <div
              className="mt-4 rounded-2xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger-dark"
              role="alert"
            >
              <p>{t(SEND_ERROR_KEY[sendError], { count: REPORT_DAILY_MAX })}</p>
              {sendError === 'generic' && (
                <Button
                  ref={retryRef}
                  className="mt-1 min-h-11 text-sm font-medium text-primary-dark hover:text-primary-dark focus:text-primary-dark"
                  size="text"
                  type="button"
                  variant="link"
                  onClick={() => void send()}
                >
                  {t('reportListing.retry')}
                </Button>
              )}
              {sendError === 'session' && (
                <Link
                  ref={signInRef}
                  className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-primary-dark underline-offset-4 hover:text-primary-dark hover:underline focus:text-primary-dark"
                  href={loginHref}
                  prefetch={false}
                >
                  {t('reportListing.signIn')}
                </Link>
              )}
            </div>
          )}

          <fieldset
            aria-describedby={fieldError === 'reason' ? reasonErrorId : undefined}
            className="mt-4"
            disabled={busy || deadEnd}
          >
            {REPORT_REASON_GROUPS.map((group, gi) => (
              <div
                key={group.key}
                aria-labelledby={`${uid}-${group.key}`}
                className="mt-3 first:mt-0"
                role="group"
              >
                <p className="text-sm font-semibold text-text-secondary" id={`${uid}-${group.key}`}>
                  {t(GROUP_LABEL[group.key])}
                </p>
                {group.reasons.map((r, ri) => (
                  <label
                    key={r}
                    className="flex min-h-9 cursor-pointer items-center gap-3 text-sm text-content"
                  >
                    {/* @tailwindcss/forms draws this radio: text-primary-dark is the checked fill (about 4.9:1 on white). */}
                    <input
                      ref={gi === 0 && ri === 0 ? firstRadioRef : undefined}
                      checked={reason === r}
                      className="size-5 shrink-0 cursor-pointer border-neutral-500 text-primary-dark focus:ring-0 focus:ring-offset-0 focus-visible:ring-2 focus-visible:ring-primary-dark focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                      name={`${uid}-reason`}
                      type="radio"
                      value={r}
                      onChange={() => {
                        setReason(r);
                        if (fieldError === 'reason') setFieldError(null);
                      }}
                    />
                    <span>{t(`reportListing.reasons.${r}`)}</span>
                  </label>
                ))}
              </div>
            ))}
            {fieldError === 'reason' && (
              <p className="mt-2 text-sm text-danger-dark" id={reasonErrorId} role="alert">
                {t(FIELD_ERROR_KEY.reason)}
              </p>
            )}

            <div className="mt-4">
              <div className="flex items-baseline justify-between gap-3">
                <label className="text-sm font-medium text-content" htmlFor={noteId}>
                  {t('reportListing.note')}{' '}
                  <span className="font-normal text-text-secondary">
                    {t(noteRequired ? 'reportListing.noteRequired' : 'reportListing.noteOptional')}
                  </span>
                </label>
                <span
                  className={`text-xs tabular-nums ${tooLong ? 'font-semibold text-danger-dark' : 'text-text-secondary'}`}
                  dir="ltr"
                  id={counterId}
                >
                  {length}/{REPORT_NOTE_MAX}
                </span>
              </div>
              <textarea
                ref={noteRef}
                aria-describedby={noteHasError ? `${noteErrorId} ${counterId}` : counterId}
                aria-invalid={noteHasError || tooLong || undefined}
                className="mt-1 block min-h-24 w-full resize-y rounded-2xl border border-neutral-300 px-3 py-2 text-base text-content focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30 aria-[invalid=true]:border-danger"
                id={noteId}
                required={noteRequired}
                rows={3}
                value={note}
                onChange={(e) => {
                  setNote(e.target.value);
                  if (noteHasError) setFieldError(null);
                }}
              />
              {noteHasError && (
                <p className="mt-1 text-sm text-danger-dark" id={noteErrorId} role="alert">
                  {t(FIELD_ERROR_KEY[fieldError], { max: REPORT_NOTE_MAX })}
                </p>
              )}
            </div>
          </fieldset>
        </div>

        {/* House two-button footer (flex gap-3, equal flex-1): Cancel then Send, mirrored by dir="rtl"; right-aligned from md. */}
        <div className="flex gap-3 border-t border-neutral-100 px-5 pb-[calc(env(safe-area-inset-bottom)+16px)] pt-3 md:justify-end md:px-6 md:pb-6">
          {deadEnd ? (
            // Limit, listing gone, not eligible: sending again cannot work, so Close is the only way out.
            <Button
              ref={closeRef}
              // Touch screens keep :hover on the tapped spot, which made Close look disabled; hover-less pointers stay at rest.
              className="w-full md:w-auto [@media(hover:none)]:hover:bg-neutral-100"
              type="button"
              variant="cancel"
              onClick={onClose}
            >
              {t('reportListing.close')}
            </Button>
          ) : (
            <>
              <Button
                aria-disabled={busy || undefined}
                className="flex-1 aria-disabled:opacity-50 md:flex-none"
                type="button"
                variant="cancel"
                onClick={busy ? undefined : onClose}
              >
                {t('common.cancel')}
              </Button>
              {/* aria-disabled, not disabled, while busy: a disabled button drops keyboard focus out of the modal. */}
              <Button
                ref={sendRef}
                aria-busy={busy}
                aria-disabled={busy || undefined}
                className="flex-1 whitespace-nowrap aria-disabled:opacity-70 md:flex-none"
                type="submit"
                variant="primary"
              >
                {busy && (
                  <Loader2
                    aria-hidden="true"
                    className="me-1.5 inline size-4 animate-spin align-[-0.125em]"
                  />
                )}
                {t(busy ? 'reportListing.sending' : 'reportListing.send')}
              </Button>
            </>
          )}
        </div>
        {/* The house pop-up close button, drawn top right but last in the DOM: the focus trap starts at the first
              reason, not here. The phone sheet closes by Cancel/Close and the backdrop. */}
        <button
          aria-disabled={busy || undefined}
          aria-label={t('common.close')}
          className="absolute end-3 top-3 hidden size-10 shrink-0 items-center justify-center rounded-full text-content transition-colors hover:bg-neutral-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-dark focus-visible:ring-offset-2 aria-disabled:opacity-50 md:flex"
          type="button"
          onClick={busy ? undefined : onClose}
        >
          <X aria-hidden className="size-5" />
        </button>
      </form>
    </Modal>
  );
}
