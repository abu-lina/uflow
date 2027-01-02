// @vitest-environment jsdom
/**
 * #1313 review round 1: keys pressed in the report dialog must not flip the community-service gallery behind
 * it (a window keydown listener sees every dialog's keys), and the control is hidden on unpublished listings.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';

import { render } from '../utils/test-utils';
import { CommunityServiceDetailModal } from '@/components/community-services/CommunityServiceDetailModal';
import type { CommunityService } from '@/services/communityServices';

const { auth } = vi.hoisted(() => ({ auth: { value: {} as Record<string, unknown> } }));
vi.mock('@/providers/auth-provider', async (orig) => ({
  ...(await orig<typeof import('@/providers/auth-provider')>()),
  useAuth: () => auth.value,
}));
vi.mock('@/hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const IMG = (n: number) =>
  `https://abcdefghijklmnop.supabase.co/storage/v1/object/public/provider-images/cs-${n}.jpg`;
const service = (review_status: string) =>
  ({
    community_service_id: '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b',
    community_service_name: 'Zakat Foundation',
    community_service_images: [IMG(1), IMG(2), IMG(3)],
    category: { name_de: 'Soziales', name_en: 'Social' },
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    review_status,
  }) as unknown as CommunityService;

// The "previous image" arrow only exists once the gallery has moved past the first image.
const movedPastFirst = () =>
  screen.queryAllByRole('button', { name: /vorheriges bild|previous image/i, hidden: true })
    .length > 0;

beforeEach(() => {
  localStorage.setItem('preferred-language', 'en');
  auth.value = { user: { id: 'viewer' }, isLoading: false };
});

describe('#1313 report dialog over the community-service pop-up', () => {
  it('arrow keys on a reason radio in the report dialog do not change the gallery behind it', async () => {
    render(
      <CommunityServiceDetailModal communityService={service('approved')} onClose={vi.fn()} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Report this listing' }));
    const radio = await screen.findByRole('radio', { name: 'Alcohol sold' });
    expect(movedPastFirst()).toBe(false);

    fireEvent.keyDown(radio, { key: 'ArrowRight', code: 'ArrowRight' });
    fireEvent.keyDown(radio, { key: 'ArrowRight', code: 'ArrowRight' });
    fireEvent.keyDown(radio, { key: 'ArrowLeft', code: 'ArrowLeft' });

    await new Promise((r) => setTimeout(r, 50));
    expect(movedPastFirst()).toBe(false);
  });

  it('Escape in the report dialog does not close the community-service pop-up', async () => {
    const onClose = vi.fn();
    render(
      <CommunityServiceDetailModal communityService={service('approved')} onClose={onClose} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Report this listing' }));
    const radio = await screen.findByRole('radio', { name: 'Alcohol sold' });
    fireEvent.keyDown(radio, { key: 'Escape', code: 'Escape' });
    await new Promise((r) => setTimeout(r, 50));
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Escape and arrows on a report-dialog button (Cancel) leave the pop-up open and its image unchanged', async () => {
    const onClose = vi.fn();
    render(
      <CommunityServiceDetailModal communityService={service('approved')} onClose={onClose} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Report this listing' }));
    const cancel = await screen.findByRole('button', { name: 'Cancel' });
    fireEvent.keyDown(cancel, { key: 'ArrowRight', code: 'ArrowRight' });
    fireEvent.keyDown(cancel, { key: 'Escape', code: 'Escape' });
    await new Promise((r) => setTimeout(r, 50));
    expect(movedPastFirst()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('arrows still flip the gallery when focus is on the pop-up itself', async () => {
    render(
      <CommunityServiceDetailModal communityService={service('approved')} onClose={vi.fn()} />,
    );
    const section = document.querySelector('section[role="dialog"]') as HTMLElement;
    fireEvent.keyDown(section, { key: 'ArrowRight', code: 'ArrowRight' });
    await waitFor(() => expect(movedPastFirst()).toBe(true));
  });

  it.each([
    ['pending', false],
    ['approved', true],
  ])('a %s community service shows the report control: %s', async (status, shown) => {
    render(<CommunityServiceDetailModal communityService={service(status)} onClose={vi.fn()} />);
    await screen
      .findByText('Zakat Foundation', { selector: 'h1, h2, div, span' })
      .catch(() => null);
    expect(screen.queryByRole('button', { name: 'Report this listing' }) !== null).toBe(shown);
  });
});
