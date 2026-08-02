-- 1. Top-5 categories by number of unique companies.
SELECT
    category,
    COUNT(*) AS company_count
FROM public.companies
GROUP BY category
ORDER BY company_count DESC, category ASC
LIMIT 5;


-- 2. Average rating by city for companies with at least 10 reviews.
-- Companies without a rating are excluded explicitly from the average.
SELECT
    city,
    ROUND(AVG(rating), 2) AS average_rating,
    COUNT(*) AS rated_company_count
FROM public.companies
WHERE reviews_count >= 10
  AND rating IS NOT NULL
GROUP BY city
ORDER BY average_rating DESC, city ASC;


-- 3. Website share by category, expressed as a percentage.
SELECT
    category,
    COUNT(*) AS company_count,
    COUNT(*) FILTER (WHERE site IS NOT NULL) AS companies_with_site,
    ROUND(
        100.0 * COUNT(*) FILTER (WHERE site IS NOT NULL) / COUNT(*),
        2
    ) AS website_share_percent
FROM public.companies
GROUP BY category
ORDER BY website_share_percent DESC, category ASC;
