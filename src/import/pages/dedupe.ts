import type { CompanyItem } from './schema';
import type { ReadPage } from './read';

export interface DeduplicatedCompany extends CompanyItem {
  sourceFile: string;
  sourceRow: number;
}

export interface DeduplicationResult {
  companies: DeduplicatedCompany[];
  duplicateIds: string[];
}

const comparableFields = [
  'name',
  'category',
  'city',
  'address',
  'rating',
  'reviews_count',
  'site',
  'phone',
] as const satisfies readonly (keyof CompanyItem)[];

function changedFields(left: CompanyItem, right: CompanyItem): string[] {
  return comparableFields.filter((field) => left[field] !== right[field]);
}

function formatLocation(fileName: string, row: number): string {
  return `${fileName}:items[${row - 1}]`;
}

export function deduplicatePages(pages: ReadPage[]): DeduplicationResult {
  const companiesById = new Map<string, DeduplicatedCompany>();
  const duplicateIds: string[] = [];

  for (const page of pages) {
    page.payload.items.forEach((item, itemIndex) => {
      const sourceRow = itemIndex + 1;
      const existing = companiesById.get(item.id);

      if (existing === undefined) {
        companiesById.set(item.id, {
          ...item,
          sourceFile: page.fileName,
          sourceRow,
        });
        return;
      }

      const differences = changedFields(existing, item);
      if (differences.length > 0) {
        throw new Error(
          `Conflicting duplicate for ${item.id}: ${formatLocation(existing.sourceFile, existing.sourceRow)} ` +
            `and ${formatLocation(page.fileName, sourceRow)} differ in ${differences.join(', ')}`,
        );
      }

      duplicateIds.push(item.id);
    });
  }

  return {
    companies: [...companiesById.values()],
    duplicateIds,
  };
}
