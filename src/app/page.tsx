import Link from 'next/link';

export default function HomePage(): React.ReactElement {
  return (
    <main className="page-shell">
      <section className="hero-card">
        <p className="eyebrow">Company Data Explorer</p>
        <h1>Каталог компаний</h1>
        <p className="lead">Поиск и фильтрация компаний из загруженной PostgreSQL-базы.</p>
        <Link className="primary-link" href="/companies">
          Открыть каталог
        </Link>
      </section>
    </main>
  );
}
