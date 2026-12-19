// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { render } from '../../utils/test-utils';
import { EndorsableTrustBadges } from '@/features/providers/components/EndorsableTrustBadges';
import type { ProviderBadgeWithType } from '@/types/badges';
import { TrustLevel, EntityType, BadgeKey } from '@/types/badges';

const { auth, mine } = vi.hoisted(() => ({
  auth: { value: {} as Record<string, unknown> },
  mine: { value: { data: new Set<string>(), isLoading: false } },
}));
vi.mock('@/providers/auth-provider', async (orig) => ({
  ...(await orig<typeof import('@/providers/auth-provider')>()),
  useAuth: () => auth.value,
}));
vi.mock('@/hooks/useMyBadgeConfirmations', () => ({
  useMyBadgeConfirmations: () => mine.value,
}));
vi.mock('@/features/auth/components/LoginModal', () => ({
  LoginModal: () => <div data-testid="login-modal" />,
}));

const OLD = '2020-01-01T00:00:00Z';
const signedIn = (over: Record<string, unknown> = {}) => ({
  user: { id: 'viewer', email_confirmed_at: OLD, created_at: OLD, ...over },
  isLoading: false,
});

const badges = [
  {
    id: 'b1',
    entity_id: 'p1',
    entity_type: EntityType.PROVIDER,
    badge_type_id: 'bt1',
    trust_level: TrustLevel.SELF_DECLARED,
    confirmation_count: 4,
    created_at: OLD,
    updated_at: OLD,
    badge_type: {
      id: 'bt1',
      badge_key: BadgeKey.HALAL,
      labels: { de: 'Halal', en: 'Halal' },
      description: null,
      icon_name: 'halal',
      is_active: true,
      created_at: OLD,
      updated_at: OLD,
    },
  },
] as unknown as ProviderBadgeWithType[];

const provider = { provider_id: 'p1', provider_owner_id: 'owner', user_created_id: 'creator' };
const ui = (p = provider) => (
  <EndorsableTrustBadges badges={badges} isLoading={false} provider={p} />
);
const confirmButton = () => screen.findByRole('button', { name: 'Confirm the badge Halal' });

beforeEach(() => {
  localStorage.setItem('preferred-language', 'en');
  auth.value = { user: null, isLoading: false };
  mine.value = { data: new Set(), isLoading: false };
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('EndorsableTrustBadges', () => {
  it('shows the button to a signed-out visitor and opens the login modal on click', async () => {
    render(ui());
    fireEvent.click(await confirmButton());
    expect(await screen.findByTestId('login-modal')).toBeInTheDocument();
  });

  it('shows no button while auth is still loading, so an owner never sees a flash', async () => {
    auth.value = { user: null, isLoading: true };
    render(ui());
    await screen.findByText('Self-declared');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    ['provider_owner_id', 'owner'],
    ['user_created_id', 'creator'],
  ])('hides the button for the listing owner (%s)', async (_field, id) => {
    auth.value = signedIn({ id });
    render(ui());
    await screen.findByText('Self-declared');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('does not treat a null owner id as the viewer', async () => {
    auth.value = signedIn();
    render(
      ui({
        provider_id: 'p1',
        provider_owner_id: null as never,
        user_created_id: undefined as never,
      }),
    );
    expect(await confirmButton()).toBeEnabled();
  });

  it('confirms: the count and level come from the server response and the button flips', async () => {
    auth.value = signedIn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: 'b1',
            trust_level: 'COMMUNITY_CONFIRMED',
            confirmed: true,
            confirmation_count: 5,
          },
          error: null,
        }),
      ),
    );
    render(ui());
    fireEvent.click(await confirmButton());
    expect(await screen.findByText('5 confirmations')).toBeInTheDocument();
    expect(screen.getByText('Community confirmed')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Withdraw your confirmation of Halal' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('starts as confirmed when the viewer already endorsed the badge', async () => {
    auth.value = signedIn();
    mine.value = { data: new Set(['b1']), isLoading: false };
    render(ui());
    expect(
      await screen.findByRole('button', { name: 'Withdraw your confirmation of Halal' }),
    ).toBeInTheDocument();
  });

  it('leaves the count alone when the request fails', async () => {
    auth.value = signedIn();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ data: null, error: { code: 'UNKNOWN', message: 'x' } }), {
        status: 500,
      }),
    );
    render(ui());
    fireEvent.click(await confirmButton());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('4 confirmations')).toBeInTheDocument();
  });

  it('disables the button with the reason for an account younger than 7 days', async () => {
    auth.value = signedIn({ created_at: new Date().toISOString() });
    render(ui());
    expect(await confirmButton()).toBeDisabled();
    expect(
      screen.getByText('Your account must be at least 7 days old to confirm badges.'),
    ).toBeVisible();
  });

  it('reserves the button height with a skeleton while the viewer’s confirmations load', async () => {
    auth.value = signedIn();
    mine.value = { data: new Set(), isLoading: true };
    render(ui());
    await screen.findByText('Self-declared');
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getAllByTestId('skeleton').length).toBeGreaterThan(0);
  });

  it('forgets one viewer’s confirmation when another user signs in on the same page', async () => {
    auth.value = signedIn({ id: 'viewer' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            id: 'b1',
            trust_level: 'COMMUNITY_CONFIRMED',
            confirmed: true,
            confirmation_count: 5,
          },
          error: null,
        }),
      ),
    );
    const { rerender } = render(ui());
    fireEvent.click(await confirmButton());
    await screen.findByRole('button', { name: 'Withdraw your confirmation of Halal' });

    auth.value = signedIn({ id: 'someone-else' });
    rerender(ui());
    expect(await confirmButton()).toHaveAttribute('aria-pressed', 'false');
  });
});
