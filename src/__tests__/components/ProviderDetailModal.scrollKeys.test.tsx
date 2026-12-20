// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createPortal } from 'react-dom';
import { screen, fireEvent } from '@testing-library/react';
import { render } from '../utils/test-utils';
import { ProviderDetailModal } from '@/features/providers/pages/ProviderDetailModal';
import { mockProviders } from '../mocks/providerData';

// #1172: scroll keys pressed in the card scroll the right column. Keys from portal dialogs
// (admin menus, delete confirmations) bubble through the React tree into the card and must
// be left alone.
function AdminDialogInPortal() {
  return createPortal(
    <div aria-modal="true" role="dialog">
      <input aria-label="Reason" />
    </div>,
    document.body,
  );
}

async function renderModal() {
  render(
    <ProviderDetailModal
      customActionButtons={<AdminDialogInPortal />}
      provider={mockProviders[0]}
      onClose={vi.fn()}
    />,
  );
  const column = await screen.findByRole('region', { name: 'Details' });
  const scrollTo = vi.fn();
  column.scrollTo = scrollTo;
  return { column, scrollTo };
}

function setScrollable(column: HTMLElement, scrollHeight: number, clientHeight: number) {
  Object.defineProperty(column, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(column, 'clientHeight', { configurable: true, value: clientHeight });
}

describe('ProviderDetailModal scroll keys (#1172)', () => {
  beforeEach(() => {
    localStorage.setItem('preferred-language', 'de');
  });

  it('a key typed in an input inside a portal dialog does not scroll the column and is not default-prevented', async () => {
    const { column, scrollTo } = await renderModal();
    setScrollable(column, 2000, 500);
    const input = screen.getByRole('textbox', { name: 'Reason', hidden: true });

    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown']) {
      // fireEvent returns false when the event was default-prevented.
      expect(fireEvent.keyDown(input, { key })).toBe(true);
    }
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('a key pressed in the left column scrolls the right column', async () => {
    const { column, scrollTo } = await renderModal();
    setScrollable(column, 2000, 500);

    expect(fireEvent.keyDown(screen.getByTestId('image-container'), { key: 'PageDown' })).toBe(
      false,
    );
    expect(scrollTo).toHaveBeenCalledWith({ top: 450 });
  });

  it('when the column cannot scroll, the key is not default-prevented', async () => {
    const { column, scrollTo } = await renderModal();
    setScrollable(column, 500, 500);

    expect(fireEvent.keyDown(screen.getByTestId('image-container'), { key: 'PageDown' })).toBe(
      true,
    );
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
