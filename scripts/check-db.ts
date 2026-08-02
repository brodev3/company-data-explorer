import { pool } from '../src/db/client';

const REQUIRED_TABLES = ['companies', 'review_records'] as const;

const REQUIRED_CONSTRAINTS = [
  'companies_pkey',
  'companies_source_id_format',
  'companies_name_not_blank',
  'companies_category_not_blank',
  'companies_city_not_blank',
  'companies_address_not_blank',
  'companies_rating_range',
  'companies_reviews_count_non_negative',
  'companies_site_not_blank',
  'companies_phone_not_blank',
  'companies_source_file_not_blank',
  'companies_source_row_positive',
  'review_records_pkey',
  'review_records_source_file_not_blank',
  'review_records_source_row_positive',
  'review_records_rating_range',
  'review_records_reviews_non_negative',
  'review_records_duplicate_row_positive',
  'review_records_status_valid',
  'review_records_reason_valid',
  'review_records_classification_consistent',
  'review_records_issues_consistent',
] as const;

const REQUIRED_INDEXES = [
  'companies_name_source_id_idx',
  'companies_city_name_source_id_idx',
  'companies_name_trgm_idx',
  'review_records_source_id_idx',
  'review_records_status_idx',
] as const;

interface SchemaState {
  database_name: string;
  role_name: string;
  pg_trgm_installed: boolean;
  tables: string[];
  constraints: string[];
  indexes: string[];
}

function findMissing(actual: readonly string[], required: readonly string[]): string[] {
  const actualValues = new Set(actual);
  return required.filter((value) => !actualValues.has(value));
}

async function main(): Promise<void> {
  const result = await pool.query<SchemaState>(`
    SELECT
      current_database() AS database_name,
      current_user AS role_name,
      EXISTS (
        SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm'
      ) AS pg_trgm_installed,
      ARRAY (
        SELECT table_name::text
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_type = 'BASE TABLE'
        ORDER BY table_name
      ) AS tables,
      ARRAY (
        SELECT conname::text
        FROM pg_constraint
        WHERE connamespace = 'public'::regnamespace
        ORDER BY conname
      ) AS constraints,
      ARRAY (
        SELECT indexname::text
        FROM pg_indexes
        WHERE schemaname = 'public'
        ORDER BY indexname
      ) AS indexes
  `);

  const state = result.rows[0];
  if (!state) {
    throw new Error('PostgreSQL returned no schema state');
  }

  const failures: string[] = [];
  if (!state.pg_trgm_installed) {
    failures.push('missing extension: pg_trgm');
  }

  for (const [label, missing] of [
    ['tables', findMissing(state.tables, REQUIRED_TABLES)],
    ['constraints', findMissing(state.constraints, REQUIRED_CONSTRAINTS)],
    ['indexes', findMissing(state.indexes, REQUIRED_INDEXES)],
  ] as const) {
    if (missing.length > 0) {
      failures.push(`missing ${label}: ${missing.join(', ')}`);
    }
  }

  if (failures.length > 0) {
    throw new Error(`Database schema check failed; ${failures.join('; ')}`);
  }

  console.log(
    JSON.stringify(
      {
        status: 'ok',
        databaseName: state.database_name,
        roleName: state.role_name,
        extension: 'pg_trgm',
        tablesChecked: REQUIRED_TABLES.length,
        constraintsChecked: REQUIRED_CONSTRAINTS.length,
        indexesChecked: REQUIRED_INDEXES.length,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[db:check] ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
