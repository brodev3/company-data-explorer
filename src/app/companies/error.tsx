'use client';

import { useEffect } from 'react';

interface CompaniesErrorProps {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}

export default function CompaniesError({
  error,
  unstable_retry,
}: CompaniesErrorProps): React.ReactElement {
  useEffect(() => {
    console.error('[companies] route failed', {
      digest: error.digest ?? 'unavailable',
    });
  }, [error.digest]);

  return (
    <main className="page-shell">
      <section
        className="hero-card error-card"
        role="alert"
        aria-labelledby="companies-error-title"
      >
        <p className="eyebrow">Unexpected error</p>
        <h1 id="companies-error-title">Не удалось загрузить компании</h1>
        <p className="lead">
          Произошла временная ошибка. Проверьте подключение к базе и повторите попытку.
        </p>
        <button className="primary-button" type="button" onClick={unstable_retry}>
          Повторить
        </button>
      </section>
    </main>
  );
}
