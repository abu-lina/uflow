// @vitest-environment jsdom
/** #1173 / #1174: the login window is a real dialog built on the shared Modal. Layout per width is in e2e/issue1173-login-modal.spec.ts. */
import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { Modal } from '@/components/ui/Modal';

const mocks = vi.hoisted(() => ({ signIn: vi.fn() }));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/auth', () => ({ signInWithEmailConfirmation: mocks.signIn }));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ language: 'de', t: (k: string) => k }),
}));
vi.mock('@/components/ui/Logo', () => ({ Logo: () => null }));

import { LoginModal } from '@/features/auth/components/LoginModal';

function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        open login
      </button>
      {open && <LoginModal onClose={() => setOpen(false)} />}
    </>
  );
}

async function openLogin() {
  render(<Opener />);
  const opener = screen.getByRole('button', { name: 'open login' });
  opener.focus();
  fireEvent.click(opener);
  const dialog = await screen.findByRole('dialog');
  return { opener, dialog };
}

function emailInput(dialog: HTMLElement) {
  return dialog.querySelector('input[type="email"]') as HTMLInputElement;
}

async function submit(dialog: HTMLElement) {
  fireEvent.change(emailInput(dialog), { target: { value: 'user@example.com' } });
  fireEvent.change(dialog.querySelector('input[type="password"]') as HTMLInputElement, {
    target: { value: 'secret' },
  });
  fireEvent.submit(dialog.querySelector('form') as HTMLFormElement);
}

beforeEach(() => {
  mocks.signIn.mockReset();
});

describe('when a screen reader reads it, it is announced as a dialog and the page behind is not reachable', () => {
  it('is a modal dialog named by its visible heading', async () => {
    const { dialog } = await openLogin();
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('dialog', { name: 'login.welcomeTitle' })).toBe(dialog);
  });

  it('hides the page behind from assistive technology while open', async () => {
    const { opener } = await openLogin();
    expect(opener.closest('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe('when I open the login window with the keyboard, focus moves into it, Tab and Shift+Tab stay inside, and Esc closes it', () => {
  it('moves focus into the dialog, onto the email field', async () => {
    const { dialog } = await openLogin();
    await waitFor(() => expect(document.activeElement).toBe(emailInput(dialog)));
  });

  it('keeps Tab and Shift+Tab inside the dialog', async () => {
    const { dialog } = await openLogin();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    const buttons = within(dialog).getAllByRole('button');
    const first = emailInput(dialog);
    const last = buttons[buttons.length - 1];
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it('closes on Escape', async () => {
    const { dialog } = await openLogin();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyUp(document.activeElement as Element, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('has a close button with an accessible name', async () => {
    const { dialog } = await openLogin();
    fireEvent.click(within(dialog).getByRole('button', { name: 'common.close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('does not close on a backdrop click, as before', async () => {
    const { dialog } = await openLogin();
    const backdrop = dialog.querySelector('[aria-hidden="true"]') as HTMLElement;
    fireEvent.mouseDown(backdrop);
    fireEvent.click(backdrop);
    expect(screen.getByRole('dialog')).toBe(dialog);
  });
});

describe('when I close it, focus returns to the control that opened it', () => {
  it('gives focus back to the opener after Escape', async () => {
    const { opener, dialog } = await openLogin();
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    fireEvent.keyUp(document.activeElement as Element, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(opener);
  });
});

describe('when I open it over the provider pop-up and press Esc, the provider pop-up stays open', () => {
  function ProviderPopup() {
    const [open, setOpen] = useState(true);
    return (
      <Modal isOpen={open} title="provider" onClose={() => setOpen(false)}>
        <Opener />
      </Modal>
    );
  }

  it('closes only the login window and returns focus inside the provider pop-up', async () => {
    render(<ProviderPopup />);
    const provider = await screen.findByRole('dialog', { name: 'provider' });
    const opener = within(provider).getByRole('button', { name: 'open login' });
    opener.focus();
    fireEvent.click(opener);
    const login = await screen.findByRole('dialog', { name: 'login.welcomeTitle' });
    await waitFor(() => expect(login.contains(document.activeElement)).toBe(true));

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    fireEvent.keyUp(document.activeElement as Element, { key: 'Escape' });

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'login.welcomeTitle' })).toBeNull(),
    );
    expect(screen.getByRole('dialog', { name: 'provider' })).toBe(provider);
    expect(document.activeElement).toBe(opener);
  });
});

describe('when I try wrong credentials or the network fails, I see an error and can retry', () => {
  it('shows the wrong-credentials error inline and the submit button is usable again', async () => {
    mocks.signIn.mockResolvedValue({ data: null, error: { message: 'Invalid login' } });
    const { dialog } = await openLogin();
    await act(() => submit(dialog));
    expect(await within(dialog).findByText('login.invalidCredentials')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'login.loginButton' })).toBeEnabled();
  });

  it('shows an error when the network fails, and a second try signs in and closes the window', async () => {
    mocks.signIn.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    mocks.signIn.mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null });
    const { dialog } = await openLogin();
    await act(() => submit(dialog));
    expect(await within(dialog).findByText('login.unexpectedError')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'login.loginButton' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.signIn).toHaveBeenCalledTimes(2);
  });

  it('disables submit while signing in', async () => {
    mocks.signIn.mockReturnValue(new Promise(() => {}));
    const { dialog } = await openLogin();
    await act(() => submit(dialog));
    expect(within(dialog).getByRole('button', { name: 'login.loginButtonLoading' })).toBeDisabled();
  });
});

describe('a network failure is not reported as wrong credentials (#1173 review)', () => {
  it.each([
    ['the email pre-check could not reach the server', { message: 'NETWORK_ERROR' }],
    [
      'Supabase could not be reached',
      { name: 'AuthRetryableFetchError', message: 'Failed to fetch' },
    ],
  ])('%s: shows the network message, not invalid credentials, and retry works', async (_l, err) => {
    mocks.signIn.mockResolvedValueOnce({ data: null, error: err });
    mocks.signIn.mockResolvedValueOnce({ data: { user: { id: 'u1' } }, error: null });
    const { dialog } = await openLogin();
    await act(() => submit(dialog));
    expect(await within(dialog).findByText('login.networkError')).toBeInTheDocument();
    expect(within(dialog).queryByText('login.invalidCredentials')).toBeNull();

    fireEvent.click(within(dialog).getByRole('button', { name: 'login.loginButton' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('fields help password managers and screen readers (#1173 review)', () => {
  it('email and password fields carry autocomplete hints', async () => {
    const { dialog } = await openLogin();
    expect(emailInput(dialog)).toHaveAttribute('autocomplete', 'email');
    expect(dialog.querySelector('input[type="password"]')).toHaveAttribute(
      'autocomplete',
      'current-password',
    );
  });

  it('the show/hide password toggle has a name that follows its state', async () => {
    const { dialog } = await openLogin();
    fireEvent.click(within(dialog).getByRole('button', { name: 'login.showPassword' }));
    expect(within(dialog).getByRole('button', { name: 'login.hidePassword' })).toBeInTheDocument();
  });
});
