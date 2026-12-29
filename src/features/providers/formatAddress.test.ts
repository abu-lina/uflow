import { describe, it, expect } from 'vitest';
import { formatAddress } from './formatAddress';

describe('formatAddress (the ProviderCard rule, one place)', () => {
  it('joins the parts it has, and needs a city for any address at all', () => {
    expect(formatAddress('Hauptstr. 1', '10115', 'Berlin')).toBe('Hauptstr. 1, 10115 Berlin');
    expect(formatAddress('Hauptstr. 1', null, 'Berlin')).toBe('Hauptstr. 1, Berlin');
    expect(formatAddress(null, '10115', 'Berlin')).toBe('10115 Berlin');
    expect(formatAddress(null, null, 'Berlin')).toBe('Berlin');
  });

  it('is empty without a city, even with a street', () => {
    expect(formatAddress('Hauptstr. 1', '10115', null)).toBe('');
    expect(formatAddress('Hauptstr. 1', null, undefined)).toBe('');
    expect(formatAddress()).toBe('');
  });
});
