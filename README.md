# Company Data Explorer

Тестовое задание Polza Agency: импорт недокументированной выгрузки компаний в PostgreSQL, аналитические SQL-запросы, серверный каталог на Next.js и безопасный разбор проблемного `review.csv`.

## Что реализовано

- PostgreSQL 17 в Docker Compose;
- строгая валидация 20 JSON-страниц и дедупликация по `source_id`;
- транзакционный идемпотентный импорт с обнаружением конфликтов;
- B-tree индексы под стабильную сортировку каталога `(name, source_id)` и фильтр города `(city, name, source_id)`, а также GIN trigram индекс по `name`;
- три требуемых запроса в [`queries.sql`](queries.sql);
- `/companies` на Next.js App Router как Server Component;
- поиск, фильтр города и серверная пагинация через URL-параметры;
- сегментный error boundary и безопасный вывод внешних ссылок;
- staging/quarantine pipeline для `review.csv`;
- unit- и PostgreSQL integration-тесты, включая настоящий rollback;
- подробный отчёт [`ANOMALIES.md`](ANOMALIES.md).

## Требования

- Node.js `>=20.12`;
- npm;
- Docker Desktop с запущенным Linux daemon.

Решение проверено на Node.js `v24.18.0`, npm `11.2.0`, PostgreSQL `17` и Docker Desktop `4.79.0`.

## Исходные данные

Исходные файлы задания уже находятся в `data/raw`:

```text
data/raw/page_001.json
...
data/raw/page_020.json
data/raw/review.csv
```

Каталог `data/raw` добавлен в репозиторий, чтобы импорт и проверки воспроизводились сразу после клонирования. Исходный архив и любые дополнительные файлы в `data/` остаются игнорируемыми. SHA-256 исследованного архива: `754078681E565D0EB54E22B1B9832485DB3E340EE66BEA4DF645C6D12AB5F2D8`.

## Быстрый запуск

PowerShell из корня репозитория:

```powershell
npm ci
Copy-Item .env.example .env
docker compose up -d --wait
npm run db:migrate:review
npm run db:check
npm run inspect:pages -- --input .\data\raw
npm run import:pages -- --input .\data\raw
npm run inspect:review -- --input .\data\raw\review.csv
npm run import:review -- --input .\data\raw\review.csv
npm run dev
```

Откройте `http://localhost:3000/companies`. Если `.env` уже существует, не перезаписывайте его, но добавьте локальный `TEST_DATABASE_URL` по образцу из `.env.example`; Bash-эквивалент команды копирования — `cp .env.example .env`.

`schema.sql` автоматически применяется при создании чистого Docker volume. Команда `db:migrate:review` повторяемая и нужна, чтобы существующая локальная база получила новую схему staging-импорта; legacy-строки после миграции остаются quarantined до свежего запуска `import:review`. JSON необходимо импортировать раньше CSV, поскольку review-loader сверяет входящие данные с каноническими компаниями.

## Задача 1: JSON → PostgreSQL

Команда предварительной проверки читает все `page_*.json`, проверяет последовательность страниц и показывает статистику без записи в БД:

```powershell
npm run inspect:pages -- --input .\data\raw
```

На предоставленной выгрузке обнаружено 1000 строк, 994 уникальных `source_id` и 6 точных дублей. Первый импорт сразу после создания схемы даёт:

```json
{
  "filesRead": 20,
  "rowsRead": 1000,
  "uniqueRecords": 994,
  "inputExactDuplicates": 6,
  "inserted": 994,
  "existingIdentical": 0,
  "conflicts": 0,
  "committed": true
}
```

Повторный запуск возвращает `inserted: 0`, `existingIdentical: 994`. Если существующий `source_id` имеет другой payload, импорт завершается ошибкой и откатывает всю транзакцию.

`source_id` используется как первичный ключ. Сайт, телефон и нечёткое совпадение названия не применяются как автоматические ключи дедупликации, поскольку разные компании могут разделять эти значения.

### Аналитические запросы

PowerShell:

```powershell
Get-Content -Raw .\queries.sql | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U company_app -d company_data -f -
```

Bash:

```bash
docker compose exec -T db psql -v ON_ERROR_STOP=1 -U company_app -d company_data -f - < queries.sql
```

В [`queries.sql`](queries.sql) находятся:

1. топ-5 категорий по числу компаний;
2. средний рейтинг по городам среди компаний с 10 и более отзывами;
3. доля компаний с сайтом по категориям.

## Задача 2: `/companies`

Маршрут `/companies` реализован как динамический Server Component Next.js App Router с сегментным error boundary. Данные читаются серверным модулем через параметризованный SQL; `DATABASE_URL` не попадает в клиентский bundle. Поиск по названию, точный фильтр по городу и номер страницы сохраняются в query string. Каталог выводит по 50 строк со стабильной пагинацией; data-access слой ограничивает программный `pageSize` значением 100. Внешняя ссылка отображается только для абсолютного HTTP/HTTPS URL без credentials, а ошибка загрузки показывается без исходного текста исключения.

### Как проверял

Запустил PostgreSQL в Docker, выполнил оба импорта и открыл `/companies` на базе из 1169 компаний, после чего сверил выдачу с SQL-счётчиками. В интерфейсе проверил поиск `Аврора`, город `Москва`, их совместное применение, сброс, пустой результат `ZZZ-no-match` и переходы «Назад»/«Далее» с сохранением query-параметров. Отдельно проверил буквальный поиск `%`, нормализацию некорректного `page`, отсутствующие сайт, телефон и рейтинг, а также доступные имена таблицы и внешних ссылок. В процессе обнаружил, что общий `try/catch` маскировал сбой БД, а лишние кавычки дублировались в screen-reader имени ссылки; оба дефекта исправил и перепроверил. Для проверки восстановления запустил маршрут с недоступной БД, убедился, что fallback не раскрывает строку подключения, восстановил подключение и нажал «Повторить» — страница загрузилась с прежними фильтрами и номером страницы.

Скриншоты сделаны после полного импорта задач 1 и 3:

- [первая страница каталога без фильтров](docs/screenshots/companies-all.png);
- [поиск `Аврора` без фильтра города](docs/screenshots/companies-filtered.png);
- [совместный фильтр по названию и Москве](docs/screenshots/companies-filtered-moscow.png);
- [пустой результат](docs/screenshots/companies-empty.png);
- [вторая страница и элементы пагинации](docs/screenshots/companies-pagination.png).

## Задача 3: `review.csv`

Предварительная проверка CSV не изменяет БД:

```powershell
npm run inspect:review -- --input .\data\raw\review.csv
```

Импорт:

```powershell
npm run import:review -- --input .\data\raw\review.csv
```

Весь файл сначала классифицируется, затем одной транзакцией заменяется staging-срез и продвигаются только `accepted`-строки. Возможные статусы: `accepted`, `duplicate`, `quarantined`, `blank`; исходная CSV-строка, issues и warnings сохраняются в `public.review_records`.

Первый запуск на предоставленном файле:

```json
{
  "rowsRead": 207,
  "acceptedRows": 175,
  "duplicateRows": 9,
  "quarantinedRows": 21,
  "blankRows": 2,
  "companiesInserted": 175,
  "committed": true
}
```

Повторный запуск идемпотентен:

```json
{
  "rowsRead": 207,
  "acceptedRows": 0,
  "duplicateRows": 184,
  "quarantinedRows": 21,
  "blankRows": 2,
  "companiesInserted": 0,
  "committed": true
}
```

Staging хранит результат последнего запуска: 175 ранее принятых компаний при повторе становятся `database_exact`. После полного workflow в `companies` находится 1169 строк — 994 из JSON и 175 из CSV; quarantined-строки и диапазон `c_900xxx` туда не попадают. Все найденные проблемы и способ их обнаружения перечислены в [`ANOMALIES.md`](ANOMALIES.md).

## Проверки

```powershell
npm run format:check
npm run lint
npm run typecheck
npm test
npm run test:integration
npm run test:all
npm run db:check-conflict
npm run build
```

- `npm test` запускает 51 unit-тест в 7 файлах;
- `npm run test:integration` запускает 13 сценариев в 2 файлах на отдельной временной PostgreSQL БД;
- `npm run test:all` последовательно запускает оба набора — всего 64 теста;
- `db:check` проверяет соединение, `pg_trgm`, обязательные таблицы, ограничения и индексы;
- `db:check-conflict` пытается вставить синтетические данные внутри транзакции, вызывает конфликт и доказывает, что probe отсутствует, исходная строка не изменилась, а количество компаний сохранилось;
- production build собирает динамический маршрут `/companies`.

Integration suite требует `TEST_DATABASE_URL`, разрешает только loopback PostgreSQL, создаёт БД со сгенерированным префиксом `cde_test_` и удаляет только её. Пользователь БД должен иметь право `CREATE DATABASE`; это предусмотрено локальным Docker Compose, но обычно недоступно в Supabase.

## Структура

```text
schema.sql
queries.sql
ANOMALIES.md
data/
  raw/
    page_001.json ... page_020.json
    review.csv
docs/
  screenshots/
migrations/
  002-review-import-pipeline.sql
scripts/
  apply-review-migration.ts
  check-conflict.ts
  check-db.ts
  import-pages.ts
  import-review.ts
  inspect-pages.ts
  inspect-review.ts
src/
  app/
    companies/
      error.tsx
      external-url.ts
      page.tsx
      search-params.ts
    globals.css
  db/client.ts
  db/companies.ts
  import/pages/
  import/review/parse.ts
  import/review/classify.ts
  import/review/load.ts
tests/
  companies-error.test.ts
  companies-search-params.test.ts
  external-url.test.ts
  *.test.ts
  integration/
    companies.integration.test.ts
    imports.integration.test.ts
```

## Безопасность и очистка

- локальный `.env`, исходный архив, дополнительные данные и build-артефакты игнорируются Git; `data/raw` намеренно опубликован для воспроизводимости, а из файлов окружения в репозиторий входит только `.env.example`;
- JSON валидируется до записи в `companies`; строки `review.csv` сохраняются в staging/quarantine, а в каноническую таблицу продвигаются только `accepted`-записи;
- SQL с пользовательскими данными параметризован;
- потенциально опасные внешние URL не превращаются в ссылки;
- исходные сообщения серверных ошибок не отображаются в fallback UI; database credentials не попадают в client bundle.

Остановить контейнер без удаления данных:

```powershell
docker compose down
```

`docker compose down -v` удаляет локальный volume PostgreSQL и используется только для осознанного полного сброса.
