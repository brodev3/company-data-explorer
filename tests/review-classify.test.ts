import { describe, expect, it } from 'vitest';

import { classifyReviewRecords, type ExistingCompany } from '../src/import/review/classify';
import { parseReviewCsv } from '../src/import/review/parse';

const header = 'id,name,category,city,address,rating,reviews_count,site,phone';
const companyRow =
  'c_001001,Test,Restaurant,Moscow,Address,4.5,10,https://example.com,+79991234567';

function parseRows(...rows: string[]) {
  return parseReviewCsv([header, ...rows].join('\n'));
}

function existingCompany(overrides: Partial<ExistingCompany> = {}): ExistingCompany {
  return {
    sourceId: 'c_001001',
    name: 'Test',
    category: 'Restaurant',
    city: 'Moscow',
    address: 'Address',
    rating: 4.5,
    reviewsCount: 10,
    site: 'https://example.com',
    phone: '+79991234567',
    ...overrides,
  };
}

function classify(rows: string[], existingCompanies: ExistingCompany[] = []) {
  return classifyReviewRecords(parseRows(...rows), {
    existingCompanies,
    primaryCities: ['Moscow'],
  });
}

describe('classifyReviewRecords', () => {
  it('accepts a new valid company and keeps optional-field warnings non-blocking', () => {
    const [complete, optionalMissing] = classify([
      companyRow,
      'c_001002,Second,Services,Moscow,Second address,,0,,',
    ]);

    expect(complete).toMatchObject({
      importStatus: 'accepted',
      classificationReason: 'new_company',
      issues: [],
    });
    expect(optionalMissing.importStatus).toBe('accepted');
    expect(optionalMissing.warnings).toEqual(
      expect.arrayContaining(['missing_rating', 'missing_site', 'missing_phone']),
    );
  });

  it('keeps one new exact CSV row and marks later occurrences as duplicates', () => {
    const records = classify([companyRow, companyRow, companyRow]);

    expect(records.map((record) => record.importStatus)).toEqual([
      'accepted',
      'duplicate',
      'duplicate',
    ]);
    expect(records[1]).toMatchObject({
      classificationReason: 'csv_exact',
      duplicateOfRow: 2,
    });
    expect(records[2].duplicateOfRow).toBe(2);
  });

  it('quarantines every occurrence of a conflicting CSV source ID', () => {
    const records = classify([
      companyRow,
      'c_001001,Changed,Restaurant,Moscow,Address,4.5,10,https://example.com,+79991234567',
    ]);

    expect(records.map((record) => record.importStatus)).toEqual(['quarantined', 'quarantined']);
    expect(records[0]).toMatchObject({
      classificationReason: 'csv_conflict',
      issues: ['conflicting_source_id_in_file'],
      conflictingFields: ['name'],
    });
  });

  it('distinguishes an exact database overlap from a changed payload', () => {
    const [exact] = classify([companyRow], [existingCompany()]);
    const [conflict] = classify([companyRow], [existingCompany({ city: 'Kazan' })]);

    expect(exact).toMatchObject({
      importStatus: 'duplicate',
      classificationReason: 'database_exact',
    });
    expect(conflict).toMatchObject({
      importStatus: 'quarantined',
      classificationReason: 'database_conflict',
      issues: ['database_payload_conflict'],
      conflictingFields: ['city'],
    });
  });

  it('keeps both CSV and database conflict diagnostics', () => {
    const records = classify(
      [
        companyRow,
        'c_001001,Changed,Restaurant,Moscow,Address,4.5,10,https://example.com,+79991234567',
      ],
      [existingCompany({ city: 'Kazan' })],
    );

    expect(records[0]).toMatchObject({
      importStatus: 'quarantined',
      classificationReason: 'csv_conflict',
      issues: expect.arrayContaining([
        'conflicting_source_id_in_file',
        'database_payload_conflict',
      ]),
      conflictingFields: expect.arrayContaining(['name', 'city']),
    });
  });

  it('quarantines suspicious high-range IDs without rejecting ordinary new IDs', () => {
    const [ordinary, suspicious] = classify([
      companyRow,
      'c_900006,Suspicious,Services,Moscow,Address,4,5,,',
    ]);

    expect(ordinary.importStatus).toBe('accepted');
    expect(suspicious).toMatchObject({
      importStatus: 'quarantined',
      classificationReason: 'suspicious_source_id',
      issues: ['suspicious_source_id_range'],
    });
  });

  it('reports shared sites as warnings without using them for deduplication', () => {
    const [first, second] = classify([
      companyRow,
      'c_001002,Second,Services,Moscow,Address,4,5,https://example.com,+79991234568',
    ]);

    expect(first.importStatus).toBe('accepted');
    expect(second.importStatus).toBe('accepted');
    expect(first.warnings).toContain('site_shared_by_multiple_source_ids');
    expect(second.warnings).toContain('site_shared_by_multiple_source_ids');
  });

  it('preserves the status-count invariant including invalid and blank rows', () => {
    const records = classify([
      companyRow,
      companyRow,
      'c_001002,Bad,Services,Moscow,Address,N/A,many,,,',
      ',,,,,,,,',
    ]);
    const counts = records.reduce<Record<string, number>>((result, record) => {
      result[record.importStatus] = (result[record.importStatus] ?? 0) + 1;
      return result;
    }, {});

    expect(Object.values(counts).reduce((sum, count) => sum + count, 0)).toBe(records.length);
    expect(counts).toMatchObject({ accepted: 1, duplicate: 1, quarantined: 1, blank: 1 });
  });
});
