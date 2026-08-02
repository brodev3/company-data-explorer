import type { Pool, PoolClient } from 'pg';

import type { DeduplicatedCompany } from './dedupe';

export interface LoadResult {
  inserted: number;
  existingIdentical: number;
}

interface CompanyRow {
  source_id: string;
  name: string;
  category: string;
  city: string;
  address: string;
  rating: string | null;
  reviews_count: number;
  site: string | null;
  phone: string | null;
}

const insertCompanySql = `
  INSERT INTO public.companies (
    source_id,
    name,
    category,
    city,
    address,
    rating,
    reviews_count,
    site,
    phone,
    source_file,
    source_row
  )
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
  ON CONFLICT (source_id) DO NOTHING
  RETURNING source_id
`;

const findCompanySql = `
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
  WHERE source_id = $1
`;

const comparableFields = [
  'name',
  'category',
  'city',
  'address',
  'rating',
  'reviews_count',
  'site',
  'phone',
] as const;

function valuesMatch(incoming: DeduplicatedCompany, existing: CompanyRow): boolean {
  return comparableFields.every((field) => {
    if (field === 'rating') {
      const existingRating = existing.rating === null ? null : Number(existing.rating);
      return incoming.rating === existingRating;
    }

    return incoming[field] === existing[field];
  });
}

function changedFields(incoming: DeduplicatedCompany, existing: CompanyRow): string[] {
  return comparableFields.filter((field) => {
    if (field === 'rating') {
      const existingRating = existing.rating === null ? null : Number(existing.rating);
      return incoming.rating !== existingRating;
    }

    return incoming[field] !== existing[field];
  });
}

async function rollback(client: PoolClient): Promise<void> {
  try {
    await client.query('ROLLBACK');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[db] rollback failed: ${message}`);
  }
}

export async function loadCompanies(
  pool: Pool,
  companies: DeduplicatedCompany[],
): Promise<LoadResult> {
  const client = await pool.connect();
  let inserted = 0;
  let existingIdentical = 0;

  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('company-data-explorer:companies-import'))",
    );

    for (const company of companies) {
      const insertResult = await client.query<{ source_id: string }>(insertCompanySql, [
        company.id,
        company.name,
        company.category,
        company.city,
        company.address,
        company.rating,
        company.reviews_count,
        company.site,
        company.phone,
        company.sourceFile,
        company.sourceRow,
      ]);

      if (insertResult.rowCount === 1) {
        inserted += 1;
        continue;
      }

      const existingResult = await client.query<CompanyRow>(findCompanySql, [company.id]);
      const existing = existingResult.rows[0];
      if (existing === undefined) {
        throw new Error(`Company ${company.id} disappeared during import`);
      }

      if (valuesMatch(company, existing)) {
        existingIdentical += 1;
        continue;
      }

      throw new Error(
        `Database conflict for ${company.id}: existing row differs in ${changedFields(company, existing).join(', ')}`,
      );
    }

    await client.query('COMMIT');
    return { inserted, existingIdentical };
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}
