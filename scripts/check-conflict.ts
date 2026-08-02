import { pool } from '../src/db/client';
import type { DeduplicatedCompany } from '../src/import/pages/dedupe';
import { loadCompanies } from '../src/import/pages/load';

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

async function main(): Promise<void> {
  const beforeResult = await pool.query<ExistingCompanyRow>(
    `
      SELECT source_id, name, category, city, address, rating,
             reviews_count, site, phone
      FROM public.companies
      ORDER BY source_id
      LIMIT 1
    `,
  );
  const existing = beforeResult.rows[0];
  if (existing === undefined) {
    throw new Error('Cannot run conflict check: companies table is empty');
  }

  const beforeCount = Number(
    (await pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM public.companies'))
      .rows[0].count,
  );
  const rollbackProbeId = 'c_999999';
  const probeBefore = await pool.query('SELECT 1 FROM public.companies WHERE source_id = $1', [
    rollbackProbeId,
  ]);
  if (probeBefore.rowCount !== 0) {
    throw new Error(`Cannot run rollback check: probe ID ${rollbackProbeId} already exists`);
  }

  const rollbackProbe: DeduplicatedCompany = {
    id: rollbackProbeId,
    name: 'Rollback probe company',
    category: existing.category,
    city: existing.city,
    address: existing.address,
    rating: existing.rating === null ? null : Number(existing.rating),
    reviews_count: existing.reviews_count,
    site: null,
    phone: null,
    sourceFile: 'conflict-fixture.json',
    sourceRow: 1,
  };
  const conflictingCompany: DeduplicatedCompany = {
    id: existing.source_id,
    name: existing.name,
    category: existing.category,
    city: `${existing.city} (conflict)`,
    address: existing.address,
    rating: existing.rating === null ? null : Number(existing.rating),
    reviews_count: existing.reviews_count,
    site: existing.site,
    phone: existing.phone,
    sourceFile: 'conflict-fixture.json',
    sourceRow: 2,
  };

  let conflictMessage: string | null = null;
  try {
    await loadCompanies(pool, [rollbackProbe, conflictingCompany]);
  } catch (error) {
    conflictMessage = error instanceof Error ? error.message : String(error);
  }

  if (conflictMessage === null) {
    throw new Error('Expected the conflicting import to fail');
  }

  const afterCount = Number(
    (await pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM public.companies'))
      .rows[0].count,
  );
  if (afterCount !== beforeCount) {
    throw new Error(`Rollback failed: count changed from ${beforeCount} to ${afterCount}`);
  }

  const probeAfter = await pool.query('SELECT 1 FROM public.companies WHERE source_id = $1', [
    rollbackProbeId,
  ]);
  if (probeAfter.rowCount !== 0) {
    throw new Error(`Rollback failed: probe company ${rollbackProbeId} was committed`);
  }

  const existingAfter = await pool.query<ExistingCompanyRow>(
    `
      SELECT source_id, name, category, city, address, rating,
             reviews_count, site, phone
      FROM public.companies
      WHERE source_id = $1
    `,
    [existing.source_id],
  );
  if (JSON.stringify(existingAfter.rows[0]) !== JSON.stringify(existing)) {
    throw new Error(`Rollback failed: existing company ${existing.source_id} changed`);
  }

  console.log(
    JSON.stringify(
      {
        conflictDetected: true,
        conflictMessage,
        countBefore: beforeCount,
        countAfter: afterCount,
        rolledBackProbeId: rollbackProbeId,
        probeAbsentAfterRollback: true,
        existingRowUnchanged: true,
        rollbackVerified: true,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[db:check-conflict] ${message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
