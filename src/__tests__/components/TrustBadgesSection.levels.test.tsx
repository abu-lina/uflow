// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { render } from '../utils/test-utils';
import { TrustBadgesSection } from '@/features/providers/components/TrustBadgesSection';
import type { ProviderBadgeWithType } from '@/types/badges';
import { TrustLevel, EntityType, BadgeKey } from '@/types/badges';

const badge = (
  id: string,
  key: BadgeKey,
  trust_level: TrustLevel,
  confirmation_count: number,
): ProviderBadgeWithType =>
  ({
    id,
    entity_id: 'p1',
    entity_type: EntityType.PROVIDER,
    badge_type_id: `bt-${id}`,
    trust_level,
    confirmation_count,
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    badge_type: {
      id: `bt-${id}`,
      badge_key: key,
      labels: { de: key, en: key },
      description: null,
      icon_name: key,
      is_active: true,
      created_at: '2024-01-01T00:00:00Z',
      updated_at: '2024-01-01T00:00:00Z',
    },
  }) as unknown as ProviderBadgeWithType;

const badges = [
  badge('self', BadgeKey.FAMILY_FRIENDLY, TrustLevel.SELF_DECLARED, 0),
  badge('comm', BadgeKey.HALAL, TrustLevel.COMMUNITY_CONFIRMED, 5),
  badge('ver', BadgeKey.MUSLIM_OWNED, TrustLevel.UMMAH_FLOW_VERIFIED, 1),
];

beforeEach(() => localStorage.setItem('preferred-language', 'en'));

// The provider starts in German; findBy waits for the real English string, not the fallback.
const row = async (level: string) =>
  (await screen.findByText(level)).closest('[data-badge-row]') as HTMLElement;

describe('TrustBadgesSection levels (#1148)', () => {
  it('shows the level as visible text on every row, self-declared included', async () => {
    render(<TrustBadgesSection badges={badges} isLoading={false} />);
    expect(await row('Self-declared')).not.toBeNull();
    expect(await row('Community confirmed')).not.toBeNull();
    expect(await row('Verified')).not.toBeNull();
  });

  it('gives self-declared no shield, and the other two a shield', async () => {
    render(<TrustBadgesSection badges={badges} isLoading={false} />);
    expect((await row('Self-declared')).querySelector('svg')).toBeNull();
    expect((await row('Community confirmed')).querySelector('svg')).not.toBeNull();
    expect((await row('Verified')).querySelector('svg')).not.toBeNull();
  });

  it('puts the level in the pill aria-label for all three levels', async () => {
    render(<TrustBadgesSection badges={badges} isLoading={false} />);
    await screen.findByText('Self-declared');
    expect(screen.getByLabelText('FAMILY_FRIENDLY, Self-declared')).toBeInTheDocument();
    expect(screen.getByLabelText('HALAL, Community confirmed')).toBeInTheDocument();
    expect(screen.getByLabelText('MUSLIM_OWNED, Verified')).toBeInTheDocument();
  });

  it('shows the count through i18n with singular and plural', async () => {
    render(<TrustBadgesSection badges={badges} isLoading={false} />);
    expect(await screen.findByText('5 confirmations')).toBeInTheDocument();
    expect(screen.getByText('1 confirmation')).toBeInTheDocument();
  });

  it('renders the endorsement slot inside each row', async () => {
    render(
      <TrustBadgesSection
        badges={badges}
        isLoading={false}
        renderEndorsement={(b) => <span data-testid={`slot-${b.id}`}>slot</span>}
      />,
    );
    expect(within(await row('Self-declared')).getByTestId('slot-self')).toBeInTheDocument();
  });

  it('loads with shared Skeleton rows, not the hand-rolled animate-pulse', () => {
    const { container } = render(<TrustBadgesSection badges={[]} isLoading />);
    const loading = screen.getByTestId('trust-badges-loading');
    // setup.ts swaps the shared Skeleton for a data-testid="skeleton" div
    expect(within(loading).getAllByTestId('skeleton').length).toBeGreaterThan(0);
    expect(container.querySelector('.animate-pulse')).toBeNull();
  });
});
