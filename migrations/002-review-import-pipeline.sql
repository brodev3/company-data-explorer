BEGIN;

ALTER TABLE public.review_records
    DROP CONSTRAINT IF EXISTS review_records_status_valid;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'review_records'
          AND column_name = 'parse_status'
    ) AND NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'review_records'
          AND column_name = 'import_status'
    ) THEN
        ALTER TABLE public.review_records RENAME COLUMN parse_status TO import_status;
    END IF;
END
$$;

ALTER TABLE public.review_records
    ADD COLUMN IF NOT EXISTS source_file text NOT NULL DEFAULT 'review.csv',
    ADD COLUMN IF NOT EXISTS raw_record text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS classification_reason text,
    ADD COLUMN IF NOT EXISTS issues text[] NOT NULL DEFAULT ARRAY[]::text[],
    ADD COLUMN IF NOT EXISTS warnings text[] NOT NULL DEFAULT ARRAY[]::text[],
    ADD COLUMN IF NOT EXISTS duplicate_of_row integer,
    ADD COLUMN IF NOT EXISTS conflicting_fields text[] NOT NULL DEFAULT ARRAY[]::text[];

UPDATE public.review_records
SET
    import_status = CASE WHEN import_status = 'blank' THEN 'blank' ELSE 'quarantined' END,
    classification_reason = CASE
        WHEN import_status = 'blank' THEN 'empty_row'
        ELSE 'validation_failed'
    END,
    issues = CASE
        WHEN import_status = 'blank' THEN ARRAY['empty_row']::text[]
        ELSE ARRAY['legacy_record_requires_reimport']::text[]
    END
WHERE import_status IN ('valid', 'invalid', 'blank')
   OR classification_reason IS NULL;

ALTER TABLE public.review_records
    ALTER COLUMN source_file DROP DEFAULT,
    ALTER COLUMN raw_record DROP DEFAULT,
    ALTER COLUMN classification_reason SET NOT NULL,
    DROP COLUMN IF EXISTS anomaly_reason;

ALTER TABLE public.review_records
    DROP CONSTRAINT IF EXISTS review_records_source_file_not_blank,
    DROP CONSTRAINT IF EXISTS review_records_duplicate_row_positive,
    DROP CONSTRAINT IF EXISTS review_records_reason_valid,
    DROP CONSTRAINT IF EXISTS review_records_classification_consistent,
    DROP CONSTRAINT IF EXISTS review_records_issues_consistent;

ALTER TABLE public.review_records
    ADD CONSTRAINT review_records_source_file_not_blank
        CHECK (btrim(source_file) <> ''),
    ADD CONSTRAINT review_records_duplicate_row_positive
        CHECK (duplicate_of_row IS NULL OR duplicate_of_row > 0),
    ADD CONSTRAINT review_records_status_valid
        CHECK (import_status IN ('accepted', 'duplicate', 'quarantined', 'blank')),
    ADD CONSTRAINT review_records_reason_valid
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
    ADD CONSTRAINT review_records_classification_consistent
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
    ADD CONSTRAINT review_records_issues_consistent
        CHECK (
            (import_status IN ('accepted', 'duplicate') AND cardinality(issues) = 0)
            OR (import_status = 'quarantined' AND cardinality(issues) > 0)
            OR (import_status = 'blank' AND issues @> ARRAY['empty_row']::text[])
        );

DROP INDEX IF EXISTS public.review_records_status_idx;

CREATE INDEX IF NOT EXISTS review_records_source_id_idx
    ON public.review_records (source_id);

CREATE INDEX review_records_status_idx
    ON public.review_records (import_status);

COMMIT;
