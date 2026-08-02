import { readFile } from 'node:fs/promises';

import { pool } from '../src/db/client';

const migrationUrl = new URL('../migrations/002-review-import-pipeline.sql', import.meta.url);
const client = await pool.connect();

try {
  const sql = await readFile(migrationUrl, 'utf8');
  await client.query(sql);
  console.log('Applied migrations/002-review-import-pipeline.sql');
} catch (error) {
  await client.query('ROLLBACK').catch(() => undefined);
  throw error;
} finally {
  client.release();
  await pool.end();
}
