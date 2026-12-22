// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { BookmarkButton } from '@/components/ui/BookmarkButton';

// #1194: Save on the phone provider page was a div with onClick. jsdom does not turn Enter/Space
// into a click, so the real key presses are covered in e2e/issue1194-bookmark-button-keyboard.spec.ts.
describe('BookmarkButton', () => {
  it('is reached with Tab and announced as a button named Save/Saved in the UI language', () => {
    const { rerender } = render(
      <BookmarkButton saveText="Speichern" savedText="Gespeichert" state="idle" />,
    );
    const save = screen.getByRole('button', { name: 'Speichern' });
    expect(save.tabIndex).toBe(0);
    save.focus();
    expect(save).toHaveFocus();

    rerender(<BookmarkButton saveText="Speichern" savedText="Gespeichert" state="saved" />);
    expect(screen.getByRole('button', { name: 'Gespeichert' })).toHaveFocus();
  });

  it('does what a tap does when activated', () => {
    const onClick = vi.fn();
    render(<BookmarkButton state="idle" onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('while loading it keeps focus, is aria-disabled and ignores activation', () => {
    const onClick = vi.fn();
    const { rerender } = render(<BookmarkButton state="idle" onClick={onClick} />);
    screen.getByRole('button').focus();

    rerender(<BookmarkButton state="loading" onClick={onClick} />);
    const button = screen.getByRole('button');
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('keeps a Save/Saved name while the barik and loading transitions show', () => {
    const { rerender } = render(
      <BookmarkButton saveText="Speichern" savedText="Gespeichert" state="barik" />,
    );
    expect(screen.getByRole('button', { name: 'Gespeichert' })).toBeInTheDocument();

    rerender(<BookmarkButton saveText="Speichern" savedText="Gespeichert" state="loading" />);
    expect(screen.getByRole('button', { name: 'Speichern' })).toBeInTheDocument();
  });

  it('has no button nested inside it in the barik state', () => {
    render(<BookmarkButton state="barik" />);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
