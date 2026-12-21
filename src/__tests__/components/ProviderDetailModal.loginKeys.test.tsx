// @vitest-environment jsdom
/** #1173 round 3: arrow keys typed in the login window must not flip the provider pop-up's gallery behind it. */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';

import { render } from '../utils/test-utils';
import { mockProviders } from '../mocks/providerData';
import { ProviderDetailModal } from '@/features/providers/pages/ProviderDetailModal';
import { LoginModal } from '@/features/auth/components/LoginModal';

const provider = mockProviders[0]; // Bilal Moschee, several images

// The "previous image" arrow only exists once the gallery has moved past the first image.
const movedPastFirst = () =>
  screen.queryAllByRole('button', { name: /previous image|vorheriges bild/i, hidden: true })
    .length > 0;

describe('arrow keys in the login window over the provider pop-up', () => {
  // Two rights and one left: the gallery would end on image 2 if the keys leaked through.
  it('ArrowLeft/ArrowRight in the login password field do not change the gallery and are not default-prevented', async () => {
    render(
      <>
        <ProviderDetailModal provider={provider} onClose={vi.fn()} />
        <LoginModal onClose={vi.fn()} />
      </>,
    );
    const password = await waitFor(() => {
      const el = document.querySelector('input[type="password"]');
      if (!el) throw new Error('login window not rendered');
      return el as HTMLInputElement;
    });
    expect(movedPastFirst()).toBe(false);

    expect(fireEvent.keyDown(password, { key: 'ArrowRight', code: 'ArrowRight' })).toBe(true);
    expect(fireEvent.keyDown(password, { key: 'ArrowRight', code: 'ArrowRight' })).toBe(true);
    expect(fireEvent.keyDown(password, { key: 'ArrowLeft', code: 'ArrowLeft' })).toBe(true);

    await new Promise((r) => setTimeout(r, 50));
    expect(movedPastFirst()).toBe(false);
  });

  it('arrows still flip the gallery when focus is on the provider pop-up itself', async () => {
    render(<ProviderDetailModal provider={provider} onClose={vi.fn()} />);
    const section = document.querySelector('section[role="dialog"]') as HTMLElement;
    fireEvent.keyDown(section, { key: 'ArrowRight', code: 'ArrowRight' });
    await waitFor(() => expect(movedPastFirst()).toBe(true));
  });
});
