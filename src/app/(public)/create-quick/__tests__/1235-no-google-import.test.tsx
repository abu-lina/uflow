// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import QuickCreatePage from '../page';
import ReviewPage from '../review/page';

const push = vi.fn();
let source = 'instagram';

vi.mock('next/navigation', () => ({
  usePathname: () => '/create-quick',
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(`source=${source}`),
}));
vi.mock('@/providers/auth-provider', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}));
// Stable object: the review page re-syncs state whenever formData changes identity.
const formState = { formData: {}, updateFormData: vi.fn(), clearFormData: vi.fn() };
vi.mock('@/providers/form-provider', () => ({
  useFormData: () => formState,
}));
vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({ language: 'en', t: (key: string) => key }),
}));
vi.mock('@/lib/supabase/client', () => ({ supabase: {} }));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/components/layout/HeaderSpacer', () => ({ HeaderSpacer: () => null }));

describe('#1235 Quick Create has no Google import', () => {
  beforeEach(() => vi.clearAllMocks());

  it('criterion 1 (no Google): logged in, /create-quick shows no Google method and no Google Maps API key text', () => {
    render(<QuickCreatePage />);
    expect(screen.queryByText('Google')).toBeNull();
    expect(screen.queryByText(/Google Maps API key not configured/)).toBeNull();
    expect(document.body.textContent).not.toMatch(/google/i);
  });

  it('criterion 1 (Instagram still works): the Instagram method opens the Instagram import', () => {
    render(<QuickCreatePage />);
    fireEvent.click(screen.getByRole('button', { name: /Instagram/ }));
    expect(screen.getByRole('button', { name: /Choose different method/ })).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('criterion 1 (manual create still works): "Create manually instead" goes to the step-by-step form', () => {
    render(<QuickCreatePage />);
    fireEvent.click(screen.getByRole('button', { name: /traditional form/ }));
    expect(push).toHaveBeenCalledWith('/create/basics');
  });

  it('criterion 1 (Instagram still works): the review page keeps the Instagram badge', () => {
    source = 'instagram';
    render(<ReviewPage />);
    expect(screen.getByText('Imported from Instagram')).toBeInTheDocument();
  });

  it('criterion 1 (no Google): the review page never says "Imported from Google", even for source=google', () => {
    source = 'google';
    render(<ReviewPage />);
    expect(screen.queryByText(/Imported from/)).toBeNull();
  });
});
