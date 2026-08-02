import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const databaseMocks = vi.hoisted(() => ({
  listCompanyCities: vi.fn(),
  listCompanyPage: vi.fn(),
}));

vi.mock('../src/db/companies', () => databaseMocks);

import CompaniesError from '../src/app/companies/error';
import CompaniesPage from '../src/app/companies/page';

describe('companies error handling', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lets data-loading failures reach the App Router error boundary', async () => {
    const databaseError = new Error('postgres://user:secret@db/internal');
    databaseMocks.listCompanyPage.mockRejectedValue(databaseError);
    databaseMocks.listCompanyCities.mockResolvedValue([]);

    await expect(CompaniesPage({ searchParams: Promise.resolve({}) })).rejects.toBe(databaseError);
  });

  it('renders a generic fallback without exposing the original error', () => {
    const sensitiveMessage = 'postgres://user:secret@db/internal';
    const markup = renderToStaticMarkup(
      createElement(CompaniesError, {
        error: new Error(sensitiveMessage),
        unstable_retry: vi.fn(),
      }),
    );

    expect(markup).toContain('Не удалось загрузить компании');
    expect(markup).toContain('Повторить');
    expect(markup).not.toContain(sensitiveMessage);
    expect(markup).not.toContain('secret');
  });
});
