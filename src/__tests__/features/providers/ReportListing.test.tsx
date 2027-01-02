// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';

import { render } from '../../utils/test-utils';
import { ReportListing } from '@/features/providers/components/ReportListing';

const { auth } = vi.hoisted(() => ({
  auth: { value: {} as Record<string, unknown> },
}));
// test-utils mocks sonner. Read it at run time: a static import can resolve before that mock is registered.
let toastSuccess: ReturnType<typeof vi.fn>;
beforeAll(async () => {
  toastSuccess = vi.mocked((await import('sonner')).toast.success) as unknown as ReturnType<
    typeof vi.fn
  >;
});
const toasts = () => toastSuccess.mock.calls.map((c) => c[0]);
vi.mock('@/providers/auth-provider', async (orig) => ({
  ...(await orig<typeof import('@/providers/auth-provider')>()),
  useAuth: () => auth.value,
}));

const LID = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
const ui = () => <ReportListing listingId={LID} listingName="Test Bakery" listingType="provider" />;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

let fetchMock: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.setItem('preferred-language', 'en');
  auth.value = { user: { id: 'viewer' }, isLoading: false };
  toastSuccess.mockClear();
  fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(json({ status: 'ok' }));
});
afterEach(() => {
  fetchMock.mockRestore();
});

/** The footer's text button "Close" (the header X carries the same accessible name). */
const footerClose = (d: ReturnType<typeof within>) =>
  d
    .getAllByRole('button', { name: 'Close' })
    .find((b: HTMLElement) => b.textContent === 'Close') as HTMLElement;

async function openForm() {
  fireEvent.click(await screen.findByRole('button', { name: 'Report this listing' }));
  return screen.findByRole('dialog');
}

describe('#1313 Report this listing', () => {
  it('signed in: I see "Report this listing"; it opens a form with the grouped reasons and a note field', async () => {
    render(ui());
    const dialog = await openForm();
    const d = within(dialog);
    for (const group of ['Halal concern', "Breaks Ummah Flow's rules", 'Other']) {
      expect(d.getByRole('group', { name: group })).toBeInTheDocument();
    }
    for (const reason of [
      'Alcohol sold',
      'Pork sold',
      'Gambling',
      'Fake listing or scam',
      'Haram or offensive content',
      'Wrong or outdated info',
      'Something else',
    ]) {
      expect(d.getByRole('radio', { name: reason })).toBeInTheDocument();
    }
    expect(d.getByRole('textbox', { name: /Note/ })).toBeInTheDocument();
    expect(d.getByText('Test Bakery')).toBeInTheDocument();
  });

  it('signed out: I see "Sign in to report", a link to login that comes back here', async () => {
    auth.value = { user: null, isLoading: false };
    render(ui());
    const link = await screen.findByRole('link', { name: 'Sign in to report' });
    expect(link.getAttribute('href')).toMatch(/^\/login\?returnUrl=%2F/);
    expect(screen.queryByRole('button', { name: 'Report this listing' })).not.toBeInTheDocument();
  });

  it('"Something else" with no note: I cannot send and I am told why', async () => {
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Something else' }));
    expect(d.getByRole('textbox', { name: /Note/ })).toBeRequired();
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    const error = await d.findByRole('alert');
    expect(error).toHaveTextContent('Please add a note for "Something else".');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a note over 500 chars is refused in the form', async () => {
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Wrong or outdated info' }));
    fireEvent.change(d.getByRole('textbox', { name: /Note/ }), {
      target: { value: 'x'.repeat(501) },
    });
    expect(d.getByText('501/500')).toBeInTheDocument();
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    expect(await d.findByRole('alert')).toHaveTextContent('500');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('no reason chosen: sending tells me to pick one and sends nothing', async () => {
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    expect(await d.findByRole('alert')).toHaveTextContent('Choose a reason.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('valid report: it is sent, I see "Thanks, our team will review it" and the form closes', async () => {
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Alcohol sold' }));
    fireEvent.change(d.getByRole('textbox', { name: /Note/ }), {
      target: { value: 'Beer on the menu' },
    });
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    await waitFor(() => expect(toasts()).toEqual(['Thanks, our team will review it.']));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/listings/report');
    expect(JSON.parse(init.body as string)).toEqual({
      listingType: 'provider',
      listingId: LID,
      reason: 'halal_alcohol',
      note: 'Beer on the menu',
    });
  });

  it('6th report in 24 h: I see "please try again tomorrow", my input stays', async () => {
    fetchMock.mockResolvedValue(json({ status: 'limit' }));
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Pork sold' }));
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    expect(await d.findByRole('alert')).toHaveTextContent(
      "You've sent 5 reports today. Please try again tomorrow.",
    );
    expect(toasts()).toEqual([]);
    expect(d.getByRole('radio', { name: 'Pork sold' })).toBeChecked();
    // The limit message offers its own Close, which closes the form.
    fireEvent.click(footerClose(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('server fails: I see an error with a retry, reason and note still filled in; retry resends', async () => {
    fetchMock.mockResolvedValueOnce(json({ code: 'UNKNOWN' }, 500));
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Something else' }));
    fireEvent.change(d.getByRole('textbox', { name: /Note/ }), { target: { value: 'Closed' } });
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    const alert = await d.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't send the report.");
    expect(d.getByRole('radio', { name: 'Something else' })).toBeChecked();
    expect(d.getByRole('textbox', { name: /Note/ })).toHaveValue('Closed');
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(toasts()).toEqual(['Thanks, our team will review it.']));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('network error counts as a server failure with retry', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Gambling' }));
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    const alert = await d.findByRole('alert');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('401: I am asked to sign in again with a link back here', async () => {
    fetchMock.mockResolvedValue(json({ code: 'UNAUTHENTICATED' }, 401));
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Gambling' }));
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    expect(await d.findByRole('alert')).toHaveTextContent('Please sign in again.');
    expect(d.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toMatch(
      /^\/login\?returnUrl=/,
    );
    expect(d.queryByRole('button', { name: 'Send report' })).toBeNull();
  });

  it('the dialog has a close X in its header that closes it', async () => {
    render(ui());
    const dialog = await openForm();
    const x = within(dialog).getAllByRole('button', { name: 'Close' });
    expect(x).toHaveLength(1);
    fireEvent.click(x[0]);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('404: I am told the listing is no longer available', async () => {
    fetchMock.mockResolvedValue(json({ code: 'NOT_FOUND' }, 404));
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Gambling' }));
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    expect(await d.findByRole('alert')).toHaveTextContent('This listing is no longer available.');
    expect(within(d.getByRole('alert')).queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(footerClose(d)).toBeInTheDocument();
  });

  it('ineligible account (403): I am told when I can report, with Close; no thank-you, no retry', async () => {
    fetchMock.mockResolvedValue(json({ code: 'INELIGIBLE_ACCOUNT' }, 403));
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Gambling' }));
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    const alert = await d.findByRole('alert');
    expect(alert).toHaveTextContent(
      'You can report listings once your email is confirmed and your account is at least 7 days old.',
    );
    expect(toasts()).toEqual([]);
    expect(within(alert).queryByRole('button', { name: 'Try again' })).toBeNull();
    fireEvent.click(footerClose(d));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it.each([
    ['limit', json({ status: 'limit' })],
    ['listing gone', json({ code: 'NOT_FOUND' }, 404)],
    ['not eligible', json({ code: 'INELIGIBLE_ACCOUNT' }, 403)],
    // round 3: signed out mid-session cannot send either; Sign in sits in the message.
    ['signed out mid-session', json({ code: 'UNAUTHENTICATED' }, 401)],
  ])(
    'dead end (%s): the message and one way out, a single Close that closes the form',
    async (_s, res) => {
      fetchMock.mockResolvedValue(res);
      render(ui());
      const d = within(await openForm());
      fireEvent.click(d.getByRole('radio', { name: 'Gambling' }));
      fireEvent.click(d.getByRole('button', { name: 'Send report' }));
      await d.findByRole('alert');
      // One way out: besides the header X, the only action is Close; the reasons are locked.
      expect(
        d
          .getAllByRole('button')
          .map((b) => b.textContent)
          .filter(Boolean),
      ).toEqual(['Close']);
      for (const radio of d.getAllByRole('radio')) expect(radio).toBeDisabled();
      fireEvent.click(footerClose(d));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    },
  );

  it.each([
    ['another status', json({ status: 'yes' })],
    ['no status', json({})],
    ['not JSON', new Response('<html>', { status: 200 })],
  ])(
    'a 2xx answer that is not exactly "ok" (%s) is an error with retry, not a thank-you',
    async (_s, res) => {
      fetchMock.mockResolvedValue(res);
      render(ui());
      const d = within(await openForm());
      fireEvent.click(d.getByRole('radio', { name: 'Gambling' }));
      fireEvent.click(d.getByRole('button', { name: 'Send report' }));
      const alert = await d.findByRole('alert');
      expect(alert).toHaveTextContent("Couldn't send the report.");
      expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
      expect(toasts()).toEqual([]);
    },
  );

  it('keyboard: after an error focus is on Try again, and after pressing it focus stays in the dialog', async () => {
    let resolve: (r: Response) => void = () => {};
    fetchMock
      .mockResolvedValueOnce(json({ code: 'UNKNOWN' }, 500))
      .mockReturnValueOnce(new Promise<Response>((r) => (resolve = r)));
    render(ui());
    const dialog = await openForm();
    const d = within(dialog);
    fireEvent.click(d.getByRole('radio', { name: 'Gambling' }));
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    const retry = await d.findByRole('button', { name: 'Try again' });
    await waitFor(() => expect(retry).toHaveFocus());
    fireEvent.click(retry);
    await d.findByRole('button', { name: 'Sending…' });
    expect(dialog.contains(document.activeElement)).toBe(true);
    resolve(json({ status: 'ok' }));
    await waitFor(() => expect(toasts()).toHaveLength(1));
  });

  it('401: focus moves to the Sign in link inside the dialog', async () => {
    fetchMock.mockResolvedValue(json({ code: 'UNAUTHENTICATED' }, 401));
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Gambling' }));
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    await waitFor(() => expect(d.getByRole('link', { name: 'Sign in' })).toHaveFocus());
  });

  it('busy: Send shows "Sending…" and a second click sends nothing more', async () => {
    let resolve: (r: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise<Response>((r) => (resolve = r)));
    render(ui());
    const d = within(await openForm());
    fireEvent.click(d.getByRole('radio', { name: 'Gambling' }));
    fireEvent.click(d.getByRole('button', { name: 'Send report' }));
    const busy = await d.findByRole('button', { name: 'Sending…' });
    fireEvent.click(busy);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolve(json({ status: 'ok' }));
    await waitFor(() => expect(toasts()).toHaveLength(1));
  });
});
