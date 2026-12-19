// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { render } from '../utils/test-utils';
import { EndorseBadgeButton } from '@/features/providers/components/EndorseBadgeButton';

const base = {
  badgeId: 'b1',
  badgeName: 'Halal',
  isConfirmed: false,
  isOwner: false,
  isSignedIn: true,
  eligibility: { ok: true } as const,
  onLoginRequired: vi.fn(),
  onChange: vi.fn(),
};

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const apiError = (code: string, status = 403) =>
  ok({ data: null, error: { code, message: code } }, status);

let fetchMock: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.setItem('preferred-language', 'en');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchMock = vi.spyOn(globalThis, 'fetch');
  base.onLoginRequired.mockClear();
  base.onChange.mockClear();
});
afterEach(() => vi.restoreAllMocks());

// The provider starts in German; findBy waits for the real English string, not the fallback.
const confirmButton = () => screen.findByRole('button', { name: 'Confirm the badge Halal' });

describe('EndorseBadgeButton', () => {
  it('renders nothing for the listing owner', async () => {
    const { container } = render(<EndorseBadgeButton {...base} isOwner />);
    await waitFor(() => expect(container.querySelector('button')).toBeNull());
  });

  it('shows "Confirm this badge" with aria-pressed=false and is at least 44px tall', async () => {
    render(<EndorseBadgeButton {...base} />);
    const button = await confirmButton();
    expect(button).toHaveTextContent('Confirm this badge');
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button.className).toMatch(/min-h-11/);
  });

  it('opens the login prompt for a signed-out visitor and sends no request', async () => {
    render(<EndorseBadgeButton {...base} isSignedIn={false} />);
    fireEvent.click(await confirmButton());
    expect(base.onLoginRequired).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('confirms through the route and reports the new count', async () => {
    fetchMock.mockResolvedValue(
      ok({
        data: {
          id: 'b1',
          trust_level: 'COMMUNITY_CONFIRMED',
          confirmed: true,
          confirmation_count: 5,
        },
        error: null,
      }),
    );
    render(<EndorseBadgeButton {...base} />);
    fireEvent.click(await confirmButton());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/badges/b1/confirm',
      expect.objectContaining({ method: 'POST' }),
    );
    await waitFor(() =>
      expect(base.onChange).toHaveBeenCalledWith({
        confirmed: true,
        confirmation_count: 5,
        trust_level: 'COMMUNITY_CONFIRMED',
      }),
    );
  });

  it('shows "You confirmed this" with aria-pressed=true, and a click withdraws through the revoke route', async () => {
    fetchMock.mockResolvedValue(
      ok({
        data: { id: 'b1', trust_level: 'SELF_DECLARED', confirmed: false, confirmation_count: 0 },
        error: null,
      }),
    );
    render(<EndorseBadgeButton {...base} isConfirmed />);
    const button = await screen.findByRole('button', {
      name: 'Withdraw your confirmation of Halal',
    });
    expect(button).toHaveTextContent('You confirmed this');
    expect(button).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/badges/b1/revoke',
      expect.objectContaining({ method: 'POST' }),
    );
    await waitFor(() =>
      expect(base.onChange).toHaveBeenCalledWith(expect.objectContaining({ confirmed: false })),
    );
  });

  it('is disabled and aria-busy while the request runs, and a second click sends nothing', async () => {
    let resolve!: (r: Response) => void;
    fetchMock.mockReturnValue(new Promise<Response>((r) => (resolve = r)));
    render(<EndorseBadgeButton {...base} />);
    const button = await confirmButton();
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(button);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolve(
      ok({
        data: { id: 'b1', trust_level: 'SELF_DECLARED', confirmed: true, confirmation_count: 1 },
        error: null,
      }),
    );
    await waitFor(() => expect(button).not.toBeDisabled());
  });

  it.each([
    ['EMAIL_NOT_VERIFIED', 'Verify your email address to confirm badges.'],
    ['ACCOUNT_TOO_NEW', 'Your account must be at least 7 days old to confirm badges.'],
  ] as const)('is disabled with the reason as visible text when %s', async (reason, text) => {
    render(<EndorseBadgeButton {...base} eligibility={{ ok: false, reason }} />);
    expect(await confirmButton()).toBeDisabled();
    expect(screen.getByText(text)).toBeVisible();
  });

  it('keeps withdraw available for an ineligible account that already confirmed', async () => {
    render(
      <EndorseBadgeButton
        {...base}
        isConfirmed
        eligibility={{ ok: false, reason: 'ACCOUNT_TOO_NEW' }}
      />,
    );
    expect(
      await screen.findByRole('button', { name: 'Withdraw your confirmation of Halal' }),
    ).toBeEnabled();
  });

  it.each([
    ['OWNER_CANNOT_ENDORSE', 'You cannot confirm a badge on your own listing.'],
    ['RATE_LIMITED', 'Too many requests. Try again later.'],
    ['INELIGIBLE_ACCOUNT', 'Your account cannot confirm badges yet.'],
    ['UNKNOWN', 'Something went wrong. Try again.'],
  ])('shows a mapped role=alert for %s and leaves no change behind', async (code, text) => {
    fetchMock.mockResolvedValue(apiError(code));
    render(<EndorseBadgeButton {...base} />);
    fireEvent.click(await confirmButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(base.onChange).not.toHaveBeenCalled();
  });

  it('on UNAUTHENTICATED opens the login prompt and shows the session message', async () => {
    fetchMock.mockResolvedValue(apiError('UNAUTHENTICATED', 401));
    render(<EndorseBadgeButton {...base} />);
    fireEvent.click(await confirmButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Your session expired. Log in and try again.',
    );
    expect(base.onLoginRequired).toHaveBeenCalledTimes(1);
  });

  it('"Try again" repeats the call and clears the alert on success', async () => {
    fetchMock.mockResolvedValueOnce(apiError('UNKNOWN', 500));
    render(<EndorseBadgeButton {...base} />);
    fireEvent.click(await confirmButton());
    await screen.findByRole('alert');
    fetchMock.mockResolvedValueOnce(
      ok({
        data: {
          id: 'b1',
          trust_level: 'COMMUNITY_CONFIRMED',
          confirmed: true,
          confirmation_count: 5,
        },
        error: null,
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(base.onChange).toHaveBeenCalledTimes(1);
  });

  it.each(['OWNER_CANNOT_ENDORSE', 'INELIGIBLE_ACCOUNT'])(
    'offers no "Try again" for %s, which can never succeed on a retry',
    async (code) => {
      fetchMock.mockResolvedValue(apiError(code));
      render(<EndorseBadgeButton {...base} />);
      fireEvent.click(await confirmButton());
      await screen.findByRole('alert');
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    },
  );

  it('ties the visible reason to the disabled button with aria-describedby', async () => {
    render(
      <EndorseBadgeButton {...base} eligibility={{ ok: false, reason: 'EMAIL_NOT_VERIFIED' }} />,
    );
    const button = await confirmButton();
    const reason = screen.getByText('Verify your email address to confirm badges.');
    expect(button.getAttribute('aria-describedby')).toBe(reason.id);
    expect(reason.id).not.toBe('');
  });
});
