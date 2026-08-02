import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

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

function countValues(values: readonly string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  return Object.fromEntries(
    [...counts.entries()].sort(([left], [right]) => left.localeCompare(right)),
  );
}

const content = await readFile(inputPath, 'utf8');
const records = parseReviewCsv(content);

console.log(
  JSON.stringify(
    {
      inputPath,
      rowsRead: records.length,
      blankRows: records.filter((record) => record.isBlank).length,
      rowsWithValidationIssues: records.filter((record) => record.validationIssues.length > 0)
        .length,
      issueCounts: countValues(records.flatMap((record) => record.validationIssues)),
      warningCounts: countValues(records.flatMap((record) => record.warnings)),
    },
    null,
    2,
  ),
);
