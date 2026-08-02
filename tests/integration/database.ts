import { readFile } from 'node:fs/promises';
import { env, loadEnvFile } from 'node:process';

import { Pool } from 'pg';

export interface IntegrationDatabase {
  pool: Pool;
  applyReviewMigration: () => Promise<void>;
  dispose: () => Promise<void>;
}

function loadLocalEnvironment(): void {
  try {
    loadEnvFile();
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      throw error;
    }
  }
}

function quoteIdentifier(identifier: string): string {
  if (!/^[a-z][a-z0-9_]+$/.test(identifier)) {
    throw new Error(`Unsafe PostgreSQL identifier: ${identifier}`);
  }
  return `"${identifier}"`;
}

export async function createIntegrationDatabase(): Promise<IntegrationDatabase> {
  loadLocalEnvironment();
  const sourceUrl = env.TEST_DATABASE_URL;
  if (!sourceUrl) {
    throw new Error('TEST_DATABASE_URL is required for integration tests');
  }

  const databaseName = `cde_test_${process.pid}_${Date.now()}`;
  const adminUrl = new URL(sourceUrl);
  const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
  if (!loopbackHosts.has(adminUrl.hostname)) {
    throw new Error(
      `Integration tests only create databases on loopback PostgreSQL; received host ${adminUrl.hostname}`,
    );
  }
  adminUrl.pathname = '/postgres';
  const testUrl = new URL(sourceUrl);
  testUrl.pathname = `/${databaseName}`;

  const adminPool = new Pool({
    connectionString: adminUrl.toString(),
    max: 1,
    application_name: 'company-data-explorer-integration-admin',
  });
  let databaseCreated = false;
  let testPool: Pool | undefined;

  try {
    await adminPool.query(`CREATE DATABASE ${quoteIdentifier(databaseName)}`);
    databaseCreated = true;

    testPool = new Pool({
      connectionString: testUrl.toString(),
      max: 3,
      application_name: 'company-data-explorer-integration-test',
    });
    const schema = await readFile(new URL('../../schema.sql', import.meta.url), 'utf8');
    await testPool.query(schema);
  } catch (error) {
    await testPool?.end().catch(() => undefined);
    if (databaseCreated) {
      await adminPool
        .query(`DROP DATABASE IF EXISTS ${quoteIdentifier(databaseName)} WITH (FORCE)`)
        .catch(() => undefined);
    }
    await adminPool.end().catch(() => undefined);
    throw error;
  }

  const pool = testPool;
  return {
    pool,
    applyReviewMigration: async () => {
      const migration = await readFile(
        new URL('../../migrations/002-review-import-pipeline.sql', import.meta.url),
        'utf8',
      );
      await pool.query(migration);
    },
    dispose: async () => {
      await pool.end();
      try {
        await adminPool.query(`DROP DATABASE ${quoteIdentifier(databaseName)} WITH (FORCE)`);
      } finally {
        await adminPool.end();
      }
    },
  };
}
