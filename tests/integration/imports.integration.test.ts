import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { DeduplicatedCompany } from '../../src/import/pages/dedupe';
import { loadCompanies } from '../../src/import/pages/load';
import { loadReviewImport } from '../../src/import/review/load';
import { parseReviewCsv } from '../../src/import/review/parse';
import { createIntegrationDatabase, type IntegrationDatabase } from './database';

const header = 'id,name,category,city,address,rating,reviews_count,site,phone';
const existingCsvRow =
  'c_000001,Primary,Restaurant,Moscow,Main street 1,4.5,10,https://primary.example,+79991234567';

function parseRows(...rows: string[]) {
  return parseReviewCsv([header, ...rows].join('\n'));
}

async function seedPrimaryCompany(pool: Pool): Promise<void> {
  await pool.query(
    `
      INSERT INTO public.companies (
        source_id, name, category, city, address, rating,
        reviews_count, site, phone, source_file, source_row
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    `,
    [
      'c_000001',
      'Primary',
      'Restaurant',
      'Moscow',
      'Main street 1',
      4.5,
      10,
      'https://primary.example',
      '+79991234567',
      'page_001.json',
      1,
    ],
  );
}

describe('PostgreSQL import integration', () => {
  let database: IntegrationDatabase;

  beforeAll(async () => {
    database = await createIntegrationDatabase();
  }, 30_000);

  afterAll(async () => {
    await database?.dispose();
  }, 30_000);

  beforeEach(async () => {
    await database.pool.query(`
      DROP TRIGGER IF EXISTS fail_selected_company_insert ON public.companies;
      DROP FUNCTION IF EXISTS public.fail_selected_company_insert();
      TRUNCATE TABLE public.review_records, public.companies RESTART IDENTITY;
    `);
    await seedPrimaryCompany(database.pool);
  });

  it('promotes valid rows, quarantines anomalies and is idempotent', async () => {
    const records = parseRows(
      existingCsvRow,
      'c_001001,New company,Services,Moscow,Second street 2,4,5,,',
      'c_001001,New company,Services,Moscow,Second street 2,4,5,,',
      'c_900006,Suspicious,Services,Moscow,Third street 3,4,5,,',
      'c_001002,Bad rating,Services,Moscow,Fourth street 4,7.2,5,,',
      ',,,,,,,,',
    );

    const first = await loadReviewImport(database.pool, records, 'review.csv');
    expect(first).toMatchObject({
      rowsRead: 6,
      acceptedRows: 1,
      duplicateRows: 2,
      quarantinedRows: 2,
      blankRows: 1,
      companiesInserted: 1,
      committed: true,
    });

    const firstDatabaseState = await database.pool.query<{
      companies: number;
      suspicious: number;
      quarantined_promoted: number;
    }>(`
      SELECT
        (SELECT COUNT(*)::integer FROM public.companies) AS companies,
        (SELECT COUNT(*)::integer FROM public.companies WHERE source_id = 'c_900006') AS suspicious,
        (
          SELECT COUNT(*)::integer
          FROM public.review_records AS review
          JOIN public.companies AS company USING (source_id)
          WHERE review.import_status = 'quarantined'
        ) AS quarantined_promoted
    `);
    expect(firstDatabaseState.rows[0]).toEqual({
      companies: 2,
      suspicious: 0,
      quarantined_promoted: 0,
    });

    const second = await loadReviewImport(database.pool, records, 'review.csv');
    expect(second).toMatchObject({
      rowsRead: 6,
      acceptedRows: 0,
      duplicateRows: 3,
      quarantinedRows: 2,
      blankRows: 1,
      companiesInserted: 0,
      committed: true,
    });

    const companyCount = await database.pool.query<{ count: number }>(
      'SELECT COUNT(*)::integer AS count FROM public.companies',
    );
    expect(companyCount.rows[0].count).toBe(2);
  });

  it('quarantines a database payload conflict without changing the canonical row', async () => {
    const records = parseRows(
      'c_000001,Changed,Restaurant,Moscow,Main street 1,4.5,10,https://primary.example,+79991234567',
    );

    const result = await loadReviewImport(database.pool, records, 'review.csv');
    expect(result).toMatchObject({
      acceptedRows: 0,
      duplicateRows: 0,
      quarantinedRows: 1,
      companiesInserted: 0,
    });

    const canonical = await database.pool.query<{ name: string }>(
      "SELECT name FROM public.companies WHERE source_id = 'c_000001'",
    );
    const staging = await database.pool.query<{
      classification_reason: string;
      conflicting_fields: string[];
    }>(`
      SELECT classification_reason, conflicting_fields
      FROM public.review_records
      WHERE source_id = 'c_000001'
    `);
    expect(canonical.rows[0].name).toBe('Primary');
    expect(staging.rows[0]).toEqual({
      classification_reason: 'database_conflict',
      conflicting_fields: ['name'],
    });
  });

  it('rolls back staging replacement and every promoted row after a late database failure', async () => {
    await loadReviewImport(
      database.pool,
      parseRows('c_001000,Previous,Services,Moscow,Previous street,4,1,,'),
      'previous.csv',
    );

    await database.pool.query(`
      CREATE FUNCTION public.fail_selected_company_insert()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $$
      BEGIN
        IF NEW.source_id = 'c_001002' THEN
          RAISE EXCEPTION 'forced promotion failure';
        END IF;
        RETURN NEW;
      END;
      $$;

      CREATE TRIGGER fail_selected_company_insert
      BEFORE INSERT ON public.companies
      FOR EACH ROW
      EXECUTE FUNCTION public.fail_selected_company_insert();
    `);

    const failingRecords = parseRows(
      'c_001001,First,Services,Moscow,First street,4,1,,',
      'c_001002,Second,Services,Moscow,Second street,4,1,,',
    );
    await expect(loadReviewImport(database.pool, failingRecords, 'failing.csv')).rejects.toThrow(
      /forced promotion failure/,
    );

    const companies = await database.pool.query<{ source_id: string }>(
      'SELECT source_id FROM public.companies ORDER BY source_id',
    );
    const staging = await database.pool.query<{
      source_file: string;
      source_id: string;
      import_status: string;
    }>(`
      SELECT source_file, source_id, import_status
      FROM public.review_records
      ORDER BY source_row
    `);
    expect(companies.rows.map((row) => row.source_id)).toEqual(['c_000001', 'c_001000']);
    expect(staging.rows).toEqual([
      {
        source_file: 'previous.csv',
        source_id: 'c_001000',
        import_status: 'accepted',
      },
    ]);
  });

  it('rolls back an earlier JSON insert when a later source ID conflicts', async () => {
    const synthetic: DeduplicatedCompany = {
      id: 'c_888888',
      name: 'Rollback probe',
      category: 'Services',
      city: 'Moscow',
      address: 'Probe street',
      rating: 4,
      reviews_count: 1,
      site: null,
      phone: null,
      sourceFile: 'rollback-fixture.json',
      sourceRow: 1,
    };
    const conflict: DeduplicatedCompany = {
      id: 'c_000001',
      name: 'Primary',
      category: 'Restaurant',
      city: 'Changed city',
      address: 'Main street 1',
      rating: 4.5,
      reviews_count: 10,
      site: 'https://primary.example',
      phone: '+79991234567',
      sourceFile: 'rollback-fixture.json',
      sourceRow: 2,
    };

    await expect(loadCompanies(database.pool, [synthetic, conflict])).rejects.toThrow(
      /Database conflict for c_000001/,
    );

    const state = await database.pool.query<{
      count: number;
      probe_count: number;
      primary_city: string | null;
    }>(`
      SELECT
        COUNT(*)::integer AS count,
        COUNT(*) FILTER (WHERE source_id = 'c_888888')::integer AS probe_count,
        MAX(city) FILTER (WHERE source_id = 'c_000001') AS primary_city
      FROM public.companies
    `);
    expect(state.rows[0]).toEqual({ count: 1, probe_count: 0, primary_city: 'Moscow' });
  });

  it('applies the review migration repeatedly without schema drift', async () => {
    await database.pool.query(`
      DROP TABLE public.review_records;

      CREATE TABLE public.review_records (
        import_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        source_row integer NOT NULL,
        source_id text NOT NULL,
        name text NOT NULL,
        category text NOT NULL,
        city text NOT NULL,
        address text NOT NULL,
        rating_raw text NOT NULL,
        reviews_count_raw text NOT NULL,
        site text NOT NULL,
        phone text NOT NULL,
        parsed_rating numeric,
        parsed_reviews_count integer,
        parse_status text NOT NULL,
        anomaly_reason text,
        imported_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CONSTRAINT review_records_rating_range
          CHECK (parsed_rating IS NULL OR parsed_rating BETWEEN 0 AND 5),
        CONSTRAINT review_records_reviews_non_negative
          CHECK (parsed_reviews_count IS NULL OR parsed_reviews_count >= 0),
        CONSTRAINT review_records_status_valid
          CHECK (parse_status IN ('valid', 'invalid', 'blank'))
      );

      CREATE INDEX review_records_status_idx
        ON public.review_records (parse_status);

      INSERT INTO public.review_records (
        source_row, source_id, name, category, city, address,
        rating_raw, reviews_count_raw, site, phone,
        parsed_rating, parsed_reviews_count, parse_status, anomaly_reason
      )
      VALUES (
        2, 'c_001001', 'Legacy', 'Services', 'Moscow', 'Legacy street',
        '4', '1', '', '', 4, 1, 'valid', NULL
      );
    `);

    await database.applyReviewMigration();
    await database.applyReviewMigration();

    const columns = await database.pool.query<{ column_name: string }>(`
      SELECT column_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'review_records'
        AND column_name IN ('import_status', 'issues', 'warnings', 'raw_record')
      ORDER BY column_name
    `);
    const constraint = await database.pool.query<{ definition: string }>(`
      SELECT pg_get_constraintdef(oid) AS definition
      FROM pg_constraint
      WHERE conrelid = 'public.review_records'::regclass
        AND conname = 'review_records_status_valid'
    `);
    const indexes = await database.pool.query<{ indexname: string }>(`
      SELECT indexname
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'review_records'
        AND indexname IN ('review_records_source_id_idx', 'review_records_status_idx')
      ORDER BY indexname
    `);
    const migratedRow = await database.pool.query<{
      import_status: string;
      classification_reason: string;
      issues: string[];
    }>(`
      SELECT import_status, classification_reason, issues
      FROM public.review_records
      WHERE source_id = 'c_001001'
    `);

    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'import_status',
      'issues',
      'raw_record',
      'warnings',
    ]);
    expect(constraint.rows[0].definition).toContain('quarantined');
    expect(indexes.rows.map((row) => row.indexname)).toEqual([
      'review_records_source_id_idx',
      'review_records_status_idx',
    ]);
    expect(migratedRow.rows[0]).toEqual({
      import_status: 'quarantined',
      classification_reason: 'validation_failed',
      issues: ['legacy_record_requires_reimport'],
    });
  });
});
