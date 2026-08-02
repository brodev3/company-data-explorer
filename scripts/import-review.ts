import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { pool } from '../src/db/client';
import { loadReviewImport } from '../src/import/review/load';
import { parseReviewCsv } from '../src/import/review/parse';

const { values } = parseArgs({
  options: {
    input: { type: 'string', default: './data/raw/review.csv' },
  },
});

const inputPath = values.input;
if (typeof inputPath !== 'string') {
  throw new Error('--input must be a file path');
}

try {
  const content = await readFile(inputPath, 'utf8');
  const records = parseReviewCsv(content);
  const result = await loadReviewImport(pool, records, basename(inputPath));

  console.log(JSON.stringify({ inputPath, ...result }, null, 2));
} finally {
  await pool.end();
}
