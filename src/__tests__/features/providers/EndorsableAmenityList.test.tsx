// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render, mockRouterPush } from '../../utils/test-utils';
import {
  EndorsableAmenityList,
  type AmenityRowItem,
} from '@/features/providers/components/EndorsableAmenityList';

const { auth, mine } = vi.hoisted(() => ({
  auth: { value: {} as Record<string, unknown> },
  mine: { value: { data: new Set<string>(), isLoading: false } },
}));
vi.mock('@/providers/auth-provider', async (orig) => ({
  ...(await orig<typeof import('@/providers/auth-provider')>()),
  useAuth: () => auth.value,
}));
vi.mock('@/hooks/useMyBadgeConfirmations', () => ({ useMyBadgeConfirmations: () => mine.value }));
vi.mock('@/features/auth/components/LoginModal', () => ({
  LoginModal: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="login-modal">
      <button type="button" onClick={onClose}>
        close-login
      </button>
    </div>
  ),
}));

const OLD = '2020-01-01T00:00:00Z';
const PID = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
const signedIn = (over: Record<string, unknown> = {}) => ({
  user: { id: 'viewer', email_confirmed_at: OLD, created_at: OLD, ...over },
  isLoading: false,
});

const icon = <svg data-testid="row-icon" />;
const items: AmenityRowItem[] = [
  { label: 'Muslim owned', icon },
  { label: 'Prayer space', icon, badgeKey: 'PRAYER_FRIENDLY' },
  { label: 'Parking', icon, badgeKey: 'HAS_PARKING' },
  { label: 'Accepts donations', icon },
  { label: 'Solidarity pricing', icon },
];
const badge = (id: string, key: string, trust_level: string, confirmation_count: number) => ({
  id,
  trust_level,
  confirmation_count,
  badge_type: { badge_key: key },
});
const ui = (over: Partial<Parameters<typeof EndorsableAmenityList>[0]> = {}) => (
  <EndorsableAmenityList
    badges={[]}
    items={items}
    ownerIds={['owner', 'creator']}
    providerId={PID}
    providerName="Test Bakery"
    {...over}
  />
);
const plus = (item: string, _confirmed = false) =>
  screen.findByRole('button', { name: new RegExp(`^Confirm: ${item}`) });

const ok = (data: unknown) => new Response(JSON.stringify({ data, error: null }));
const fail = (code: string, status = 403) =>
  new Response(JSON.stringify({ data: null, error: { code, message: code } }), { status });
let fetchMock: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.setItem('preferred-language', 'en');
  auth.value = { user: null, isLoading: false };
  mine.value = { data: new Set(), isLoading: false };
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchMock = vi.spyOn(globalThis, 'fetch');
});
afterEach(() => vi.restoreAllMocks());

describe('rows', () => {
  it('shows a "+" only on the endorsable rows, named after the item', async () => {
    render(ui());
    expect(await plus('Prayer space')).toBeInTheDocument();
    expect(await plus('Parking')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('shows no number at 0 and the count once someone confirmed', async () => {
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 3)] }));
    await plus('Prayer space');
    const prayer = screen.getByText('Prayer space').closest('[data-amenity-row]') as HTMLElement;
    const parking = screen.getByText('Parking').closest('[data-amenity-row]') as HTMLElement;
    expect(within(prayer).getByText('3')).toBeInTheDocument();
    expect(parking.textContent).not.toMatch(/\d/);
  });

  it('says "Listed by the business" to screen readers on every unconfirmed row and "Self-declared" nowhere', async () => {
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 2)] }));
    await plus('Prayer space');
    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-amenity-row]'));
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      expect(row.querySelector('[data-shield]')).toBeNull();
      const hidden = within(row).getByText('Listed by the business');
      expect(hidden.className).toMatch(/sr-only/);
    }
    expect(document.body.textContent).not.toMatch(/self-declared|selbst angegeben/i);
  });

  it.each(['COMMUNITY_CONFIRMED', 'UMMAH_FLOW_VERIFIED'])('shows a shield at %s', async (level) => {
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', level, 5)] }));
    await plus('Prayer space');
    const row = screen.getByText('Prayer space').closest('[data-amenity-row]') as HTMLElement;
    expect(row.querySelector('[data-shield]')).not.toBeNull();
    expect(
      within(row).getByText(level === 'COMMUNITY_CONFIRMED' ? 'Confirmed by visitors' : 'Verified'),
    ).toBeInTheDocument();
  });

  it.each([['owner'], ['creator']])('shows no "+" to the listing %s', async (id) => {
    auth.value = signedIn({ id });
    render(ui());
    await screen.findByText('Prayer space');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the row height stable while auth loads: no "+" yet, no owner flash', async () => {
    auth.value = { user: null, isLoading: true };
    render(ui());
    await screen.findByText('Prayer space');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the viewer’s own confirmation as pressed', async () => {
    auth.value = signedIn();
    mine.value = { data: new Set(['b1']), isLoading: false };
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 1)] }));
    expect(await plus('Prayer space', true)).toHaveAccessibleName(/you confirmed this/i);
    expect(screen.getByRole('button', { name: /^Confirm: Parking/ })).not.toHaveAccessibleName(
      /you confirmed this/i,
    );
  });
});

describe('confirm flow', () => {
  it('opens the login prompt, not the modal, for a signed-out visitor', async () => {
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    expect(await screen.findByTestId('login-modal')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks first; Cancel closes without a request', async () => {
    auth.value = signedIn();
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText(
        'Have you experienced this at Test Bakery yourself? Then confirm it. Other visitors only see the number of confirmations.',
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText(/self-declared/i)).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('closes on Escape', async () => {
    auth.value = signedIn();
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.keyUp(within(dialog).getByRole('button', { name: 'Confirm' }), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('confirms by key, takes the count and level from the server, and shows the "+" pressed', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(
      ok({
        id: 'new-badge',
        trust_level: 'COMMUNITY_CONFIRMED',
        confirmed: true,
        confirmation_count: 5,
      }),
    );
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/providers/${PID}/badges/confirm`,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ badgeKey: 'PRAYER_FRIENDLY' }),
      }),
    );
    const row = screen.getByText('Prayer space').closest('[data-amenity-row]') as HTMLElement;
    expect(within(row).getByText('5')).toBeInTheDocument();
    expect(row.querySelector('[data-shield]')).not.toBeNull();
    expect(screen.getByRole('button', { name: /^Confirm: Prayer space/ })).toHaveAccessibleName(
      /you confirmed this/i,
    );
  });

  it('removes through the revoke route and updates the count', async () => {
    auth.value = signedIn();
    mine.value = { data: new Set(['b1']), isLoading: false };
    fetchMock.mockResolvedValue(
      ok({ id: 'b1', trust_level: 'SELF_DECLARED', confirmed: false, confirmation_count: 2 }),
    );
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 3)] }));
    fireEvent.click(await plus('Prayer space', true));
    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('You confirmed this. Remove it if it is no longer true.'),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove my confirmation' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/badges/b1/revoke',
      expect.objectContaining({ method: 'POST' }),
    );
    const row = screen.getByText('Prayer space').closest('[data-amenity-row]') as HTMLElement;
    expect(within(row).getByText('2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Confirm: Prayer space/ })).not.toHaveAccessibleName(
      /you confirmed this/i,
    );
  });

  it('disables Confirm and aria-busy while in flight, and a second click sends nothing', async () => {
    auth.value = signedIn();
    let resolve!: (r: Response) => void;
    fetchMock.mockReturnValue(new Promise<Response>((r) => (resolve = r)));
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const confirm = within(await screen.findByRole('dialog')).getByRole('button', {
      name: 'Confirm',
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(confirm).toHaveAttribute('aria-busy', 'true'));
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(confirm);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolve(ok({ id: 'x', trust_level: 'SELF_DECLARED', confirmed: true, confirmation_count: 1 }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('ineligible and failing', () => {
  it.each([
    [{ email_confirmed_at: null }, 'Verify your email address first.'],
    [
      { created_at: new Date().toISOString() },
      'You can confirm once your account is 7 days old. This stops fake confirmations.',
    ],
  ])('tells the reason in the modal and disables Confirm (%j)', async (over, text) => {
    auth.value = signedIn(over);
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(text)).toBeVisible();
    expect(within(dialog).getByRole('button', { name: 'Confirm' })).toBeDisabled();
  });

  it('still lets an ineligible account remove an earlier confirmation', async () => {
    auth.value = signedIn({ created_at: new Date().toISOString() });
    mine.value = { data: new Set(['b1']), isLoading: false };
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 1)] }));
    fireEvent.click(await plus('Prayer space', true));
    expect(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Remove my confirmation',
      }),
    ).toBeEnabled();
  });

  it.each([
    ['OWNER_CANNOT_ENDORSE', 'You cannot confirm your own listing.', false],
    ['INELIGIBLE_ACCOUNT', 'Your account cannot confirm yet.', false],
    ['RATE_LIMITED', 'That was too fast. Please wait a minute.', true],
    ['UNKNOWN', 'Something went wrong.', true],
    ['PROVIDER_NOT_AVAILABLE', 'Something went wrong.', false],
  ])('shows a mapped alert for %s, no change behind it, retry=%s', async (code, text, retry) => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(fail(code));
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 3)] }));
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(text);
    expect(!!within(alert).queryByRole('button', { name: 'Try again' })).toBe(retry);
    // The open modal repeats the label, so find the row itself.
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-amenity-row]')).find((r) =>
      r.textContent?.includes('Prayer space'),
    ) as HTMLElement;
    expect(within(row).getByText('3')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /^Confirm: Prayer space/, hidden: true }),
    ).not.toHaveAccessibleName(/you confirmed this/i);
  });

  it('"Try again" repeats the call and closes the modal on success', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValueOnce(fail('UNKNOWN', 500));
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    await screen.findByRole('alert');
    fetchMock.mockResolvedValueOnce(
      ok({ id: 'x', trust_level: 'SELF_DECLARED', confirmed: true, confirmation_count: 1 }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not carry one viewer’s confirmation over to the next user on the same page', async () => {
    auth.value = signedIn({ id: 'viewer' });
    fetchMock.mockResolvedValue(
      ok({ id: 'x', trust_level: 'SELF_DECLARED', confirmed: true, confirmation_count: 1 }),
    );
    const { rerender } = render(ui());
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    await screen.findByRole('button', { name: /^Confirm: Prayer space/ });
    auth.value = signedIn({ id: 'someone-else' });
    rerender(ui());
    expect(
      await screen.findByRole('button', { name: /^Confirm: Prayer space/ }),
    ).not.toHaveAccessibleName(/you confirmed this/i);
  });
});

describe('review follow-ups', () => {
  it('drops the shield when a removal takes the count below 5', async () => {
    auth.value = signedIn();
    mine.value = { data: new Set(['b1']), isLoading: false };
    fetchMock.mockResolvedValue(
      ok({ id: 'b1', trust_level: 'SELF_DECLARED', confirmed: false, confirmation_count: 4 }),
    );
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'COMMUNITY_CONFIRMED', 5)] }));
    fireEvent.click(await plus('Prayer space', true));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Remove my confirmation',
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const row = screen.getByText('Prayer space').closest('[data-amenity-row]') as HTMLElement;
    expect(row.querySelector('[data-shield]')).toBeNull();
    expect(within(row).getByText('4')).toBeInTheDocument();
  });

  it('shows fresh server data when the badges prop changes after a confirmation', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(
      ok({ id: 'b1', trust_level: 'SELF_DECLARED', confirmed: true, confirmation_count: 3 }),
    );
    const first = [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 2)];
    const { rerender } = render(ui({ badges: first }));
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Same data re-rendered (new array, same content): the local result stays.
    rerender(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 2)] }));
    expect(screen.getByText('3')).toBeInTheDocument();
    // A refresh brings different data: the page shows it, not the stale local result.
    rerender(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 7)] }));
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.queryByText('3')).toBeNull();
  });

  it('disables Cancel while a request is running, so it never silently does nothing', async () => {
    auth.value = signedIn();
    fetchMock.mockReturnValue(new Promise<Response>(() => {}));
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveAttribute(
        'aria-disabled',
        'true',
      ),
    );
  });
});

describe('sign-in prompt (PO checkpoint finding)', () => {
  it('on a 401 closes the confirm modal and shows only the login prompt, with no session text behind it', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(fail('UNAUTHENTICATED', 401));
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    expect(await screen.findByTestId('login-modal')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Prayer space' })).toBeNull());
    expect(screen.queryByText('Your session expired. Log in and try again.')).toBeNull();
    expect(screen.getAllByTestId('login-modal')).toHaveLength(1);
  });

  it('after signing in, returns the user to the same item’s confirm modal', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(fail('UNAUTHENTICATED', 401));
    const { rerender } = render(ui());
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    await screen.findByTestId('login-modal');
    auth.value = signedIn({ id: 'viewer' });
    rerender(ui());
    fireEvent.click(screen.getByRole('button', { name: 'close-login' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Prayer space');
    expect(
      within(dialog).getByText(
        'Have you experienced this at Test Bakery yourself? Then confirm it. Other visitors only see the number of confirmations.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('login-modal')).toBeNull();
  });

  it('closing the login prompt without signing in opens nothing', async () => {
    const { rerender } = render(ui());
    fireEvent.click(await plus('Parking'));
    await screen.findByTestId('login-modal');
    rerender(ui());
    fireEvent.click(screen.getByRole('button', { name: 'close-login' }));
    await waitFor(() => expect(screen.queryByTestId('login-modal')).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the confirm control and modal (reviews)', () => {
  it('tabs through the modal in the order it is drawn: Cancel, then Confirm', async () => {
    auth.value = signedIn();
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    const names = within(dialog)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(names).toEqual(['Cancel', 'Confirm']);
  });

  it('keeps focus inside the modal when a request fails, on the error, and Escape still closes', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(fail('UNKNOWN', 500));
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: 'Confirm' });
    confirm.focus();
    fireEvent.click(confirm);
    const alert = await screen.findByRole('alert');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
    expect(alert.contains(document.activeElement) || document.activeElement === alert).toBe(true);
    fireEvent.keyUp(document.activeElement as Element, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows the error text once: the message has no "Try again" of its own next to the Try again button', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(fail('UNKNOWN', 500));
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect((alert.textContent ?? '').replace('Try again', '')).not.toMatch(/try again/i);
  });

  it('keeps what the modal says until it is gone: no flip to "You confirmed this" during the exit animation', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(
      ok({ id: 'x', trust_level: 'SELF_DECLARED', confirmed: true, confirmation_count: 1 }),
    );
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Confirm: Prayer space/, hidden: true }),
      ).toHaveAccessibleName(/you confirmed this/i),
    );
    // The result is in, the modal is still fading out: its text must not have changed.
    if (document.body.contains(dialog)) {
      expect(dialog.textContent).toContain('Prayer space');
      expect(dialog.textContent).toContain(
        'Have you experienced this at Test Bakery yourself? Then confirm it. Other visitors only see the number of confirmations.',
      );
      expect(dialog.textContent).not.toContain('Remove it if it is no longer true');
    }
  });
});

describe('narrow viewports use the login page, desktop keeps the modal (LoginModal is a fixed desktop card)', () => {
  const setWidth = (width: number) =>
    Object.defineProperty(window, 'innerWidth', {
      value: width,
      configurable: true,
      writable: true,
    });
  beforeEach(() => {
    mockRouterPush.mockClear();
    window.history.pushState({}, '', '/p/abc?tab=amenities');
  });
  afterEach(() => {
    setWidth(1024);
    window.history.pushState({}, '', '/');
  });
  const loginUrl = `/login?returnUrl=${encodeURIComponent('/p/abc?tab=amenities')}`;

  it('at 375px a signed-out tap goes to /login with the current page as returnUrl, no modal', async () => {
    setWidth(375);
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    await waitFor(() => expect(mockRouterPush).toHaveBeenCalledWith(loginUrl));
    expect(screen.queryByTestId('login-modal')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('at 375px a 401 closes the confirm modal and goes to /login, no modal and no red text', async () => {
    setWidth(375);
    auth.value = signedIn();
    fetchMock.mockResolvedValue(fail('UNAUTHENTICATED', 401));
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    await waitFor(() => expect(mockRouterPush).toHaveBeenCalledWith(loginUrl));
    expect(screen.queryByTestId('login-modal')).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('at 768px and wider a signed-out tap still opens the login modal and does not navigate', async () => {
    setWidth(768);
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    expect(await screen.findByTestId('login-modal')).toBeInTheDocument();
    expect(mockRouterPush).not.toHaveBeenCalled();
  });

  it('at 767px it is still the narrow path (same breakpoint as useIsMobile)', async () => {
    setWidth(767);
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    await waitFor(() => expect(mockRouterPush).toHaveBeenCalledWith(loginUrl));
  });
});

describe('keyboard and focus in the confirm dialog (measured in Chromium)', () => {
  const openFromControl = async () => {
    auth.value = signedIn();
    render(ui());
    const control = await plus('Prayer space');
    control.focus();
    fireEvent.click(control);
    return { control, dialog: await screen.findByRole('dialog') };
  };

  it('moves focus into the dialog when it opens', async () => {
    const { dialog } = await openFromControl();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('keeps Tab and Shift+Tab inside the dialog', async () => {
    const { dialog } = await openFromControl();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    const buttons = within(dialog).getAllByRole('button');
    const last = buttons[buttons.length - 1];
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(buttons[0]);
    fireEvent.keyDown(buttons[0], { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('closes on Escape and gives focus back to the control that opened it', async () => {
    const { control, dialog } = await openFromControl();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyUp(document.activeElement as Element, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(control);
  });

  it('Escape closes only the confirm dialog: a page-level Escape handler (the provider pop-up) never sees it', async () => {
    const popupClose = vi.fn();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && popupClose();
    window.addEventListener('keydown', onKey);
    try {
      const { dialog } = await openFromControl();
      await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
      fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
      fireEvent.keyUp(document.activeElement as Element, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(popupClose).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', onKey);
    }
  });

  it('keeps the invisible hit area clear of the count: more gap than the 6px it extends', async () => {
    auth.value = signedIn();
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 3)] }));
    const control = await plus('Prayer space');
    expect(control.className).toContain('after:-inset-1.5');
    expect((control.parentElement as HTMLElement).className).toContain('gap-2');
  });
});

describe('copy and accessibility of the round-5 wording', () => {
  const rowOf = (label: string) =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-amenity-row]')).find((r) =>
      r.textContent?.includes(label),
    ) as HTMLElement;

  it('titles the dialog "Confirm: {item}" and names the provider in the body', async () => {
    auth.value = signedIn();
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('Confirm: Prayer space');
    expect(
      within(dialog).getByText(/Have you experienced this at Test Bakery yourself\?/),
    ).toBeInTheDocument();
  });

  it('shows the count inside the dialog only when it is above 0, and the community level line', async () => {
    auth.value = signedIn();
    const first = render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 3)] }));
    fireEvent.click(await plus('Prayer space'));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('3 confirmations')).toBeInTheDocument();
    expect(within(dialog).queryByText('Confirmed by visitors')).toBeNull();
    first.unmount();
    render(ui({ badges: [badge('b2', 'PRAYER_FRIENDLY', 'COMMUNITY_CONFIRMED', 5)] }));
    fireEvent.click(await plus('Prayer space'));
    dialog = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement;
    expect(within(dialog).getByText('5 confirmations')).toBeInTheDocument();
    expect(within(dialog).getByText('Confirmed by visitors')).toBeInTheDocument();
  });

  it('shows no count line in the dialog for an item nobody confirmed', async () => {
    auth.value = signedIn();
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByText(/^\d+ confirmations?$/)).toBeNull();
  });

  it('opens a dialog, so the check says so and no longer exposes a pressed state', async () => {
    auth.value = signedIn();
    render(ui());
    const control = await plus('Prayer space');
    expect(control).toHaveAttribute('aria-haspopup', 'dialog');
    expect(control).not.toHaveAttribute('aria-pressed');
  });

  it('puts the count and "you confirmed" in the accessible name through referenced text, not code concatenation', async () => {
    auth.value = signedIn();
    mine.value = { data: new Set(['b1']), isLoading: false };
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 3)] }));
    const control = await plus('Prayer space');
    expect(control).toHaveAccessibleName(
      /Confirm: Prayer space.*3 confirmations.*You confirmed this/,
    );
    const ids = (control.getAttribute('aria-labelledby') ?? '').split(' ');
    expect(ids).toHaveLength(3);
    for (const id of ids) expect(document.getElementById(id)).not.toBeNull();
    const other = await screen.findByRole('button', { name: /^Confirm: Parking/ });
    expect(other).toHaveAccessibleName('Confirm: Parking');
  });

  it('the visible number is muted, bare, and not left as a stray number for screen readers', async () => {
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 3)] }));
    await plus('Prayer space');
    const visible = within(rowOf('Prayer space')).getByText('3');
    expect(visible).toHaveAttribute('aria-hidden', 'true');
    expect(within(rowOf('Prayer space')).getByText('3 confirmations').className).toMatch(/sr-only/);
  });

  it('shows the legend line under the heading while any row has no shield, and hides it when every row has one', async () => {
    const shielded = (id: string, key: string) => badge(id, key, 'COMMUNITY_CONFIRMED', 5);
    const legend = 'Listed by the business. A shield marks items confirmed by visitors.';
    const first = render(ui());
    expect(await screen.findByText(legend)).toBeInTheDocument();
    first.unmount();
    // Even with both endorsable rows shielded, the non-confirmable rows never are.
    const second = render(
      ui({ badges: [shielded('b1', 'PRAYER_FRIENDLY'), shielded('b2', 'HAS_PARKING')] }),
    );
    expect(await screen.findByText(legend)).toBeInTheDocument();
    second.unmount();
    // Only rows that can all be shielded: the legend has nothing to explain.
    render(
      <EndorsableAmenityList
        badges={[shielded('b1', 'PRAYER_FRIENDLY'), shielded('b2', 'HAS_PARKING')]}
        items={items.filter((i) => i.badgeKey)}
        ownerIds={['owner']}
        providerId={PID}
        providerName="Test Bakery"
      />,
    );
    await screen.findByText('Prayer space');
    expect(screen.queryByText(legend)).toBeNull();
  });
});

describe('round 6: blocked states, naming and bidi', () => {
  const INVITE = /Have you experienced this at/;

  it.each([
    [{ email_confirmed_at: null }, 'Verify your email address first.'],
    [
      { created_at: new Date().toISOString() },
      'You can confirm once your account is 7 days old. This stops fake confirmations.',
    ],
  ])('a blocked account sees only the reason, not the invitation (%j)', async (over, reason) => {
    auth.value = signedIn(over);
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(reason)).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(INVITE);
    expect(within(dialog).getByRole('button', { name: 'Confirm' })).toBeDisabled();
  });

  it.each(['OWNER_CANNOT_ENDORSE', 'INELIGIBLE_ACCOUNT'])(
    'after the server says %s the invitation is gone and Confirm is off',
    async (code) => {
      auth.value = signedIn();
      fetchMock.mockResolvedValue(fail(code));
      render(ui());
      fireEvent.click(await plus('Prayer space'));
      fireEvent.click(
        within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
      );
      const alert = await screen.findByRole('alert');
      const dialog = screen.getByRole('dialog');
      expect(alert).toBeInTheDocument();
      expect(dialog.textContent).not.toMatch(INVITE);
      expect(within(dialog).getByRole('button', { name: 'Confirm' })).toBeDisabled();
    },
  );

  it('keeps the invitation when the error can be retried', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(fail('UNKNOWN', 500));
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    await screen.findByRole('alert');
    expect(screen.getByRole('dialog').textContent).toMatch(INVITE);
  });

  it('shows "Try again" once for a rate limit: the sentence asks to wait, the button retries', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(fail('RATE_LIMITED', 429));
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('That was too fast. Please wait a minute.')).toBeInTheDocument();
    expect((alert.textContent ?? '').replace('Try again', '')).not.toMatch(/try again/i);
  });

  it('names the check with aria-labelledby only: no second, dead aria-label', async () => {
    auth.value = signedIn();
    render(ui());
    const control = await plus('Prayer space');
    expect(control).toHaveAttribute('aria-labelledby');
    expect(control).not.toHaveAttribute('aria-label');
  });

  it('hides the helper spans that feed the name from browse mode, so the row is read once', async () => {
    auth.value = signedIn();
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 3)] }));
    const control = await plus('Prayer space');
    for (const id of (control.getAttribute('aria-labelledby') ?? '').split(' ')) {
      expect(document.getElementById(id)).toHaveAttribute('aria-hidden', 'true');
    }
    expect(control).toHaveAccessibleName(/Confirm: Prayer space.*3 confirmations/);
  });

  it('isolates the item and provider names in the dialog (bdi), so right-to-left text does not reorder', async () => {
    auth.value = signedIn();
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    const isolated = Array.from(dialog.querySelectorAll('bdi')).map((b) => b.textContent);
    expect(isolated).toEqual(expect.arrayContaining(['Prayer space', 'Test Bakery']));
  });
});
