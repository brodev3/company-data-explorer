import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { listCompanyPage } from '../../src/db/companies';
import { createIntegrationDatabase, type IntegrationDatabase } from './database';

interface CompanyFixture {
  sourceId: string;
  name: string;
  city: string;
}

const fixtures: CompanyFixture[] = [
  { sourceId: 'c_100001', name: '100% Service', city: 'Moscow' },
  { sourceId: 'c_100002', name: 'Under_score', city: 'Moscow' },
  { sourceId: 'c_100003', name: 'Bang! Company', city: 'Kazan' },
  { sourceId: 'c_100004', name: 'Back\\Slash', city: 'Kazan' },
  { sourceId: 'c_100005', name: 'Alpha', city: 'Moscow' },
  { sourceId: 'c_100006', name: 'alpha', city: 'Kazan' },
  { sourceId: 'c_100007', name: 'Same name', city: 'Moscow' },
  { sourceId: 'c_100008', name: 'Same name', city: 'Moscow' },
];

async function seedCompanies(pool: Pool): Promise<void> {
  for (const [index, fixture] of fixtures.entries()) {
    await pool.query(
      `
        INSERT INTO public.companies (
          source_id, name, category, city, address, rating,
          reviews_count, site, phone, source_file, source_row
        )
        VALUES ($1, $2, 'Services', $3, $4, 4.5, 10, NULL, NULL, $5, $6)
      `,
      [
        fixture.sourceId,
        fixture.name,
        fixture.city,
        `Test address ${index + 1}`,
        'companies.integration.test.ts',
        index + 1,
      ],
    );
  }
}

describe('PostgreSQL company catalogue integration', () => {
  let database: IntegrationDatabase;

  beforeAll(async () => {
    database = await createIntegrationDatabase();
  }, 30_000);

  afterAll(async () => {
    await database?.dispose();
  }, 30_000);

  beforeEach(async () => {
    await database.pool.query(
      'TRUNCATE TABLE public.review_records, public.companies RESTART IDENTITY',
    );
    await seedCompanies(database.pool);
  });

  it.each([
    ['%', 'c_100001'],
    ['_', 'c_100002'],
    ['!', 'c_100003'],
    ['\\', 'c_100004'],
  ])('treats %s as a literal substring', async (name, expectedSourceId) => {
    const result = await listCompanyPage({ name }, database.pool);

    expect(result.items.map((company) => company.sourceId)).toEqual([expectedSourceId]);
  });

  it('keeps user input parameterized while escaping LIKE wildcards', async () => {
    const result = await listCompanyPage({ name: "%' OR 1=1 --" }, database.pool);
    const companyCount = await database.pool.query<{ count: number }>(
      'SELECT COUNT(*)::integer AS count FROM public.companies',
    );

    expect(result.items).toEqual([]);
    expect(companyCount.rows[0].count).toBe(fixtures.length);
  });

  it('paginates in a stable order without overlaps', async () => {
    const first = await listCompanyPage({ page: 1, pageSize: 3 }, database.pool);
    const second = await listCompanyPage({ page: 2, pageSize: 3 }, database.pool);
    const third = await listCompanyPage({ page: 3, pageSize: 3 }, database.pool);
    const allIds = [...first.items, ...second.items, ...third.items].map(
      (company) => company.sourceId,
    );

    expect(first).toMatchObject({
      page: 1,
      pageSize: 3,
      hasPreviousPage: false,
      hasNextPage: true,
    });
    expect(second).toMatchObject({
      page: 2,
      pageSize: 3,
      hasPreviousPage: true,
      hasNextPage: true,
    });
    expect(third).toMatchObject({
      page: 3,
      pageSize: 3,
      hasPreviousPage: true,
      hasNextPage: false,
    });
    expect(new Set(allIds).size).toBe(fixtures.length);
    expect(allIds).toHaveLength(fixtures.length);

    const firstSameName = await listCompanyPage(
      { name: 'Same name', page: 1, pageSize: 1 },
      database.pool,
    );
    const secondSameName = await listCompanyPage(
      { name: 'Same name', page: 2, pageSize: 1 },
      database.pool,
    );
    expect(firstSameName.items[0].sourceId).toBe('c_100007');
    expect(secondSameName.items[0].sourceId).toBe('c_100008');
  });

  it('combines a trimmed case-insensitive name search with the city filter', async () => {
    const result = await listCompanyPage({ name: '  ALPHA  ', city: '  Moscow  ' }, database.pool);
    const empty = await listCompanyPage({ name: 'alpha', city: 'Novosibirsk' }, database.pool);

    expect(result.items.map((company) => company.sourceId)).toEqual(['c_100005']);
    expect(empty.items).toEqual([]);
  });

  it('normalizes unsafe pagination values before querying PostgreSQL', async () => {
    const invalidPage = await listCompanyPage({ page: 10_001, pageSize: 500 }, database.pool);

    expect(invalidPage).toMatchObject({
      page: 1,
      pageSize: 100,
      hasPreviousPage: false,
      hasNextPage: false,
    });
    expect(invalidPage.items).toHaveLength(fixtures.length);
  });
});
