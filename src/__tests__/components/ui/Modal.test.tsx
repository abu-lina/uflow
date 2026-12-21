// @vitest-environment jsdom
import React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { Modal } from '@/components/ui/Modal';

// Helper: renders a Modal with a triggering button tracking focus
function renderModal(props: Partial<React.ComponentProps<typeof Modal>> = {}) {
  const onClose = vi.fn();
  return {
    onClose,
    ...render(
      <div>
        <button data-testid="trigger">Open</button>
        <Modal isOpen={true} onClose={onClose} title="Test modal" {...props}>
          <button data-testid="inside-btn-1">First</button>
          <button data-testid="inside-btn-2">Last</button>
        </Modal>
      </div>,
    ),
  };
}

describe('Modal — Gap 7: aria-labelledby wiring', () => {
  it('dialog has aria-labelledby pointing to an element containing the title', () => {
    renderModal({ title: 'My Dialog' });
    const dialog = screen.getByRole('dialog');
    const labelId = dialog.getAttribute('aria-labelledby');
    expect(labelId).toBeTruthy();
    const labelEl = document.getElementById(labelId!);
    expect(labelEl).not.toBeNull();
    expect(labelEl!.textContent).toBe('My Dialog');
  });

  it('dialog has no aria-labelledby when title is not provided', () => {
    render(
      <Modal isOpen={true} onClose={vi.fn()}>
        <button>inside</button>
      </Modal>,
    );
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-labelledby')).toBeNull();
  });
});

describe('Modal — Gap 4: Escape key scoping', () => {
  it('calls onClose on Escape keyup when focus is inside modal', () => {
    const { onClose } = renderModal();
    const btn = screen.getByTestId('inside-btn-1');
    btn.focus();
    fireEvent.keyUp(btn, { key: 'Escape', bubbles: true });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does NOT call onClose on Escape keyup when target is outside modal', () => {
    const { onClose } = renderModal();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    fireEvent.keyUp(outside, { key: 'Escape', bubbles: true });
    expect(onClose).not.toHaveBeenCalled();
    document.body.removeChild(outside);
  });

  it('[pre-fix FAILS] keydown fires on auto-repeat — keyup must be used instead', () => {
    // This test documents that the listener is on keyup, not keydown
    const { onClose } = renderModal();
    const btn = screen.getByTestId('inside-btn-1');
    btn.focus();
    // keyup fires once per key release — should call onClose once
    fireEvent.keyUp(btn, { key: 'Escape', bubbles: true });
    fireEvent.keyUp(btn, { key: 'Escape', bubbles: true });
    // (If called twice, that would be expected for two separate key releases,
    // but auto-repeat keydown would fire many times for single hold)
    expect(onClose).toHaveBeenCalledTimes(2); // two separate releases = two calls
  });
});

describe('Modal — Gap 5: drag-close prevention', () => {
  it('does NOT close when mousedown is inside content but click fires on backdrop', () => {
    const { onClose } = renderModal();
    const dialog = screen.getByRole('dialog');
    const insideBtn = screen.getByTestId('inside-btn-1');
    // Mousedown on content, then click on backdrop (parent)
    fireEvent.mouseDown(insideBtn);
    fireEvent.click(dialog); // backdrop-level click
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes when both mousedown and click are on the backdrop', () => {
    const { onClose } = renderModal();
    // The backdrop is the div with aria-hidden inside the dialog element
    const dialog = screen.getByRole('dialog');
    const backdrop = dialog.querySelector('[aria-hidden="true"]') as Element;
    expect(backdrop).not.toBeNull();
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Modal — Gap 9: z-index layering', () => {
  it('modal content has higher stacking order than backdrop', () => {
    renderModal();
    const backdrop = document.querySelector('[aria-hidden="true"]') as HTMLElement;
    const content = document.querySelector('[data-testid="modal-content"]') as HTMLElement;
    // Both exist
    expect(backdrop).not.toBeNull();
    expect(content).not.toBeNull();
    // Compute z-index values from class names — backdrop should be z-0 (or absent), content z-10
    const backdropClass = backdrop.className;
    const contentClass = content.className;
    // Content must NOT have the same z-index as the backdrop collision point
    expect(contentClass).toContain('z-10');
    expect(backdropClass).not.toContain('z-[999999]');
  });
});

describe('Modal — Gap 3: aria-hidden on background', () => {
  it('sets aria-hidden on body siblings while open', () => {
    // Add a sibling to body to test
    const sibling = document.createElement('div');
    sibling.id = 'bg-sibling';
    document.body.appendChild(sibling);

    renderModal();
    expect(sibling.getAttribute('aria-hidden')).toBe('true');

    document.body.removeChild(sibling);
  });
});

describe('Modal — Gap 1+2: focus trap and restoration', () => {
  it('sets initial focus inside the modal on open', () => {
    renderModal();
    const firstBtn = screen.getByTestId('inside-btn-1');
    expect(document.activeElement).toBe(firstBtn);
  });
});

describe('Modal — Gap 8: exit animation / delayed unmount', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders children while isOpen is true', () => {
    renderModal({ isOpen: true });
    expect(screen.getByTestId('inside-btn-1')).toBeInTheDocument();
  });

  it('when parent mounts isOpen=true and unmounts, cleanup runs without error', () => {
    const { unmount } = renderModal({ isOpen: true });
    expect(() => unmount()).not.toThrow();
  });
});

// Guards for #1152: a modal that mounts closed and opens later renders its dialog one render after isOpen flips.
describe('Modal — opening after mount (focus trap and background must start with the content)', () => {
  const Harness = ({ open, extra }: { open: boolean; extra?: React.ReactNode }) => (
    <div>
      <button data-testid="trigger">Open</button>
      <Modal isOpen={open} title="Later" onClose={() => {}}>
        <button data-testid="inside">Inside</button>
      </Modal>
      {extra}
    </div>
  );

  it('moves focus into the dialog and hides the background after rendering closed, then open', async () => {
    const sibling = document.createElement('div');
    document.body.appendChild(sibling);
    const { rerender } = render(<Harness open={false} />);
    const trigger = screen.getByTestId('trigger');
    trigger.focus();
    rerender(<Harness open={true} />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('inside')));
    expect(sibling.getAttribute('aria-hidden')).toBe('true');
    sibling.remove();
  });

  it('restores the background and the focus when it closes again', async () => {
    const sibling = document.createElement('div');
    document.body.appendChild(sibling);
    const { rerender } = render(<Harness open={false} />);
    const trigger = screen.getByTestId('trigger');
    trigger.focus();
    rerender(<Harness open={true} />);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('inside')));
    rerender(<Harness open={false} />);
    expect(sibling.hasAttribute('aria-hidden')).toBe(false);
    expect(document.activeElement).toBe(trigger);
    sibling.remove();
  });

  it('restores the background when it unmounts while open', async () => {
    const sibling = document.createElement('div');
    document.body.appendChild(sibling);
    const { rerender, unmount } = render(<Harness open={false} />);
    rerender(<Harness open={true} />);
    await waitFor(() => expect(sibling.getAttribute('aria-hidden')).toBe('true'));
    unmount();
    expect(sibling.hasAttribute('aria-hidden')).toBe(false);
    sibling.remove();
  });

  it.each([
    ['outer then inner', 'outer-first'],
    ['inner then outer', 'inner-first'],
  ])('nested modals opened after mount leave nothing hidden when closed %s', async (_n, order) => {
    const sibling = document.createElement('div');
    document.body.appendChild(sibling);
    const Stack = ({ outer, inner }: { outer: boolean; inner: boolean }) => (
      <div>
        <Modal isOpen={outer} title="Outer" onClose={() => {}}>
          <button>outer-btn</button>
          <Modal isOpen={inner} title="Inner" onClose={() => {}}>
            <button>inner-btn</button>
          </Modal>
        </Modal>
      </div>
    );
    const { rerender } = render(<Stack inner={false} outer={false} />);
    rerender(<Stack inner={false} outer />);
    await waitFor(() => expect(sibling.getAttribute('aria-hidden')).toBe('true'));
    rerender(<Stack inner outer />);
    await waitFor(() => expect(screen.getByText('inner-btn')).toBeInTheDocument());
    if (order === 'outer-first') {
      rerender(<Stack inner outer={false} />);
      rerender(<Stack inner={false} outer={false} />);
    } else {
      rerender(<Stack inner={false} outer />);
      expect(sibling.getAttribute('aria-hidden')).toBe('true');
      rerender(<Stack inner={false} outer={false} />);
    }
    expect(sibling.hasAttribute('aria-hidden')).toBe(false);
    sibling.remove();
  });

  it('gives the dialog tabindex -1 so a modal without a focusable child can still take focus', async () => {
    const { rerender } = render(
      <Modal isOpen={false} title="Plain" onClose={() => {}}>
        <p>Just text</p>
      </Modal>,
    );
    rerender(
      <Modal isOpen title="Plain" onClose={() => {}}>
        <p>Just text</p>
      </Modal>,
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('tabindex', '-1');
    await waitFor(() => expect(document.activeElement).toBe(dialog));
  });
});

describe('Modal — Escape keydown', () => {
  const press = (target: Element) => fireEvent.keyDown(target, { key: 'Escape' });

  it('is stopped inside an open dialog, so a page-level handler never sees it, and not outside', () => {
    const pageHandler = vi.fn();
    window.addEventListener('keydown', pageHandler);
    try {
      renderModal();
      press(screen.getByTestId('inside-btn-1'));
      expect(pageHandler).not.toHaveBeenCalled();
      press(screen.getByTestId('trigger'));
      expect(pageHandler).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', pageHandler);
    }
  });

  it('is NOT swallowed once the modal is closing, so a quick second Escape reaches the page behind it', async () => {
    const pageHandler = vi.fn();
    window.addEventListener('keydown', pageHandler);
    try {
      const { rerender } = renderModal();
      const inside = screen.getByTestId('inside-btn-1');
      rerender(
        <div>
          <button data-testid="trigger">Open</button>
          <Modal isOpen={false} title="Test modal" onClose={() => {}}>
            <button data-testid="inside-btn-1">First</button>
            <button data-testid="inside-btn-2">Last</button>
          </Modal>
        </div>,
      );
      // The dialog is still in the DOM for its 300ms exit; the keydown target is still inside it.
      expect(screen.queryByTestId('inside-btn-1')).toBeInTheDocument();
      press(screen.getByTestId('inside-btn-1') ?? inside);
      expect(pageHandler).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', pageHandler);
    }
  });
});

describe('Modal — content box and backdrop options (#1173)', () => {
  const DEFAULT_BOX = [
    'hide-scrollbar',
    'relative',
    'z-10',
    'mx-auto',
    'max-h-[90vh]',
    'w-full',
    'max-w-[1200px]',
    'overflow-y-auto',
  ];

  it('default callers keep the centred 90vh scrolling box', () => {
    renderModal();
    const box = screen.getByTestId('modal-content');
    expect(box.className.split(/\s+/).filter(Boolean).sort()).toEqual([...DEFAULT_BOX].sort());
  });

  it('contentClassName replaces the default box, so the caller decides size and scrolling', () => {
    renderModal({ contentClassName: 'relative z-10 h-dvh md:h-auto' });
    const box = screen.getByTestId('modal-content');
    expect(box.className).toBe('relative z-10 h-dvh md:h-auto');
  });

  it('a backdrop click closes by default', () => {
    const { onClose } = renderModal();
    const backdrop = screen
      .getByRole('dialog')
      .querySelector('[aria-hidden="true"]') as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closeOnBackdropClick={false} ignores backdrop clicks but still closes on Escape', () => {
    const { onClose } = renderModal({ closeOnBackdropClick: false });
    const backdrop = screen
      .getByRole('dialog')
      .querySelector('[aria-hidden="true"]') as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyUp(screen.getByTestId('inside-btn-1'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
