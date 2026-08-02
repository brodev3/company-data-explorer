import { describe, expect, it } from 'vitest';

import {
  buildCompaniesHref,
  COMPANY_FILTER_MAX_LENGTH,
  parseCompaniesSearchParams,
} from '../src/app/companies/search-params';

describe('company catalogue search params', () => {
  it('uses safe defaults for an empty query', () => {
    expect(parseCompaniesSearchParams({})).toEqual({
      name: '',
      city: '',
      page: 1,
    });
  });

  it('trims filters and uses the first value of repeated parameters', () => {
    expect(
      parseCompaniesSearchParams({
        name: ['  Альфа  ', 'ignored'],
        city: ['  Москва  ', 'ignored'],
        page: ['2', '3'],
      }),
    ).toEqual({
      name: 'Альфа',
      city: 'Москва',
      page: 2,
    });
  });

  it('bounds text filters before they reach PostgreSQL', () => {
    const longFilter = 'x'.repeat(COMPANY_FILTER_MAX_LENGTH + 25);
    const result = parseCompaniesSearchParams({ name: longFilter, city: longFilter });

    expect(result.name).toHaveLength(COMPANY_FILTER_MAX_LENGTH);
    expect(result.city).toHaveLength(COMPANY_FILTER_MAX_LENGTH);
  });

  it.each(['0', '-1', '1.5', '01', 'abc', '10001', '9007199254740992'])(
    'normalizes invalid page %s to the first page',
    (page) => {
      expect(parseCompaniesSearchParams({ page }).page).toBe(1);
    },
  );

  it('builds pagination links without dropping active filters', () => {
    const href = buildCompaniesHref(
      {
        name: 'Альфа & партнёры',
        city: 'Санкт-Петербург',
      },
      2,
    );
    const url = new URL(href, 'http://localhost');

    expect(url.pathname).toBe('/companies');
    expect(url.searchParams.get('name')).toBe('Альфа & партнёры');
    expect(url.searchParams.get('city')).toBe('Санкт-Петербург');
    expect(url.searchParams.get('page')).toBe('2');
  });

  it('omits defaults from a first-page link', () => {
    expect(buildCompaniesHref({ name: '', city: '' }, 1)).toBe('/companies');
    expect(buildCompaniesHref({ name: 'Альфа', city: '' }, 1)).toBe(
      '/companies?name=%D0%90%D0%BB%D1%8C%D1%84%D0%B0',
    );
  });
});
