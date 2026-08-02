import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { pageSchema, type PagePayload } from './schema';

const pageFilePattern = /^page_(\d{3})\.json$/;

export interface ReadPage {
  fileName: string;
  pageNumber: number;
  payload: PagePayload;
}

export interface ReadPagesResult {
  pages: ReadPage[];
  rowsRead: number;
  perPage: number;
  total: number;
}

function getPageNumber(fileName: string): number | null {
  const match = pageFilePattern.exec(fileName);
  return match === null ? null : Number(match[1]);
}

function formatIssues(issues: { path: PropertyKey[]; message: string }[]): string {
  return issues.map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ');
}

export async function readPages(inputDirectory: string): Promise<ReadPagesResult> {
  const entries = await readdir(inputDirectory, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && pageFilePattern.test(entry.name))
    .map((entry) => entry.name)
    .sort((left, right) => Number(getPageNumber(left)) - Number(getPageNumber(right)));

  if (files.length === 0) {
    throw new Error(`No page_NNN.json files found in ${inputDirectory}`);
  }

  const pages: ReadPage[] = [];

  for (const fileName of files) {
    const pageNumber = getPageNumber(fileName);
    if (pageNumber === null) {
      throw new Error(`Unexpected page file name: ${fileName}`);
    }

    const filePath = join(inputDirectory, fileName);
    let parsedJson: unknown;

    try {
      parsedJson = JSON.parse(await readFile(filePath, 'utf8')) as unknown;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Cannot parse ${fileName}: ${reason}`, { cause: error });
    }

    const parsedPage = pageSchema.safeParse(parsedJson);
    if (!parsedPage.success) {
      throw new Error(`Invalid ${fileName}: ${formatIssues(parsedPage.error.issues)}`);
    }

    if (parsedPage.data.page !== pageNumber) {
      throw new Error(
        `Page number mismatch in ${fileName}: file says ${pageNumber}, payload says ${parsedPage.data.page}`,
      );
    }

    pages.push({ fileName, pageNumber, payload: parsedPage.data });
  }

  const firstPage = pages[0].payload;
  const expectedPageCount = Math.ceil(firstPage.total / firstPage.per_page);
  const expectedPageNumbers = Array.from({ length: expectedPageCount }, (_, index) => index + 1);
  const actualPageNumbers = pages.map((page) => page.pageNumber);

  if (firstPage.total === 0) {
    throw new Error('Page metadata must describe at least one record');
  }

  if (
    pages.some(
      ({ payload }) => payload.per_page !== firstPage.per_page || payload.total !== firstPage.total,
    )
  ) {
    throw new Error('Page metadata is inconsistent across files');
  }

  if (JSON.stringify(actualPageNumbers) !== JSON.stringify(expectedPageNumbers)) {
    throw new Error(
      `Page sequence is incomplete or has extra files: expected ${expectedPageNumbers.join(', ')}, got ${actualPageNumbers.join(', ')}`,
    );
  }

  for (const { pageNumber, payload } of pages) {
    const expectedItems = Math.min(
      firstPage.per_page,
      firstPage.total - (pageNumber - 1) * firstPage.per_page,
    );

    if (payload.items.length !== expectedItems) {
      throw new Error(
        `Unexpected item count in page ${pageNumber}: expected ${expectedItems}, got ${payload.items.length}`,
      );
    }
  }

  const rowsRead = pages.reduce((sum, page) => sum + page.payload.items.length, 0);
  if (rowsRead !== firstPage.total) {
    throw new Error(`Rows total mismatch: metadata says ${firstPage.total}, read ${rowsRead}`);
  }

  return {
    pages,
    rowsRead,
    perPage: firstPage.per_page,
    total: firstPage.total,
  };
}
