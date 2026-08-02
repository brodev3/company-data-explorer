export type CompaniesSearchParams = Record<string, string | string[] | undefined>;

export interface CompaniesSearchQuery {
  name: string;
  city: string;
  page: number;
}

export const COMPANY_PAGE_SIZE = 50;
export const COMPANY_FILTER_MAX_LENGTH = 100;

const MAX_PAGE = 10_000;

function getFirstValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

function normalizeFilter(value: string | string[] | undefined): string {
  return getFirstValue(value).trim().slice(0, COMPANY_FILTER_MAX_LENGTH);
}

function normalizePage(value: string | string[] | undefined): number {
  const rawValue = getFirstValue(value);
  if (!/^[1-9]\d*$/.test(rawValue)) {
    return 1;
  }

  const page = Number(rawValue);
  return Number.isSafeInteger(page) && page <= MAX_PAGE ? page : 1;
}

export function parseCompaniesSearchParams(params: CompaniesSearchParams): CompaniesSearchQuery {
  return {
    name: normalizeFilter(params.name),
    city: normalizeFilter(params.city),
    page: normalizePage(params.page),
  };
}

export function buildCompaniesHref(
  query: Pick<CompaniesSearchQuery, 'name' | 'city'>,
  page: number,
): string {
  const params = new URLSearchParams();

  if (query.name) {
    params.set('name', query.name);
  }

  if (query.city) {
    params.set('city', query.city);
  }

  if (page > 1) {
    params.set('page', String(page));
  }

  const search = params.toString();
  return search ? `/companies?${search}` : '/companies';
}
