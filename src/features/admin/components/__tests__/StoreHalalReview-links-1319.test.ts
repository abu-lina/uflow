// #1319: contact links in the not-checked banner take owner-written values.
import { describe, it, expect } from 'vitest';

import { mailtoAddress, telNumber } from '../StoreHalalReview';

describe('contact link values (#1319)', () => {
  it('a plain address stays readable for mail apps', () => {
    expect(mailtoAddress('shop@example.com')).toBe('shop@example.com');
  });

  it('an address cannot add cc, bcc, body or another recipient', () => {
    const href = mailtoAddress('owner@x.de?bcc=attacker@evil.tld&body=hi,other@x.de');
    expect(href).not.toMatch(/[?&,]/);
    expect(decodeURIComponent(href)).toBe('owner@x.de?bcc=attacker@evil.tld&body=hi,other@x.de');
  });

  it('a phone number keeps only digits and a leading +', () => {
    expect(telNumber('+49 (30) 123-4567')).toBe('+49301234567');
    expect(telNumber('030 123 4567')).toBe('0301234567');
    expect(telNumber('+49 30?x=1')).toBe('+49301');
  });

  it('drops the (0) written after a country code', () => {
    expect(telNumber('+49 (0)30 1234567')).toBe('+49301234567');
    expect(telNumber('+49(0)30-123')).toBe('+4930123');
  });
});
