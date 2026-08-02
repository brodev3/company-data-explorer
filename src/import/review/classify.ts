import type { ParsedReviewRecord } from './parse';

export type ReviewImportStatus = 'accepted' | 'duplicate' | 'quarantined' | 'blank';

export type ReviewClassificationReason =
  | 'new_company'
  | 'csv_exact'
  | 'database_exact'
  | 'validation_failed'
  | 'csv_conflict'
  | 'database_conflict'
  | 'suspicious_source_id'
  | 'empty_row';

export interface ExistingCompany {
  sourceId: string;
  name: string;
  category: string;
  city: string;
  address: string;
  rating: number | null;
  reviewsCount: number;
  site: string | null;
  phone: string | null;
}

export interface ReviewClassificationContext {
  existingCompanies: readonly ExistingCompany[];
  primaryCities: readonly string[];
}

export interface ReviewCompanyCandidate {
  sourceId: string;
  name: string;
  category: string;
  city: string;
  address: string;
  rating: number | null;
  reviewsCount: number;
  site: string | null;
  phone: string | null;
  sourceRow: number;
}

export interface ClassifiedReviewRecord extends ParsedReviewRecord {
  importStatus: ReviewImportStatus;
  classificationReason: ReviewClassificationReason;
  issues: string[];
  duplicateOfRow: number | null;
  conflictingFields: string[];
}

const comparableFields = [
  'name',
  'category',
  'city',
  'address',
  'rating',
  'reviewsCount',
  'site',
  'phone',
] as const satisfies readonly (keyof ReviewCompanyCandidate)[];

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function addWarning(warningsByIndex: string[][], index: number, warning: string): void {
  warningsByIndex[index].push(warning);
}

function normalizedSourceId(record: ParsedReviewRecord): string {
  return record.sourceId.trim();
}

function normalizedSite(record: ParsedReviewRecord): string | null {
  const site = record.site.trim();
  return site === '' ? null : site;
}

function payloadFingerprint(record: ParsedReviewRecord): string {
  return JSON.stringify({
    sourceId: normalizedSourceId(record),
    name: record.name.trim(),
    category: record.category.trim(),
    city: record.city.trim(),
    address: record.address.trim(),
    rating: record.parsedRating ?? `raw:${record.ratingRaw.trim()}`,
    reviewsCount: record.parsedReviewsCount ?? `raw:${record.reviewsCountRaw.trim()}`,
    site: normalizedSite(record),
    phone: record.phone.trim() || null,
    extraValues: record.rawValues.slice(9).map((value) => value.trim()),
  });
}

function csvConflictingFields(
  records: readonly ParsedReviewRecord[],
  indexes: readonly number[],
): string[] {
  const fields: Array<readonly [string, (record: ParsedReviewRecord) => unknown]> = [
    ['name', (record) => record.name.trim()],
    ['category', (record) => record.category.trim()],
    ['city', (record) => record.city.trim()],
    ['address', (record) => record.address.trim()],
    ['rating', (record) => record.parsedRating ?? `raw:${record.ratingRaw.trim()}`],
    [
      'reviews_count',
      (record) => record.parsedReviewsCount ?? `raw:${record.reviewsCountRaw.trim()}`,
    ],
    ['site', (record) => normalizedSite(record)],
    ['phone', (record) => record.phone.trim() || null],
    ['extra_values', (record) => record.rawValues.slice(9).map((value) => value.trim())],
  ];

  return fields
    .filter(([, select]) => {
      const values = new Set(indexes.map((index) => JSON.stringify(select(records[index]))));
      return values.size > 1;
    })
    .map(([field]) => field);
}

function isSuspiciousSourceId(sourceId: string): boolean {
  const numericPart = Number(sourceId.slice(2));
  return Number.isInteger(numericPart) && numericPart >= 900_000;
}

export function toReviewCompanyCandidate(
  record: ParsedReviewRecord,
): ReviewCompanyCandidate | null {
  if (
    record.isBlank ||
    record.validationIssues.length > 0 ||
    record.parsedReviewsCount === null ||
    !/^c_\d{6}$/.test(normalizedSourceId(record))
  ) {
    return null;
  }

  return {
    sourceId: normalizedSourceId(record),
    name: record.name.trim(),
    category: record.category.trim(),
    city: record.city.trim(),
    address: record.address.trim(),
    rating: record.parsedRating,
    reviewsCount: record.parsedReviewsCount,
    site: normalizedSite(record),
    phone: record.phone.trim() || null,
    sourceRow: record.sourceRow,
  };
}

function changedFields(candidate: ReviewCompanyCandidate, existing: ExistingCompany): string[] {
  return comparableFields.filter((field) => candidate[field] !== existing[field]);
}

function withClassification(
  record: ParsedReviewRecord,
  importStatus: ReviewImportStatus,
  classificationReason: ReviewClassificationReason,
  issues: readonly string[],
  warnings: readonly string[],
  duplicateOfRow: number | null = null,
  conflictingFields: readonly string[] = [],
): ClassifiedReviewRecord {
  return {
    ...record,
    importStatus,
    classificationReason,
    issues: unique(issues),
    warnings: unique(warnings),
    duplicateOfRow,
    conflictingFields: unique(conflictingFields),
  };
}

function addSharedSiteWarnings(
  records: readonly ParsedReviewRecord[],
  warningsByIndex: string[][],
): void {
  const indexesBySite = new Map<string, number[]>();

  records.forEach((record, index) => {
    const site = normalizedSite(record);
    if (record.isBlank || site === null || record.validationIssues.includes('invalid_site')) {
      return;
    }

    const indexes = indexesBySite.get(site) ?? [];
    indexes.push(index);
    indexesBySite.set(site, indexes);
  });

  for (const indexes of indexesBySite.values()) {
    const sourceIds = new Set(indexes.map((index) => normalizedSourceId(records[index])));
    if (sourceIds.size < 2) {
      continue;
    }

    for (const index of indexes) {
      addWarning(warningsByIndex, index, 'site_shared_by_multiple_source_ids');
    }
  }
}

function addCityWarnings(
  records: readonly ParsedReviewRecord[],
  primaryCityValues: readonly string[],
  warningsByIndex: string[][],
): void {
  const primaryCities = new Set(primaryCityValues);
  const primaryCitiesLowerCase = new Set(
    [...primaryCities].map((city) => city.toLocaleLowerCase('ru-RU')),
  );

  records.forEach((record, index) => {
    if (record.isBlank || record.city.trim() === '') {
      return;
    }

    const city = record.city.trim();
    if (primaryCities.has(city)) {
      return;
    }

    if (primaryCitiesLowerCase.has(city.toLocaleLowerCase('ru-RU'))) {
      addWarning(warningsByIndex, index, 'city_case_differs_from_primary_export');
    } else {
      addWarning(warningsByIndex, index, 'city_not_seen_in_primary_export');
    }
  });
}

export function classifyReviewRecords(
  records: readonly ParsedReviewRecord[],
  context: ReviewClassificationContext,
): ClassifiedReviewRecord[] {
  const existingById = new Map(
    context.existingCompanies.map((company) => [company.sourceId, company] as const),
  );
  const warningsByIndex = records.map((record) => [...record.warnings]);
  const result: Array<ClassifiedReviewRecord | undefined> = new Array(records.length);
  const indexesBySourceId = new Map<string, number[]>();

  addSharedSiteWarnings(records, warningsByIndex);
  addCityWarnings(records, context.primaryCities, warningsByIndex);

  records.forEach((record, index) => {
    if (record.isBlank) {
      result[index] = withClassification(
        record,
        'blank',
        'empty_row',
        ['empty_row'],
        warningsByIndex[index],
      );
      return;
    }

    const sourceId = normalizedSourceId(record);
    if (!/^c_\d{6}$/.test(sourceId)) {
      result[index] = withClassification(
        record,
        'quarantined',
        'validation_failed',
        record.validationIssues,
        warningsByIndex[index],
      );
      return;
    }

    const indexes = indexesBySourceId.get(sourceId) ?? [];
    indexes.push(index);
    indexesBySourceId.set(sourceId, indexes);
  });

  for (const [sourceId, indexes] of indexesBySourceId) {
    const fingerprints = new Set(indexes.map((index) => payloadFingerprint(records[index])));
    const hasConflictingRows = fingerprints.size > 1;
    const fileConflictingFields = hasConflictingRows ? csvConflictingFields(records, indexes) : [];
    const hasInvalidRow = indexes.some((index) => records[index].validationIssues.length > 0);
    const suspiciousSourceId = isSuspiciousSourceId(sourceId);
    const existing = existingById.get(sourceId);
    const databaseDifferences = existing
      ? unique(
          indexes.flatMap((index) => {
            const candidate = toReviewCompanyCandidate(records[index]);
            return candidate === null ? [] : changedFields(candidate, existing);
          }),
        )
      : [];
    const firstSourceRow = records[indexes[0]].sourceRow;

    for (const [occurrence, index] of indexes.entries()) {
      const record = records[index];
      const issues = [...record.validationIssues];
      const duplicateOfRow = occurrence > 0 ? firstSourceRow : null;

      if (hasConflictingRows) {
        issues.push('conflicting_source_id_in_file');
      }
      if (hasInvalidRow && record.validationIssues.length === 0) {
        issues.push('related_invalid_duplicate');
      }
      if (suspiciousSourceId) {
        issues.push('suspicious_source_id_range');
      }
      if (databaseDifferences.length > 0) {
        issues.push('database_payload_conflict');
      }

      if (issues.length > 0) {
        const classificationReason: ReviewClassificationReason = hasConflictingRows
          ? 'csv_conflict'
          : suspiciousSourceId
            ? 'suspicious_source_id'
            : databaseDifferences.length > 0
              ? 'database_conflict'
              : 'validation_failed';
        result[index] = withClassification(
          record,
          'quarantined',
          classificationReason,
          issues,
          warningsByIndex[index],
          duplicateOfRow,
          [...fileConflictingFields, ...databaseDifferences],
        );
      } else if (existing) {
        result[index] = withClassification(
          record,
          'duplicate',
          occurrence > 0 ? 'csv_exact' : 'database_exact',
          [],
          warningsByIndex[index],
          duplicateOfRow,
        );
      } else if (occurrence > 0) {
        result[index] = withClassification(
          record,
          'duplicate',
          'csv_exact',
          [],
          warningsByIndex[index],
          duplicateOfRow,
        );
      } else {
        result[index] = withClassification(
          record,
          'accepted',
          'new_company',
          [],
          warningsByIndex[index],
        );
      }
    }
  }

  return result.map((record, index) => {
    if (record === undefined) {
      throw new Error(`Review row ${records[index].sourceRow} was not classified`);
    }
    return record;
  });
}
