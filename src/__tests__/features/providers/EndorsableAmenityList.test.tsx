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
    {...over}
  />
);
const plus = (item: string, _pressed = false) =>
  screen.findByRole('button', { name: `Confirm: ${item}` });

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

  it('keeps "Self-declared" for screen readers only, with no shield', async () => {
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 2)] }));
    await plus('Prayer space');
    const row = screen.getByText('Prayer space').closest('[data-amenity-row]') as HTMLElement;
    const hidden = within(row).getByText('Self-declared');
    expect(hidden.className).toMatch(/sr-only/);
    expect(row.querySelector('[data-shield]')).toBeNull();
  });

  it.each(['COMMUNITY_CONFIRMED', 'UMMAH_FLOW_VERIFIED'])('shows a shield at %s', async (level) => {
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', level, 5)] }));
    await plus('Prayer space');
    const row = screen.getByText('Prayer space').closest('[data-amenity-row]') as HTMLElement;
    expect(row.querySelector('[data-shield]')).not.toBeNull();
    expect(
      within(row).getByText(level === 'COMMUNITY_CONFIRMED' ? 'Community confirmed' : 'Verified'),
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
    expect(await plus('Prayer space', true)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Confirm: Parking' })).toHaveAttribute(
      'aria-pressed',
      'false',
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
    expect(within(dialog).getByText('Are you sure you want to confirm this?')).toBeInTheDocument();
    expect(within(dialog).getByText('Self-declared')).toBeVisible();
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
    expect(screen.getByRole('button', { name: 'Confirm: Prayer space' })).toHaveAttribute(
      'aria-pressed',
      'true',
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
    expect(within(dialog).getByText('You confirmed this')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove my confirmation' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/badges/b1/revoke',
      expect.objectContaining({ method: 'POST' }),
    );
    const row = screen.getByText('Prayer space').closest('[data-amenity-row]') as HTMLElement;
    expect(within(row).getByText('2')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm: Prayer space' })).toHaveAttribute(
      'aria-pressed',
      'false',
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
    [{ email_confirmed_at: null }, 'Verify your email address to confirm badges.'],
    [
      { created_at: new Date().toISOString() },
      'Your account must be at least 7 days old to confirm badges.',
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
    ['OWNER_CANNOT_ENDORSE', 'You cannot confirm a badge on your own listing.', false],
    ['INELIGIBLE_ACCOUNT', 'Your account cannot confirm badges yet.', false],
    ['RATE_LIMITED', 'Too many requests. Wait a moment.', true],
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
      screen.getByRole('button', { name: 'Confirm: Prayer space', hidden: true }),
    ).toHaveAttribute('aria-pressed', 'false');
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

  it('opens the login prompt on a 401 from the route', async () => {
    auth.value = signedIn();
    fetchMock.mockResolvedValue(fail('UNAUTHENTICATED', 401));
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Confirm' }),
    );
    expect(await screen.findByTestId('login-modal')).toBeInTheDocument();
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
    await screen.findByRole('button', { name: 'Confirm: Prayer space' });
    auth.value = signedIn({ id: 'someone-else' });
    rerender(ui());
    expect(await screen.findByRole('button', { name: 'Confirm: Prayer space' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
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
    expect(within(dialog).getByText('Are you sure you want to confirm this?')).toBeInTheDocument();
    expect(screen.queryByTestId('login-modal')).toBeNull();
  });

  it('a signed-out visitor who signs in from the prompt lands on that item’s confirm modal', async () => {
    const { rerender } = render(ui());
    fireEvent.click(await plus('Parking'));
    await screen.findByTestId('login-modal');
    auth.value = signedIn();
    rerender(ui());
    fireEvent.click(screen.getByRole('button', { name: 'close-login' }));
    expect((await screen.findByRole('dialog')).textContent).toContain('Parking');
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
  const icon = (el: HTMLElement) => el.querySelector('svg')?.getAttribute('class') ?? '';
  const tokens = (el: HTMLElement) => el.className.split(/\s+/);

  it('is an outlined check by default and the same check filled once it is yours', async () => {
    auth.value = signedIn();
    const first = render(ui());
    expect(icon(await plus('Prayer space'))).not.toMatch(/fill-primary/);
    first.unmount();
    mine.value = { data: new Set(['b1']), isLoading: false };
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 1)] }));
    expect(icon(await plus('Prayer space'))).toMatch(/fill-primary/);
  });

  it('keeps the label constant and lets aria-pressed carry the state; it announces a dialog', async () => {
    auth.value = signedIn();
    mine.value = { data: new Set(['b1']), isLoading: false };
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 1)] }));
    const confirmed = await plus('Prayer space');
    expect(confirmed).toHaveAttribute('aria-pressed', 'true');
    expect(confirmed.getAttribute('aria-label')).toBe('Confirm: Prayer space');
    expect(confirmed).toHaveAttribute('aria-haspopup', 'dialog');
    expect(screen.getByRole('button', { name: 'Confirm: Parking' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('shows the hover tint only where hover exists, so it cannot stay stuck after a tap', async () => {
    auth.value = signedIn();
    render(ui());
    const classes = tokens(await plus('Prayer space'));
    expect(classes).toContain('[@media(hover:hover)]:hover:bg-icon-surface');
    expect(classes).not.toContain('hover:bg-icon-surface');
    expect(classes).toContain('focus-visible:bg-icon-surface');
  });

  it('reserves the same width as the control while auth loads, so the row does not shift', async () => {
    auth.value = { user: null, isLoading: true };
    const { container } = render(ui());
    await screen.findByText('Prayer space');
    const placeholder = container.querySelector(
      '[data-amenity-row] [aria-hidden="true"].h-8',
    ) as HTMLElement;
    expect(placeholder).not.toBeNull();
    expect(tokens(placeholder)).toContain('w-8');
  });

  it('tabs through the modal in the order it is drawn: Cancel, then Confirm', async () => {
    auth.value = signedIn();
    render(ui());
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    const names = within(dialog)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(names).toEqual(['Cancel', 'Confirm']);
    expect(dialog.innerHTML).not.toMatch(/flex-col-reverse|flex-row-reverse/);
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
    const retry = within(alert).getByRole('button', { name: 'Try again' });
    expect((alert.textContent ?? '').replace('Try again', '')).not.toMatch(/try again/i);
    expect(tokens(retry)).toContain('min-h-11');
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
        screen.getByRole('button', { name: 'Confirm: Prayer space', hidden: true }),
      ).toHaveAttribute('aria-pressed', 'true'),
    );
    // The result is in, the modal is still fading out: its text must not have changed.
    if (document.body.contains(dialog)) {
      expect(dialog.textContent).toContain('Prayer space');
      expect(dialog.textContent).toContain('Are you sure you want to confirm this?');
      expect(dialog.textContent).not.toContain('You confirmed this');
    }
  });

  it('uses text colours that reach 4.5:1 for the count, the level line, the error and the remove button', async () => {
    auth.value = signedIn();
    mine.value = { data: new Set(['b1']), isLoading: false };
    fetchMock.mockResolvedValue(fail('UNKNOWN', 500));
    render(ui({ badges: [badge('b1', 'PRAYER_FRIENDLY', 'SELF_DECLARED', 3)] }));
    const row = screen.getByText('Prayer space').closest('[data-amenity-row]') as HTMLElement;
    expect(tokens(within(row).getByText('3'))).toContain('text-text-secondary');
    fireEvent.click(await plus('Prayer space'));
    const dialog = await screen.findByRole('dialog');
    expect(tokens(within(dialog).getByText('Self-declared'))).toContain('text-text-secondary');
    const remove = within(dialog).getByRole('button', { name: 'Remove my confirmation' });
    expect(tokens(remove)).toContain('bg-danger-dark');
    fireEvent.click(remove);
    expect(tokens(await screen.findByRole('alert'))).toContain('text-danger-dark');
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
