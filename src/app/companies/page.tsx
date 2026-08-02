import Link from 'next/link';
import { listCompanyPage, listCompanyCities, type CompanyListItem } from '../../db/companies';
import {
  buildCompaniesHref,
  COMPANY_FILTER_MAX_LENGTH,
  COMPANY_PAGE_SIZE,
  parseCompaniesSearchParams,
  type CompaniesSearchParams,
} from './search-params';
import { getSafeExternalUrl } from './external-url';

export const dynamic = 'force-dynamic';

interface CompaniesPageProps {
  searchParams: Promise<CompaniesSearchParams>;
}

function renderRating(company: CompanyListItem): string {
  return company.rating === null ? '—' : company.rating.toFixed(2);
}

function renderCompanySite(company: CompanyListItem): React.ReactNode {
  const href = getSafeExternalUrl(company.site);

  if (href === null) {
    return '—';
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Открыть сайт компании ${company.name} в новой вкладке`}
    >
      Открыть <span aria-hidden="true">↗</span>
    </a>
  );
}

export default async function CompaniesPage({
  searchParams,
}: CompaniesPageProps): Promise<React.ReactElement> {
  const params = await searchParams;
  const query = parseCompaniesSearchParams(params);
  const { name, city, page } = query;

  const [companyPage, cities] = await Promise.all([
    listCompanyPage({ name, city, page, pageSize: COMPANY_PAGE_SIZE }),
    listCompanyCities(),
  ]);
  const { items: companies } = companyPage;
  const cityIsUnknown = city !== '' && !cities.includes(city);
  const hasActiveQuery = name !== '' || city !== '' || companyPage.page > 1;
  const previousHref = buildCompaniesHref(query, companyPage.page - 1);
  const nextHref = buildCompaniesHref(query, companyPage.page + 1);

  return (
    <main className="catalog-shell">
      <header className="catalog-header">
        <div>
          <Link className="back-link" href="/">
            ← На главную
          </Link>
          <p className="eyebrow">PostgreSQL directory</p>
          <h1>Компании</h1>
          <p className="catalog-subtitle" aria-live="polite">
            Страница {companyPage.page} · показано записей: {companies.length}
          </p>
        </div>
      </header>

      <form className="filters" method="get" action="/companies">
        <label>
          <span>Название</span>
          <input
            name="name"
            type="search"
            defaultValue={name}
            maxLength={COMPANY_FILTER_MAX_LENGTH}
            placeholder="Например, Альфа"
          />
        </label>

        <label>
          <span>Город</span>
          <select name="city" defaultValue={city}>
            <option value="">Все города</option>
            {cityIsUnknown && <option value={city}>{city} — нет в справочнике</option>}
            {cities.map((cityOption) => (
              <option key={cityOption} value={cityOption}>
                {cityOption}
              </option>
            ))}
          </select>
        </label>

        <button type="submit">Найти</button>
        {hasActiveQuery && (
          <Link className="reset-link" href="/companies">
            Сбросить
          </Link>
        )}
      </form>

      <div className="table-card">
        {companies.length === 0 ? (
          <p className="empty-state">
            {companyPage.page > 1
              ? 'На этой странице компаний нет. Вернитесь на предыдущую страницу.'
              : name || city
                ? 'По заданным фильтрам компании не найдены.'
                : 'В базе пока нет компаний.'}
          </p>
        ) : (
          <>
            {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to focus the horizontal scroll container. */}
            <section className="table-scroll" aria-label="Таблица компаний" tabIndex={0}>
              <table>
                <caption className="visually-hidden">
                  Компании, соответствующие выбранным фильтрам, страница {companyPage.page}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Название</th>
                    <th scope="col">Категория</th>
                    <th scope="col">Город</th>
                    <th scope="col">Адрес</th>
                    <th scope="col">Рейтинг</th>
                    <th scope="col">Отзывы</th>
                    <th scope="col">Сайт</th>
                    <th scope="col">Телефон</th>
                  </tr>
                </thead>
                <tbody>
                  {companies.map((company) => (
                    <tr key={company.sourceId}>
                      <td className="company-name">{company.name}</td>
                      <td>{company.category}</td>
                      <td>{company.city}</td>
                      <td>{company.address}</td>
                      <td>{renderRating(company)}</td>
                      <td>{company.reviewsCount}</td>
                      <td>{renderCompanySite(company)}</td>
                      <td>{company.phone ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        )}
      </div>

      <nav className="pagination" aria-label="Навигация по страницам компаний">
        {companyPage.hasPreviousPage ? (
          <Link className="pagination-link" href={previousHref}>
            ← Назад
          </Link>
        ) : (
          <span className="pagination-disabled" aria-disabled="true">
            ← Назад
          </span>
        )}

        <span className="pagination-status" aria-current="page">
          Страница {companyPage.page}
        </span>

        {companyPage.hasNextPage ? (
          <Link className="pagination-link" href={nextHref}>
            Далее →
          </Link>
        ) : (
          <span className="pagination-disabled" aria-disabled="true">
            Далее →
          </span>
        )}
      </nav>
    </main>
  );
}
