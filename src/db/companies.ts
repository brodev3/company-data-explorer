import type { Pool } from 'pg';

import { pool } from './client';

export interface CompanyListItem {
  sourceId: string;
  name: string;
  category: string;
  city: string;
  address: string;
  rating: number | null;
  reviewsCount: number;
  site: string | null;
  phone: string | null;
}

export interface CompanyListFilters {
  name?: string;
  city?: string;
  page?: number;
  pageSize?: number;
}

export interface CompanyListPage {
  items: CompanyListItem[];
  page: number;
  pageSize: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean;
}

interface CompanyRow {
  source_id: string;
  name: string;
  category: string;
  city: string;
  address: string;
  rating: string | number | null;
  reviews_count: number;
  site: string | null;
  phone: string | null;
}

type Queryable = Pick<Pool, 'query'>;

const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const MAX_PAGE = 10_000;

function normalizePage(page: number | undefined): number {
  if (page === undefined || !Number.isSafeInteger(page) || page < 1 || page > MAX_PAGE) {
    return 1;
  }

  return page;
}

function normalizePageSize(pageSize: number | undefined): number {
  if (pageSize === undefined || !Number.isFinite(pageSize)) {
    return DEFAULT_PAGE_SIZE;
  }

  return Math.min(Math.max(Math.trunc(pageSize), 1), MAX_PAGE_SIZE);
}

function escapeLikeLiteral(value: string): string {
  return value.replace(/[!%_]/g, '!$&');
}

function mapCompanyRow(row: CompanyRow): CompanyListItem {
  return {
    sourceId: row.source_id,
    name: row.name,
    category: row.category,
    city: row.city,
    address: row.address,
    rating: row.rating === null ? null : Number(row.rating),
    reviewsCount: row.reviews_count,
    site: row.site,
    phone: row.phone,
  };
}

export async function listCompanyPage(
  filters: CompanyListFilters = {},
  database: Queryable = pool,
): Promise<CompanyListPage> {
  const conditions: string[] = [];
  const values: Array<string | number> = [];

  if (filters.name?.trim()) {
    values.push(`%${escapeLikeLiteral(filters.name.trim())}%`);
    conditions.push(`name ILIKE $${values.length} ESCAPE '!'`);
  }

  if (filters.city?.trim()) {
    values.push(filters.city.trim());
    conditions.push(`city = $${values.length}`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const page = normalizePage(filters.page);
  const pageSize = normalizePageSize(filters.pageSize);
  const offset = (page - 1) * pageSize;
  values.push(pageSize + 1);
  const limitParameter = values.length;
  values.push(offset);
  const offsetParameter = values.length;

  const result = await database.query<CompanyRow>(
    `
      SELECT
        source_id,
        name,
        category,
        city,
        address,
        rating,
        reviews_count,
        site,
        phone
      FROM public.companies
      ${whereClause}
      ORDER BY name ASC, source_id ASC
      LIMIT $${limitParameter}
      OFFSET $${offsetParameter}
    `,
    values,
  );

  const hasNextPage = result.rows.length > pageSize;

  return {
    items: result.rows.slice(0, pageSize).map(mapCompanyRow),
    page,
    pageSize,
    hasPreviousPage: page > 1,
    hasNextPage,
  };
}

export async function listCompanyCities(): Promise<string[]> {
  const result = await pool.query<{ city: string }>(
    `
      SELECT DISTINCT city
      FROM public.companies
      ORDER BY city ASC
    `,
  );

  return result.rows.map((row) => row.city);
}
