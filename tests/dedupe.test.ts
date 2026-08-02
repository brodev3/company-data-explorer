import { describe, expect, it } from 'vitest';

import { deduplicatePages } from '../src/import/pages/dedupe';
import type { ReadPage } from '../src/import/pages/read';
import type { CompanyItem } from '../src/import/pages/schema';

function item(id: string, overrides: Partial<CompanyItem> = {}): CompanyItem {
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
    ...overrides,
  };
}

function page(fileName: string, items: CompanyItem[]): ReadPage {
  return {
    fileName,
    pageNumber: Number(fileName.match(/\d+/)?.[0] ?? 1),
    payload: {
      page: 1,
      per_page: items.length,
      total: items.length,
      items,
    },
  };
}

describe('deduplicatePages', () => {
  it('keeps the first occurrence and counts an exact duplicate', () => {
    const result = deduplicatePages([
      page('page_001.json', [item('c_000001')]),
      page('page_002.json', [item('c_000001')]),
    ]);

    expect(result.companies).toHaveLength(1);
    expect(result.companies[0]).toMatchObject({
      id: 'c_000001',
      sourceFile: 'page_001.json',
      sourceRow: 1,
    });
    expect(result.duplicateIds).toEqual(['c_000001']);
  });

  it('rejects the same id with a changed business field', () => {
    expect(() =>
      deduplicatePages([
        page('page_001.json', [item('c_000001')]),
        page('page_002.json', [item('c_000001', { city: 'Казань' })]),
      ]),
    ).toThrow('Conflicting duplicate for c_000001');

    expect(() =>
      deduplicatePages([
        page('page_001.json', [item('c_000001')]),
        page('page_002.json', [item('c_000001', { city: 'Казань' })]),
      ]),
    ).toThrow('differ in city');
  });

  it('does not merge different ids with the same website', () => {
    const result = deduplicatePages([page('page_001.json', [item('c_000001'), item('c_000002')])]);

    expect(result.companies).toHaveLength(2);
    expect(result.duplicateIds).toEqual([]);
  });
});
