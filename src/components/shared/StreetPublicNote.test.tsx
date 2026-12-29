// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { en } from '@/translations/en';

vi.mock('@/providers/LanguageProvider', () => ({
  useLanguage: () => ({
    language: 'en',
    t: (key: string) => (key === 'common.streetPublicNote' ? en.common.streetPublicNote : key),
  }),
}));

import { StreetPublicNote } from './StreetPublicNote';

describe('#1330 AC1: street note next to the street field', () => {
  it('tells the user the street is public and how to show only the city', () => {
    render(<StreetPublicNote />);
    expect(
      screen.getByText(
        'Your street is shown publicly. Leave it out if you only want your city shown.',
      ),
    ).toBeTruthy();
  });
});
