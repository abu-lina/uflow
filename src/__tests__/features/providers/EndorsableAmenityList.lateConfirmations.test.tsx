// @vitest-environment jsdom
// The viewer's own confirmations come from a query that can resolve AFTER the modal opened (for example right after
// login). These tests use the REAL useMyBadgeConfirmations hook with a controllable supabase read, never a fixed value.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { render } from '../../utils/test-utils';
import { supabase } from '@/lib/supabase/client';
import { EndorsableAmenityList } from '@/features/providers/components/EndorsableAmenityList';

const { read, auth } = vi.hoisted(() => ({
  read: { current: null as null | { resolve: (v: unknown) => void } },
  auth: { value: {} as Record<string, unknown> },
}));
vi.mock('@/providers/auth-provider', async (orig) => ({
  ...(await orig<typeof import('@/providers/auth-provider')>()),
  useAuth: () => auth.value,
}));
vi.mock('@/features/auth/components/LoginModal', () => ({ LoginModal: () => null }));

const OLD = '2020-01-01T00:00:00Z';
const PID = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
const icon = <svg />;
const badges = [
  {
    id: 'b1',
    trust_level: 'SELF_DECLARED',
    confirmation_count: 2,
    badge_type: { badge_key: 'PRAYER_FRIENDLY' },
  },
];
const ui = () => (
  <EndorsableAmenityList
    badges={badges}
    items={[{ label: 'Prayer space', icon, badgeKey: 'PRAYER_FRIENDLY' }]}
    ownerIds={['owner']}
    providerId={PID}
    providerName="Test Bakery"
  />
);
const ok = (data: unknown) => new Response(JSON.stringify({ data, error: null }));
let fetchMock: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.setItem('preferred-language', 'en');
  auth.value = {
    user: { id: 'viewer', email_confirmed_at: OLD, created_at: OLD },
    isLoading: false,
  };
  read.current = null;
  // test-utils already mocks the client module; point its `from` at a read we can resolve by hand.
  vi.mocked(supabase.from).mockImplementation((() => ({
    select: () => ({
      in: () => ({
        eq: () =>
          new Promise((resolve) => {
            read.current = { resolve };
          }),
      }),
    }),
  })) as never);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  fetchMock = vi.spyOn(globalThis, 'fetch');
});
afterEach(() => vi.restoreAllMocks());

const openModal = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^Confirm: Prayer space/ }));
  return screen.findByRole('dialog');
};
const resolveRead = async (
  rows: Array<{ provider_badge_id: string }> | null,
  error: unknown = null,
) => {
  await waitFor(() => expect(read.current).not.toBeNull());
  read.current?.resolve({ data: rows, error });
};

describe('the modal when the viewer’s confirmations arrive late', () => {
  it('cannot be confirmed or removed until the read has resolved', async () => {
    render(ui());
    const dialog = await openModal();
    const action = within(dialog).getByRole('button', { name: /Confirm$|Remove my confirmation/ });
    expect(action).toBeDisabled();
    fireEvent.click(action);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never revokes by mistake: opened as "Confirm", the read then says you did confirm, the button becomes Remove and removes', async () => {
    fetchMock.mockResolvedValue(
      ok({ id: 'b1', trust_level: 'SELF_DECLARED', confirmed: false, confirmation_count: 1 }),
    );
    render(ui());
    const dialog = await openModal();
    expect(
      within(dialog).getByText(
        'Have you experienced this at Test Bakery yourself? Then confirm it. Other visitors only see the number of confirmations.',
      ),
    ).toBeInTheDocument();
    await resolveRead([{ provider_badge_id: 'b1' }]);
    const remove = await within(dialog).findByRole('button', { name: 'Remove my confirmation' });
    await waitFor(() => expect(remove).toBeEnabled());
    // The text and the action now say the same thing.
    expect(
      within(dialog).getByText('You confirmed this. Remove it if it is no longer true.'),
    ).toBeInTheDocument();
    fireEvent.click(remove);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/badges/b1/revoke',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('confirms when the read says you did not', async () => {
    fetchMock.mockResolvedValue(
      ok({ id: 'b1', trust_level: 'SELF_DECLARED', confirmed: true, confirmation_count: 3 }),
    );
    render(ui());
    const dialog = await openModal();
    await resolveRead([]);
    const confirm = await within(dialog).findByRole('button', { name: 'Confirm' });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `/api/providers/${PID}/badges/confirm`,
        expect.anything(),
      ),
    );
  });

  it('shows an error with Retry when the read fails, and never defaults to "Confirm"', async () => {
    render(ui());
    const dialog = await openModal();
    await resolveRead(null, { code: 'x', message: 'boom' });
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent('Could not check whether you already confirmed this.');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Confirm' })).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('retry, loading feedback and the fade-out', () => {
  it('shows a loading message while the read is pending', async () => {
    render(ui());
    const dialog = await openModal();
    expect(within(dialog).getByText('Checking your confirmations…')).toBeInTheDocument();
  });

  it('clicking Try again after a failed read refetches, shows feedback while it runs, and recovers', async () => {
    render(ui());
    const dialog = await openModal();
    await resolveRead(null, { code: 'x', message: 'boom' });
    const retry = await within(dialog).findByRole('button', { name: 'Try again' });
    read.current = null;
    fireEvent.click(retry);
    // A new read started: the error is replaced by the loading message while it runs.
    await waitFor(() => expect(read.current).not.toBeNull());
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByText('Checking your confirmations…')).toBeInTheDocument();
    await resolveRead([{ provider_badge_id: 'b1' }]);
    const remove = await within(dialog).findByRole('button', { name: 'Remove my confirmation' });
    await waitFor(() => expect(remove).toBeEnabled());
    // Focus does not get lost when the alert goes away: it lands on the action.
    await waitFor(() => expect(document.activeElement).toBe(remove));
  });

  it('announces the change from Confirm to Remove to screen readers (polite live region)', async () => {
    render(ui());
    const dialog = await openModal();
    const live = dialog.querySelector('[aria-live="polite"]');
    expect(live).not.toBeNull();
    await resolveRead([{ provider_badge_id: 'b1' }]);
    await waitFor(() =>
      expect(live).toHaveTextContent('You confirmed this. Remove it if it is no longer true.'),
    );
  });

  it('after a late flip to Remove and a successful removal, the fade-out keeps the Remove wording', async () => {
    fetchMock.mockResolvedValue(
      ok({ id: 'b1', trust_level: 'SELF_DECLARED', confirmed: false, confirmation_count: 1 }),
    );
    render(ui());
    const dialog = await openModal();
    await resolveRead([{ provider_badge_id: 'b1' }]);
    const remove = await within(dialog).findByRole('button', { name: 'Remove my confirmation' });
    await waitFor(() => expect(remove).toBeEnabled());
    fireEvent.click(remove);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^Confirm: Prayer space/, hidden: true }),
      ).not.toHaveAccessibleName(/you confirmed this/i),
    );
    if (document.body.contains(dialog)) {
      expect(dialog.textContent).toContain(
        'You confirmed this. Remove it if it is no longer true.',
      );
      expect(dialog.textContent).not.toContain(
        'Have you experienced this at Test Bakery yourself? Then confirm it. Other visitors only see the number of confirmations.',
      );
    }
  });
});
