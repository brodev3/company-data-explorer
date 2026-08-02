import { describe, expect, it } from 'vitest';

import { parseReviewCsv } from '../src/import/review/parse';

const header = 'id,name,category,city,address,rating,reviews_count,site,phone';

describe('parseReviewCsv', () => {
  it('parses quoted commas and keeps raw optional fields', () => {
    const csv = [
      header,
      'c_000001,Test company,Restaurant,Moscow,"Garden street, 1",4.5,10,,',
    ].join('\n');

    const [record] = parseReviewCsv(csv);

    expect(record).toMatchObject({
      sourceRow: 2,
      sourceId: 'c_000001',
      address: 'Garden street, 1',
      parsedRating: 4.5,
      parsedReviewsCount: 10,
      validationIssues: [],
      isBlank: false,
    });
    expect(record.warnings).toEqual(expect.arrayContaining(['missing_site', 'missing_phone']));
  });

  it('keeps malformed values and blank physical rows for classification', () => {
    const csv = [
      header,
      'c_001001,Test,Restaurant,Moscow,Address,N/A,many,,',
      '',
      'c_001002,Second,Services,Moscow,Address,4,1,,',
    ].join('\n');

    const records = parseReviewCsv(csv);

    expect(records).toHaveLength(3);
    expect(records[0].validationIssues).toEqual(
      expect.arrayContaining(['invalid_rating', 'invalid_reviews_count']),
    );
    expect(records[1]).toMatchObject({
      sourceRow: 3,
      isBlank: true,
      rawValues: [''],
    });
  });

  it('preserves the complete raw row when the column count is wrong', () => {
    const csv = [header, 'c_001001,Test,Restaurant,Moscow,Address,4.2,3,,,unexpected'].join('\n');

    const [record] = parseReviewCsv(csv);

    expect(record.rawValues).toHaveLength(10);
    expect(record.rawValues[9]).toBe('unexpected');
    expect(record.rawRecord).toContain('unexpected');
    expect(record.validationIssues).toContain('column_count_10');
  });

  it('detects invalid contacts, ranges and mojibake', () => {
    const mojibakeName = '\u0420\u045A\u0420\u0455\u0421\u0403\u0420\u0454\u0420\u0406\u0420\u00B0';
    const csv = [
      header,
      `c_001001,${mojibakeName},Restaurant,Moscow,Address,7.2,-10,https://,+7`,
    ].join('\n');

    const [record] = parseReviewCsv(csv);

    expect(record.validationIssues).toEqual(
      expect.arrayContaining([
        'mojibake_name',
        'rating_out_of_range',
        'reviews_count_out_of_range',
        'invalid_site',
        'invalid_phone',
      ]),
    );
  });

  it('quarantines a reviews count that cannot fit a PostgreSQL integer', () => {
    const csv = [header, 'c_001001,Test,Restaurant,Moscow,Address,4.2,2147483648,,'].join('\n');

    const [record] = parseReviewCsv(csv);

    expect(record.parsedReviewsCount).toBeNull();
    expect(record.validationIssues).toContain('reviews_count_out_of_range');
  });

  it('rejects malformed CSV grammar and an unexpected header', () => {
    expect(() => parseReviewCsv(`${header}\n"unterminated`)).toThrow();
    expect(() => parseReviewCsv('id,name\n1,2')).toThrow(/Unexpected review\.csv header/);
  });
});
