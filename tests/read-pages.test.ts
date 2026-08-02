import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readPages } from '../src/import/pages/read';

const temporaryDirectories: string[] = [];

interface TestItem {
  id: string;
  name: string;
  category: string;
  city: string;
  address: string;
  rating: number | null;
  reviews_count: number;
  site: string | null;
  phone: string | null;
}

function item(id: string): TestItem {
  return {
    id,
    name: `Company ${id}`,
    category: 'IT-интегратор',
    city: 'Москва',
    address: 'ул. Тестовая, д. 1',
    rating: 4.5,
    reviews_count: 12,
    site: 'https://example.test',
    phone: '+7 (900) 000-00-00',
  };
}

function page(page: number, items: TestItem[], total: number, perPage: number) {
  return { page, per_page: perPage, total, items };
}

async function withPages(
  files: Record<string, unknown | string>,
  callback: (directory: string) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'company-data-explorer-pages-'));
  temporaryDirectories.push(directory);

  for (const [fileName, content] of Object.entries(files)) {
    const serialized = typeof content === 'string' ? content : JSON.stringify(content);
    await writeFile(join(directory, fileName), serialized, 'utf8');
  }

  await callback(directory);
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('readPages', () => {
  it('reads a complete paginated dataset', async () => {
    await withPages(
      {
        'page_001.json': page(1, [item('c_000001'), item('c_000002')], 3, 2),
        'page_002.json': page(2, [item('c_000003')], 3, 2),
      },
      async (directory) => {
        const result = await readPages(directory);

        expect(result.rowsRead).toBe(3);
        expect(result.total).toBe(3);
        expect(result.perPage).toBe(2);
        expect(result.pages.map(({ fileName }) => fileName)).toEqual([
          'page_001.json',
          'page_002.json',
        ]);
      },
    );
  });

  it('rejects a missing page', async () => {
    await withPages(
      {
        'page_001.json': page(1, [item('c_000001'), item('c_000002')], 3, 2),
      },
      async (directory) => {
        await expect(readPages(directory)).rejects.toThrow(
          'Page sequence is incomplete or has extra files',
        );
      },
    );
  });

  it('rejects a mismatch between file name and payload page number', async () => {
    await withPages(
      {
        'page_001.json': page(2, [item('c_000001')], 1, 1),
      },
      async (directory) => {
        await expect(readPages(directory)).rejects.toThrow('Page number mismatch in page_001.json');
      },
    );
  });

  it('rejects malformed JSON before any database work', async () => {
    await withPages({ 'page_001.json': '{ invalid json' }, async (directory) => {
      await expect(readPages(directory)).rejects.toThrow('Cannot parse page_001.json');
    });
  });

  it('rejects a reviews count that cannot fit a PostgreSQL integer', async () => {
    const overflowingItem = { ...item('c_000001'), reviews_count: 2_147_483_648 };

    await withPages({ 'page_001.json': page(1, [overflowingItem], 1, 1) }, async (directory) => {
      await expect(readPages(directory)).rejects.toThrow(/reviews_count/);
    });
  });

  it('rejects an unexpected number of items on a page', async () => {
    await withPages(
      {
        'page_001.json': page(1, [item('c_000001')], 3, 2),
        'page_002.json': page(2, [item('c_000002')], 3, 2),
      },
      async (directory) => {
        await expect(readPages(directory)).rejects.toThrow(
          'Unexpected item count in page 1: expected 2, got 1',
        );
      },
    );
  });
});
