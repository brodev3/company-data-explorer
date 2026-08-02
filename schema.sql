BEGIN;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS public.companies (
    source_id text PRIMARY KEY,
    name text NOT NULL,
    category text NOT NULL,
    city text NOT NULL,
    address text NOT NULL,
    rating numeric,
    reviews_count integer NOT NULL,
    site text,
    phone text,
    source_file text NOT NULL,
    source_row integer NOT NULL,
    imported_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT companies_source_id_format
        CHECK (source_id ~ '^c_[0-9]{6}$'),
    CONSTRAINT companies_name_not_blank
        CHECK (btrim(name) <> ''),
    CONSTRAINT companies_category_not_blank
        CHECK (btrim(category) <> ''),
    CONSTRAINT companies_city_not_blank
        CHECK (btrim(city) <> ''),
    CONSTRAINT companies_address_not_blank
        CHECK (btrim(address) <> ''),
    CONSTRAINT companies_rating_range
        CHECK (rating IS NULL OR rating BETWEEN 0 AND 5),
    CONSTRAINT companies_reviews_count_non_negative
        CHECK (reviews_count >= 0),
    CONSTRAINT companies_site_not_blank
        CHECK (site IS NULL OR btrim(site) <> ''),
    CONSTRAINT companies_phone_not_blank
        CHECK (phone IS NULL OR btrim(phone) <> ''),
    CONSTRAINT companies_source_file_not_blank
        CHECK (btrim(source_file) <> ''),
    CONSTRAINT companies_source_row_positive
        CHECK (source_row > 0)
);

-- The primary key already provides a B-tree index for source_id lookups and deduplication.
-- These indexes match the stable ORDER BY used by /companies, with and without a city filter.
CREATE INDEX IF NOT EXISTS companies_name_source_id_idx
    ON public.companies (name, source_id);

CREATE INDEX IF NOT EXISTS companies_city_name_source_id_idx
    ON public.companies (city, name, source_id);

-- Supports the case-insensitive substring search required by /companies.
CREATE INDEX IF NOT EXISTS companies_name_trgm_idx
    ON public.companies
    USING gin (name gin_trgm_ops);

CREATE TABLE IF NOT EXISTS public.review_records (
    import_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    source_file text NOT NULL,
    source_row integer NOT NULL,
    raw_record text NOT NULL,
    source_id text NOT NULL,
    name text NOT NULL,
    category text NOT NULL,
    city text NOT NULL,
    address text NOT NULL,
    rating_raw text NOT NULL,
    reviews_count_raw text NOT NULL,
    site text NOT NULL,
    phone text NOT NULL,
    parsed_rating numeric,
    parsed_reviews_count integer,
    import_status text NOT NULL,
    classification_reason text NOT NULL,
    issues text[] NOT NULL DEFAULT ARRAY[]::text[],
    warnings text[] NOT NULL DEFAULT ARRAY[]::text[],
    duplicate_of_row integer,
    conflicting_fields text[] NOT NULL DEFAULT ARRAY[]::text[],
    imported_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT review_records_source_file_not_blank
        CHECK (btrim(source_file) <> ''),
    CONSTRAINT review_records_source_row_positive
        CHECK (source_row > 0),
    CONSTRAINT review_records_rating_range
        CHECK (parsed_rating IS NULL OR parsed_rating BETWEEN 0 AND 5),
    CONSTRAINT review_records_reviews_non_negative
        CHECK (parsed_reviews_count IS NULL OR parsed_reviews_count >= 0),
    CONSTRAINT review_records_duplicate_row_positive
        CHECK (duplicate_of_row IS NULL OR duplicate_of_row > 0),
    CONSTRAINT review_records_status_valid
        CHECK (import_status IN ('accepted', 'duplicate', 'quarantined', 'blank')),
    CONSTRAINT review_records_reason_valid
        CHECK (classification_reason IN (
            'new_company',
            'csv_exact',
            'database_exact',
            'validation_failed',
            'csv_conflict',
            'database_conflict',
            'suspicious_source_id',
            'empty_row'
        )),
    CONSTRAINT review_records_classification_consistent
        CHECK (
            (import_status = 'accepted' AND classification_reason = 'new_company')
            OR (import_status = 'duplicate' AND classification_reason IN ('csv_exact', 'database_exact'))
            OR (import_status = 'quarantined' AND classification_reason IN (
                'validation_failed',
                'csv_conflict',
                'database_conflict',
                'suspicious_source_id'
            ))
            OR (import_status = 'blank' AND classification_reason = 'empty_row')
        ),
    CONSTRAINT review_records_issues_consistent
        CHECK (
            (import_status IN ('accepted', 'duplicate') AND cardinality(issues) = 0)
            OR (import_status = 'quarantined' AND cardinality(issues) > 0)
            OR (import_status = 'blank' AND issues @> ARRAY['empty_row']::text[])
        )
);

CREATE INDEX IF NOT EXISTS review_records_source_id_idx
    ON public.review_records (source_id);

CREATE INDEX IF NOT EXISTS review_records_status_idx
    ON public.review_records (import_status);

COMMIT;
