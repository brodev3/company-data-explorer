import { env, loadEnvFile } from 'node:process';

import { Pool } from 'pg';

try {
  loadEnvFile();
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  if (code !== 'ENOENT') {
    throw error;
  }
}

const connectionString = env.DATABASE_URL;

if (connectionString === undefined || connectionString.length === 0) {
  throw new Error('DATABASE_URL is required to connect to PostgreSQL');
}

export const pool = new Pool({
  connectionString,
  max: 5,
  connectionTimeoutMillis: 5_000,
  statement_timeout: 10_000,
  query_timeout: 15_000,
  application_name: 'company-data-explorer',
});

pool.on('error', (error: Error) => {
  console.error(`[db] idle client error: ${error.message}`);
});
