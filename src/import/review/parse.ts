import { parse } from 'csv-parse/sync';

import { POSTGRES_INTEGER_MAX } from '../../db/limits';

export const REVIEW_HEADERS = [
  'id',
  'name',
  'category',
  'city',
  'address',
  'rating',
  'reviews_count',
  'site',
  'phone',
] as const;

interface CsvRecord {
  record: string[];
  raw: string;
  info: {
    lines: number;
  };
}

export interface ParsedReviewRecord {
  sourceRow: number;
  rawRecord: string;
  rawValues: string[];
  sourceId: string;
  name: string;
  category: string;
  city: string;
  address: string;
  ratingRaw: string;
  reviewsCountRaw: string;
  site: string;
  phone: string;
  parsedRating: number | null;
  parsedReviewsCount: number | null;
  validationIssues: string[];
  warnings: string[];
  isBlank: boolean;
}

function parseDecimal(raw: string): number | null {
  const value = raw.trim();
  if (value === '' || !/^-?\d+(?:\.\d+)?$/.test(value)) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseReviewsCount(raw: string): number | null {
  const value = raw.trim();
  if (value === '' || !/^-?\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function isValidHttpUrl(raw: string): boolean {
  const value = raw.trim();
  if (value === '') {
    return true;
  }

  try {
    const url = new URL(value);
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function isValidPhone(raw: string): boolean {
  const value = raw.trim();
  if (value === '') {
    return true;
  }

  const digits = value.replace(/\D/g, '');
  return /^[+\d()\s.-]+$/.test(value) && digits.length >= 10 && digits.length <= 15;
}

function looksLikeMojibake(value: string): boolean {
  if (value.includes('\uFFFD')) {
    return true;
  }

  const compact = value.replace(/\s/g, '');
  const markers = compact.match(/[РС][\u00A0-\u00FF\u0400-\u04FF]/g)?.length ?? 0;
  return markers >= 2 && markers * 4 >= compact.length;
}

function cityLooksLikeAddress(value: string): boolean {
  return /(?:^|[\s,])(?:ул\.?|улица|д\.?|дом|проспект|пр-т|шоссе)(?:[\s,.]|$)/iu.test(value);
}

function addWhitespaceWarning(warnings: string[], field: string, value: string): void {
  if (value !== value.trim()) {
    warnings.push(`surrounding_whitespace_${field}`);
  }
}

function createRecord(
  rawValues: string[],
  rawRecord: string,
  sourceRow: number,
): ParsedReviewRecord {
  const values = [...rawValues];
  while (values.length < REVIEW_HEADERS.length) {
    values.push('');
  }

  const [sourceId, name, category, city, address, ratingRaw, reviewsCountRaw, site, phone] = values;
  const isBlank = rawValues.every((value) => value.trim() === '');
  const validationIssues: string[] = [];
  const warnings: string[] = [];

  if (isBlank) {
    return {
      sourceRow,
      rawRecord,
      rawValues,
      sourceId: sourceId ?? '',
      name: name ?? '',
      category: category ?? '',
      city: city ?? '',
      address: address ?? '',
      ratingRaw: ratingRaw ?? '',
      reviewsCountRaw: reviewsCountRaw ?? '',
      site: site ?? '',
      phone: phone ?? '',
      parsedRating: null,
      parsedReviewsCount: null,
      validationIssues,
      warnings,
      isBlank: true,
    };
  }

  if (rawValues.length !== REVIEW_HEADERS.length) {
    validationIssues.push(`column_count_${rawValues.length}`);
  }

  const fixedValues = [
    sourceId,
    name,
    category,
    city,
    address,
    ratingRaw,
    reviewsCountRaw,
    site,
    phone,
  ].map((value) => value ?? '');
  const [
    fixedSourceId,
    fixedName,
    fixedCategory,
    fixedCity,
    fixedAddress,
    fixedRatingRaw,
    fixedReviewsCountRaw,
    fixedSite,
    fixedPhone,
  ] = fixedValues;

  for (const [field, value] of REVIEW_HEADERS.map(
    (header, index) => [header, fixedValues[index]] as const,
  )) {
    addWhitespaceWarning(warnings, field, value);
  }

  if (!/^c_\d{6}$/.test(fixedSourceId.trim())) {
    validationIssues.push('invalid_source_id_format');
  }

  for (const [value, issue] of [
    [fixedName, 'empty_name'],
    [fixedCategory, 'empty_category'],
    [fixedCity, 'empty_city'],
    [fixedAddress, 'empty_address'],
  ] as const) {
    if (value.trim() === '') {
      validationIssues.push(issue);
    }
  }

  for (const [field, value] of [
    ['name', fixedName],
    ['category', fixedCategory],
    ['city', fixedCity],
    ['address', fixedAddress],
  ] as const) {
    if (looksLikeMojibake(value)) {
      validationIssues.push(`mojibake_${field}`);
    }
  }

  if (cityLooksLikeAddress(fixedCity)) {
    validationIssues.push('city_looks_like_address');
  }
  if (/[A-Za-z]/.test(fixedCity)) {
    warnings.push('city_contains_latin_characters');
  }

  const parsedRating = parseDecimal(fixedRatingRaw);
  if (fixedRatingRaw.trim() === '') {
    warnings.push('missing_rating');
  } else if (parsedRating === null) {
    validationIssues.push('invalid_rating');
  } else if (parsedRating < 0 || parsedRating > 5) {
    validationIssues.push('rating_out_of_range');
  }

  const parsedReviewsCount = parseReviewsCount(fixedReviewsCountRaw);
  if (fixedReviewsCountRaw.trim() === '') {
    validationIssues.push('missing_reviews_count');
  } else if (parsedReviewsCount === null) {
    validationIssues.push('invalid_reviews_count');
  } else if (parsedReviewsCount < 0 || parsedReviewsCount > POSTGRES_INTEGER_MAX) {
    validationIssues.push('reviews_count_out_of_range');
  }

  if (fixedSite.trim() === '') {
    warnings.push('missing_site');
  } else if (!isValidHttpUrl(fixedSite)) {
    validationIssues.push('invalid_site');
  }
  if (fixedPhone.trim() === '') {
    warnings.push('missing_phone');
  } else if (!isValidPhone(fixedPhone)) {
    validationIssues.push('invalid_phone');
  }

  return {
    sourceRow,
    rawRecord,
    rawValues,
    sourceId: fixedSourceId,
    name: fixedName,
    category: fixedCategory,
    city: fixedCity,
    address: fixedAddress,
    ratingRaw: fixedRatingRaw,
    reviewsCountRaw: fixedReviewsCountRaw,
    site: fixedSite,
    phone: fixedPhone,
    parsedRating:
      parsedRating !== null && parsedRating >= 0 && parsedRating <= 5 ? parsedRating : null,
    parsedReviewsCount:
      parsedReviewsCount !== null &&
      parsedReviewsCount >= 0 &&
      parsedReviewsCount <= POSTGRES_INTEGER_MAX
        ? parsedReviewsCount
        : null,
    validationIssues: [...new Set(validationIssues)],
    warnings: [...new Set(warnings)],
    isBlank: false,
  };
}

export function parseReviewCsv(content: string): ParsedReviewRecord[] {
  const rows = parse(content, {
    bom: true,
    info: true,
    max_record_size: 1_000_000,
    raw: true,
    relax_column_count: true,
    skip_empty_lines: false,
  }) as unknown as CsvRecord[];

  const [header, ...dataRows] = rows;
  if (
    !header ||
    header.record.length !== REVIEW_HEADERS.length ||
    header.record.some((value, index) => value !== REVIEW_HEADERS[index])
  ) {
    throw new Error(`Unexpected review.csv header: ${header?.record.join(',') ?? '<empty>'}`);
  }

  let previousEndLine = header.info.lines;
  return dataRows.map((row) => {
    const sourceRow = previousEndLine + 1;
    previousEndLine = row.info.lines;
    return createRecord(row.record, row.raw, sourceRow);
  });
}
