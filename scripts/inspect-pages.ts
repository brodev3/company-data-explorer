import { resolve } from 'node:path';

import { deduplicatePages } from '../src/import/pages/dedupe';
import { readPages } from '../src/import/pages/read';

function parseInputDirectory(argv: string[]): string {
  const inputFlagIndex = argv.indexOf('--input');
  if (inputFlagIndex === -1 || argv[inputFlagIndex + 1] === undefined) {
    throw new Error('Usage: npm run inspect:pages -- --input <directory>');
  }

  return resolve(argv[inputFlagIndex + 1]);
}

async function main(): Promise<void> {
  const inputDirectory = parseInputDirectory(process.argv.slice(2));
  const readResult = await readPages(inputDirectory);
  const dedupeResult = deduplicatePages(readResult.pages);

  console.log(
    JSON.stringify(
      {
        inputDirectory,
        filesRead: readResult.pages.length,
        rowsRead: readResult.rowsRead,
        uniqueRecords: dedupeResult.companies.length,
        exactDuplicates: dedupeResult.duplicateIds.length,
        duplicateIds: dedupeResult.duplicateIds,
      },
      null,
      2,
    ),
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[inspect-pages] ${message}`);
  process.exitCode = 1;
});
