import type { Pool, PoolClient } from 'pg';

import {
  classifyReviewRecords,
  type ClassifiedReviewRecord,
  type ExistingCompany,
} from './classify';
import type { ParsedReviewRecord } from './parse';

export interface ReviewLoadResult {
  rowsRead: number;
  acceptedRows: number;
  duplicateRows: number;
  quarantinedRows: number;
  blankRows: number;
  companiesInserted: number;
  issueCounts: Record<string, number>;
  warningCounts: Record<string, number>;
  committed: boolean;
}

interface ExistingCompanyRow {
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

const existingCompaniesSql = `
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
  WHERE source_id = ANY($1::text[])
`;

const insertReviewRecordSql = `
  INSERT INTO public.review_records (
    source_file,
    source_row,
    raw_record,
    source_id,
    name,
    category,
    city,
    address,
    rating_raw,
    reviews_count_raw,
    site,
    phone,
    parsed_rating,
    parsed_reviews_count,
    import_status,
    classification_reason,
    issues,
    warnings,
    duplicate_of_row,
    conflicting_fields
  )
  VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
    $11, $12, $13, $14, $15, $16, $17, $18, $19, $20
  )
`;

const promoteAcceptedRowsSql = `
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
  SELECT
    btrim(source_id),
    btrim(name),
    btrim(category),
    btrim(city),
    btrim(address),
    parsed_rating,
    parsed_reviews_count,
    NULLIF(btrim(site), ''),
    NULLIF(btrim(phone), ''),
    source_file,
    source_row
  FROM public.review_records
  WHERE import_status = 'accepted'
  ORDER BY source_row
  ON CONFLICT (source_id) DO NOTHING
  RETURNING source_id
`;

function mapExistingCompany(row: ExistingCompanyRow): ExistingCompany {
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

function countValues(values: readonly string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  return Object.fromEntries(
    [...counts.entries()].sort(([left], [right]) => left.localeCompare(right)),
  );
}

async function insertReviewRecord(
  client: PoolClient,
  sourceFile: string,
  record: ClassifiedReviewRecord,
): Promise<void> {
  await client.query(insertReviewRecordSql, [
    sourceFile,
    record.sourceRow,
    record.rawRecord,
    record.sourceId,
    record.name,
    record.category,
    record.city,
    record.address,
    record.ratingRaw,
    record.reviewsCountRaw,
    record.site,
    record.phone,
    record.parsedRating,
    record.parsedReviewsCount,
    record.importStatus,
    record.classificationReason,
    record.issues,
    record.warnings,
    record.duplicateOfRow,
    record.conflictingFields,
  ]);
}

async function rollback(client: PoolClient): Promise<void> {
  try {
    await client.query('ROLLBACK');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[db] review import rollback failed: ${message}`);
  }
}

export async function loadReviewImport(
  pool: Pool,
  records: readonly ParsedReviewRecord[],
  sourceFile: string,
): Promise<ReviewLoadResult> {
  if (sourceFile.trim() === '') {
    throw new Error('Review import source file must not be blank');
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('company-data-explorer:companies-import'))",
    );
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('company-data-explorer:review-import'))",
    );

    const companyCountResult = await client.query<{ count: number }>(
      'SELECT COUNT(*)::integer AS count FROM public.companies',
    );
    if ((companyCountResult.rows[0]?.count ?? 0) === 0) {
      throw new Error('companies is empty; run npm run import:pages before importing review.csv');
    }

    const sourceIds = [
      ...new Set(
        records
          .map((record) => record.sourceId.trim())
          .filter((sourceId) => /^c_\d{6}$/.test(sourceId)),
      ),
    ];
    const [existingResult, cityResult] = await Promise.all([
      client.query<ExistingCompanyRow>(existingCompaniesSql, [sourceIds]),
      client.query<{ city: string }>(`
        SELECT DISTINCT city
        FROM public.companies
        WHERE source_file LIKE 'page\\_%' ESCAPE '\\'
      `),
    ]);

    const classifiedRecords = classifyReviewRecords(records, {
      existingCompanies: existingResult.rows.map(mapExistingCompany),
      primaryCities: cityResult.rows.map((row) => row.city),
    });

    await client.query('TRUNCATE TABLE public.review_records RESTART IDENTITY');
    for (const record of classifiedRecords) {
      await insertReviewRecord(client, sourceFile, record);
    }

    const acceptedRows = classifiedRecords.filter(
      (record) => record.importStatus === 'accepted',
    ).length;
    const promotionResult = await client.query<{ source_id: string }>(promoteAcceptedRowsSql);
    const companiesInserted = promotionResult.rowCount ?? 0;
    if (companiesInserted !== acceptedRows) {
      throw new Error(
        `Review promotion conflict: expected ${acceptedRows} inserts, inserted ${companiesInserted}`,
      );
    }

    const result: ReviewLoadResult = {
      rowsRead: classifiedRecords.length,
      acceptedRows,
      duplicateRows: classifiedRecords.filter((record) => record.importStatus === 'duplicate')
        .length,
      quarantinedRows: classifiedRecords.filter((record) => record.importStatus === 'quarantined')
        .length,
      blankRows: classifiedRecords.filter((record) => record.importStatus === 'blank').length,
      companiesInserted,
      issueCounts: countValues(classifiedRecords.flatMap((record) => record.issues)),
      warningCounts: countValues(classifiedRecords.flatMap((record) => record.warnings)),
      committed: true,
    };

    const classifiedTotal =
      result.acceptedRows + result.duplicateRows + result.quarantinedRows + result.blankRows;
    if (classifiedTotal !== result.rowsRead) {
      throw new Error(
        `Review classification invariant failed: ${classifiedTotal} != ${result.rowsRead}`,
      );
    }

    await client.query('COMMIT');
    return result;
  } catch (error) {
    await rollback(client);
    throw error;
  } finally {
    client.release();
  }
}
