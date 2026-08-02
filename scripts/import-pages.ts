import { pool } from '../src/db/client';
import { deduplicatePages } from '../src/import/pages/dedupe';
import { loadCompanies } from '../src/import/pages/load';
import { readPages } from '../src/import/pages/read';

function parseInputDirectory(argv: string[]): string {
  const inputFlagIndex = argv.indexOf('--input');
  if (inputFlagIndex === -1 || argv[inputFlagIndex + 1] === undefined) {
    throw new Error('Usage: npm run import:pages -- --input <directory>');
  }

  return argv[inputFlagIndex + 1];
}

async function main(): Promise<void> {
  const readResult = await readPages(parseInputDirectory(process.argv.slice(2)));
  const dedupeResult = deduplicatePages(readResult.pages);
  const loadResult = await loadCompanies(pool, dedupeResult.companies);

  console.log(
    JSON.stringify(
      {
        filesRead: readResult.pages.length,
        rowsRead: readResult.rowsRead,
        uniqueRecords: dedupeResult.companies.length,
        inputExactDuplicates: dedupeResult.duplicateIds.length,
        inserted: loadResult.inserted,
        existingIdentical: loadResult.existingIdentical,
        conflicts: 0,
        committed: true,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[import:pages] ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
