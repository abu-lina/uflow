// @vitest-environment jsdom
/**
 * #1277 AC10 — admins change a listing's address on the dashboard edit page; refusals from part 1
 * show as a clear message; moderators don't see the control. Layout, states and copy: foreman design
 * brief on #1277 (2026-12-26).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';

import { en } from '@/translations/en';

const h = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: h.toastSuccess, error: vi.fn() } }));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({
    language: 'en',
    t: (key: string, vars?: Record<string, string>) => {
      let v: unknown = en;
      for (const part of key.split('.')) v = (v as Record<string, unknown>)?.[part];
      let s = typeof v === 'string' ? v : key;
      for (const [k, val] of Object.entries(vars ?? {})) s = s.split(`{{${k}}}`).join(val);
      return s;
    },
  }),
}));

import { ListingAddressField } from '@/features/admin/components/ListingAddressField';

const UUID = '11111111-2222-3333-4444-555555555555';

function setup(props: Partial<Parameters<typeof ListingAddressField>[0]> = {}) {
  return render(
    <ListingAddressField
      canEdit
      listingAddress="antep-sofrasi-stuttgart"
      listingType="food"
      providerId={UUID}
      {...props}
    />,
  );
}

function mockFetch(status: number, body: unknown) {
  const fn = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fn);
  return fn;
}

async function submit(value: string) {
  fireEvent.change(screen.getByLabelText('Web address'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Change address' }));
}

async function confirm() {
  const dialog = screen.getByRole('dialog');
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change address' }));
  });
  // The house Modal unmounts after its 300 ms exit animation.
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}

describe('#1277 ListingAddressField', () => {
  beforeEach(() => {
    h.toastSuccess.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('when the server says the caller is not an admin (moderator, owner), there is no control at all', () => {
    const { container } = setup({ canEdit: false });
    expect(container).toBeEmptyDOMElement();
  });

  it('an admin sees the label, the fixed prefix, the input (ltr) and the live link', () => {
    setup();
    const input = screen.getByLabelText('Web address');
    expect(input).toHaveValue('antep-sofrasi-stuttgart');
    expect(input).toHaveAttribute('dir', 'ltr');
    expect(screen.getByText('/p/')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open page' })).toHaveAttribute(
      'href',
      '/p/antep-sofrasi-stuttgart',
    );
  });

  it('a community service shows the /community-services/ prefix', () => {
    setup({ listingType: 'ummah', listingAddress: 'tafel-stuttgart' });
    expect(screen.getByText('/community-services/')).toBeInTheDocument();
  });

  it('a listing without an address shows read-only text and no input', () => {
    setup({ listingAddress: null });
    expect(screen.getByText('Gets a web address when approved.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Web address')).toBeNull();
  });

  it('the button is disabled while the value is empty or unchanged', () => {
    setup();
    const button = screen.getByRole('button', { name: 'Change address' });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Web address'), { target: { value: '' } });
    expect(button).toBeDisabled();
  });

  it('a bad value is refused inline before sending, linked to the input', async () => {
    const fetchSpy = mockFetch(200, {});
    setup();
    await submit('Antep Sofrasi');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Use only lowercase letters, numbers and hyphens (max 100).');
    expect(screen.getByLabelText('Web address').getAttribute('aria-describedby')).toContain(
      alert.id,
    );
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('an inline error scrolls itself into the middle of the view (never left under the sticky Save bar)', async () => {
    const scrolled: { el: Element; opts: unknown }[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, opts?: unknown) {
      scrolled.push({ el: this, opts });
    } as typeof Element.prototype.scrollIntoView;
    try {
      setup();
      await submit('Bad Address');
      const alert = await screen.findByRole('alert');
      await waitFor(() => expect(scrolled.map((s) => s.el)).toContain(alert));
      expect(scrolled.find((s) => s.el === alert)?.opts).toEqual(
        expect.objectContaining({ block: 'center' }),
      );
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('spinner and label share one grid cell: idle label centred, width kept while busy, name kept', async () => {
    let finish: (r: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (finish = r))),
    );
    setup();
    const button = screen.getByRole('button', { name: 'Change address' });
    const spinner = button.querySelector('span[aria-hidden="true"]') as HTMLElement;
    const label = Array.from(button.querySelectorAll('span')).find(
      (el) => el.textContent === 'Change address' && el.children.length === 0,
    ) as HTMLElement;
    // Idle: both in grid-area 1/1 of one inline-grid (no side-by-side offset), spinner hidden.
    expect(spinner.parentElement).toBe(label.parentElement);
    expect(spinner.parentElement?.className).toContain('inline-grid');
    expect(spinner.className).toContain('[grid-area:1/1]');
    expect(label.className).toContain('[grid-area:1/1]');
    expect(spinner.className).toContain('invisible');
    expect(spinner.className).not.toContain('me-2');
    // Busy: spinner shown, label transparent but still the button's accessible name.
    await submit('antep-stuttgart');
    await confirm();
    expect(spinner.className).not.toContain('invisible');
    expect(label.className).toContain('opacity-0');
    expect(screen.getByRole('button', { name: 'Change address' })).toBe(button);
    finish(new Response(JSON.stringify({ data: { listing_address: 'antep-stuttgart' } })));
  });

  it('#1278: after a save it hands the new address to the edit page, so its back links use it', async () => {
    mockFetch(200, { data: { listing_address: 'antep-stuttgart', listing_type: 'food' } });
    const onSaved = vi.fn();
    setup({ onSaved });
    await submit('antep-stuttgart');
    await confirm();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('antep-stuttgart'));
  });

  it('confirm first; on success the toast shows and the field and link show the new address', async () => {
    const fetchSpy = mockFetch(200, {
      data: { listing_address: 'antep-stuttgart', listing_type: 'food' },
    });
    setup();
    await submit('antep-stuttgart');
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent(
      "Change the address to /p/antep-stuttgart? The old address /p/antep-sofrasi-stuttgart will keep working and redirect here. You can't switch back to /p/antep-sofrasi-stuttgart later.",
    );
    expect(fetchSpy).not.toHaveBeenCalled();
    await confirm();
    await waitFor(() => expect(h.toastSuccess).toHaveBeenCalledWith('Address changed'));
    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/admin/listing-address',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ providerId: UUID, listingAddress: 'antep-stuttgart' }),
      }),
    );
    expect(screen.getByLabelText('Web address')).toHaveValue('antep-stuttgart');
    // The button is disabled again (value = current), so focus goes to the input, not lost to <body>.
    expect(screen.getByLabelText('Web address')).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Open page' })).toHaveAttribute(
      'href',
      '/p/antep-stuttgart',
    );
  });

  it('in the confirm text each path is its own left-to-right isolate (no RTL reordering)', async () => {
    mockFetch(200, {});
    setup();
    await submit('antep-stuttgart');
    const isolates = Array.from(screen.getByRole('dialog').querySelectorAll('bdi[dir="ltr"]'));
    expect(isolates.map((b) => b.textContent)).toEqual([
      '/p/antep-stuttgart',
      '/p/antep-sofrasi-stuttgart',
      '/p/antep-sofrasi-stuttgart',
    ]);
  });

  it('Enter in the input opens the confirm step and is default-prevented (no implicit form submit)', () => {
    setup({ variant: 'card' });
    const input = screen.getByLabelText('Web address');
    fireEvent.change(input, { target: { value: 'antep-stuttgart' } });
    const enter = createEvent.keyDown(input, { key: 'Enter' });
    fireEvent(input, enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('opened with Enter, Cancel still returns focus to the button (the brief), not the input', async () => {
    setup({ variant: 'card' });
    const input = screen.getByLabelText('Web address');
    fireEvent.change(input, { target: { value: 'antep-stuttgart' } });
    input.focus();
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Change address' })).toHaveFocus(),
    );
  });

  it('Enter with a bad value keeps focus in the input for the fix', () => {
    setup();
    const input = screen.getByLabelText('Web address');
    fireEvent.change(input, { target: { value: 'Bad Value' } });
    input.focus();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(input).toHaveFocus();
  });

  it('the card goes grey only while the input is read-only (busy), not at rest', () => {
    setup({ variant: 'card' });
    const card = screen.getByLabelText('Web address').closest('.rounded-2xl') as HTMLElement;
    expect(card.className).toContain('has-[input:read-only]:bg-gray-50');
    expect(card.className).not.toContain('has-[:read-only]');
  });

  it('the card variant (provider edit form) keeps a labelled input and the same behaviour', () => {
    setup({ variant: 'card' });
    expect(screen.getByLabelText('Web address')).toHaveValue('antep-sofrasi-stuttgart');
    expect(screen.getByText('/p/')).toBeInTheDocument();
  });

  it('cancel closes the dialog without sending and returns focus to the button', async () => {
    const fetchSpy = mockFetch(200, {});
    setup();
    await submit('antep-stuttgart');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Change address' })).toHaveFocus();
  });

  it.each([
    [409, '23505', 'This address is in use or was used before. Choose another.'],
    [400, '23514', 'Use only lowercase letters, numbers and hyphens (max 100).'],
    [403, '42501', 'Only admins can change the address.'],
    [500, undefined, "Couldn't save the address. Try again."],
  ])('a %i (%s) refusal shows inline and the button works again', async (status, code, text) => {
    mockFetch(status, { error: 'x', code });
    setup();
    await submit('antep-stuttgart');
    await confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByRole('button', { name: 'Change address' })).toBeEnabled();
  });

  it('a network failure shows the generic message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    );
    setup();
    await submit('antep-stuttgart');
    await confirm();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't save the address. Try again.",
    );
  });
});
