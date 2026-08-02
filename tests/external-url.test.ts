import { describe, expect, it } from 'vitest';

import { getSafeExternalUrl } from '../src/app/companies/external-url';

describe('external company URLs', () => {
  it.each([
    [null, null],
    ['', null],
    ['   ', null],
    ['not a URL', null],
    ['/relative-path', null],
    ['//example.com', null],
    ['javascript:alert(1)', null],
    ['data:text/html,<script>alert(1)</script>', null],
    ['ftp://example.com/file.txt', null],
    ['file:///etc/passwd', null],
    ['https://user:password@example.com', null],
  ])('rejects unsafe or non-navigable value %j', (value, expected) => {
    expect(getSafeExternalUrl(value)).toBe(expected);
  });

  it.each([
    ['https://example.com', 'https://example.com/'],
    ['HTTP://EXAMPLE.COM/path?q=1#section', 'http://example.com/path?q=1#section'],
    [
      '  https://пример.рф/контакты  ',
      'https://xn--e1afmkfd.xn--p1ai/%D0%BA%D0%BE%D0%BD%D1%82%D0%B0%D0%BA%D1%82%D1%8B',
    ],
  ])('normalizes safe absolute URL %j', (value, expected) => {
    expect(getSafeExternalUrl(value)).toBe(expected);
  });
});
