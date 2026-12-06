# System Architecture — Tisi

> Статус: v1.0 (2026-12-06). Автор: CTO / архитектор решения.
> Связанные документы: [../decision-log.md](../decision-log.md) (D-002, D-003, D-004, D-005, D-006, D-007, D-013, D-015), [database-design.md](database-design.md), [api-specification.md](api-specification.md), [backend-architecture.md](backend-architecture.md), [frontend-architecture.md](frontend-architecture.md), [multi-tenancy.md](multi-tenancy.md), [er-diagram.md](er-diagram.md), [integrations.md](integrations.md), [../03-product/user-roles.md](../03-product/user-roles.md), [../06-security/data-protection.md](../06-security/data-protection.md), [../07-development/devops.md](../07-development/devops.md).
>
> Этот документ — **главный источник** для: списка процессов, очередей BullMQ и cron-задач, дизайна WebSocket, модели ячеек (cells), окружений, пути масштабирования и реестра архитектурных решений (ADR). Модули NestJS подробно описаны в [backend-architecture.md](backend-architecture.md), изоляция арендаторов — в [multi-tenancy.md](multi-tenancy.md).

## Содержание

1. [Контекст и архитектурные драйверы](#1-контекст-и-архитектурные-драйверы)
2. [C4 — уровень 1: контекст системы](#2-c4--уровень-1-контекст-системы)
3. [C4 — уровень 2: контейнеры](#3-c4--уровень-2-контейнеры)
4. [C4 — уровень 3: компоненты](#4-c4--уровень-3-компоненты)
5. [Процессы api / worker / scheduler](#5-процессы-api--worker--scheduler)
6. [Ключевые потоки данных](#6-ключевые-потоки-данных)
7. [Transactional outbox](#7-transactional-outbox)
8. [Очереди и фоновые задачи](#8-очереди-и-фоновые-задачи)
9. [Real-time: WebSocket](#9-real-time-websocket)
10. [Ячейки (cells) и резидентность данных](#10-ячейки-cells-и-резидентность-данных)
11. [Окружения и топология развёртывания](#11-окружения-и-топология-развёртывания)
12. [Ёмкость и путь масштабирования](#12-ёмкость-и-путь-масштабирования)
13. [Наблюдаемость, надёжность, DR](#13-наблюдаемость-надёжность-dr)
14. [Реестр архитектурных решений (ADR)](#14-реестр-архитектурных-решений-adr)
15. [Атрибуты качества → тактики → проверка](#15-атрибуты-качества--тактики--проверка)
16. [Открытые вопросы](#16-открытые-вопросы)
17. [Предложения к модели данных](#17-предложения-к-модели-данных)

---

## 1. Контекст и архитектурные драйверы

### 1.1. Что строим

Облачная мультиарендная система для частных стоматологических клиник Казахстана (затем UZ/KG): запись, медкарта с зубной формулой, планы лечения, деньги (касса, долги, Kaspi, фискализация), коммуникации (WhatsApp/SMS/Telegram), склад, CRM, отчёты (D-001). Продаётся по подписке за филиал (D-011). С 12.07.2026 медицинская цифровая система — условие лицензии клиники (D-013), поэтому архитектура с первого дня учитывает требования МЗ РК: хранение в РК, ЭЦП, журналирование доступа, интеграции с национальными контурами ([../../research/raw-legal.md](../../research/raw-legal.md) §2.4–2.5, §8.1).

### 1.2. Архитектурные драйверы

| # | Драйвер | Источник | Архитектурное следствие |
|---|---|---|---|
| DR-1 | Абсолютная изоляция данных клиник | ТЗ 6.2, D-005 | Общая БД + `organization_id` + RLS `FORCE` + составные FK + проверки в репозиториях ([multi-tenancy.md](multi-tenancy.md)) |
| DR-2 | Хранение ПДн пациентов РК только в РК, включая бэкапы, DR, логи с ПДн | ст. 12(2) Закона о ПД, п. 19 ДСМ-30, D-015 ([raw-legal §1.5](../../research/raw-legal.md)) — требует подтверждения юристом в части зеркал/бэкапов | Ячейка `kz1` целиком в ЦОД РК; наблюдаемость (Grafana stack, Sentry) — self-hosted в РК; во внешние SaaS — только данные без ПДн |
| DR-3 | Доступность: простой ≤ 24 ч/год (≈ 99,73 %) | ДСМ-80 ред. 2025 по пересказу ([raw-legal §8.1 п. 10](../../research/raw-legal.md)), D-015 | Две зоны / два ЦОД в РК, синхронная/асинхронная реплика PostgreSQL, отказоустойчивый Redis, stateless API |
| DR-4 | Нет двойного бронирования при параллельных запросах | ТЗ 6.4 | `EXCLUDE USING gist` на уровне БД ([database-design §8.1](database-design.md)), real-time обновление календаря |
| DR-5 | Неизменяемость медицинских и финансовых данных | D-007 | Append-only журналы, версии медзаписей с хэш-цепочкой, сторно; outbox для гарантированной доставки последствий |
| DR-6 | Надёжная асинхронщина: напоминания, фискальные чеки, PDF, импорт | ТЗ 6.14, 6.10 | BullMQ + transactional outbox + идемпотентные обработчики (DMP-01) |
| DR-7 | Работа на телефоне и при плохой сети | D-001, ТЗ 9.1 | Лёгкий SPA, PWA-кэш расписания на сегодня, офлайн-черновики медзаписей в IndexedDB ([frontend-architecture.md](frontend-architecture.md)) |
| DR-8 | Маленькая команда на старте (MVP за 5 месяцев) | D-002, 08-planning | Модульный монолит, один язык (TypeScript) на FE/BE, общий пакет контрактов, минимум инфраструктурных компонентов |
| DR-9 | Экспансия в UZ/KG и, возможно, другие юрисдикции | D-005 | Ячейки (cells) с глобальным каталогом маршрутизации без ПДн |
| DR-10 | Включение в перечень МЦС МЗ РК | D-013 | `RegulatoryModule` с адаптерами национальных систем, ЭЦП через NCALayer/eGov Mobile, печатные формы, журнал доступа к медданным |

### 1.3. Ограничения

- Стек фиксирован D-003: Vue 3 + TypeScript + Vite + Pinia; Node.js 24 LTS + NestJS 11; PostgreSQL 18; Redis 7 (Valkey-совместимый) + BullMQ; Socket.IO; Prisma ORM 7; S3-совместимое хранилище в РК; Gotenberg.
- Инфраструктура — у облачного провайдера с ЦОД в РК. Кандидаты: Yandex Cloud регион «Казахстан» (есть Object Storage, ≈ 16,67 ₸/ГБ·мес Standard, с НДС), PS Cloud, QazCloud, Kazteleport, Hoster.kz ([raw-legal §5.4](../../research/raw-legal.md)). Выбор — по итогам запроса цен и проверки требований к объектам информатизации (открытый вопрос OQ-1).
- Поставщик МЦС — юрлицо-резидент РК, ПО и оборудование в РК (D-015).

### 1.4. Допущения для расчёта ёмкости ([расчёт], пересматриваются после пилотов)

| Параметр | MVP (мес. 6) | Год 1 | Год 3 |
|---|---|---|---|
| Организаций | 100 | 600 | 3 000 |
| Филиалов | 120 | 800 | 4 500 |
| Активных пользователей-сотрудников | 700 | 5 000 | 30 000 |
| Пиковых одновременных сессий (WebSocket) | 300 | 2 000 | 12 000 |
| Записей на приём в день (40 на филиал) | 4 800 | 32 000 | 180 000 |
| Исходящих сообщений в день (~2,5 на запись) | 12 000 | 80 000 | 450 000 |
| Строк `audit_logs` в день (~25 на запись, включая чтения медданных) | 120 000 | 800 000 | 4 500 000 |
| Новых файлов в день (8 снимков/фото на филиал, ~2 МБ) | ~1,9 ГБ | ~13 ГБ | ~72 ГБ |
| Объём файлов к концу периода | ~0,3 ТБ | ~4 ТБ | ~50 ТБ |
| Пиковый RPS API (кабинет) | 50 | 400 | 2 500 |

Вывод: до конца года 1 вся ячейка `kz1` обслуживается одним первичным PostgreSQL (16–32 vCPU, 64–128 ГБ RAM) с репликой; узкие места раньше появятся в файловом хранилище и `audit_logs`, чем в OLTP.

---

## 2. C4 — уровень 1: контекст системы

```mermaid
flowchart TB
  classDef person fill:#08427b,color:#fff,stroke:#052e56
  classDef system fill:#1168bd,color:#fff,stroke:#0b4884
  classDef ext fill:#999,color:#fff,stroke:#6b6b6b
  classDef gov fill:#7a5c00,color:#fff,stroke:#5a4400

  owner([Владелец / управляющий]):::person
  staff([Администратор, врач, ассистент,<br/>бухгалтер, кладовщик]):::person
  patient([Пациент]):::person
  support([Поддержка платформы Tisi]):::person

  tisi[[Tisi — облачная ОС стоматологической клиники<br/>ячейка kz1, ЦОД в РК]]:::system

  wa[WhatsApp Business Platform<br/>Meta Cloud API]:::ext
  sms[SMS-шлюзы<br/>Mobizon, SMSC]:::ext
  tg[Telegram Bot API]:::ext
  mail[SMTP-провайдер]:::ext
  kaspi[Kaspi Pay / Kaspi QR]:::ext
  acq[Эквайринг Halyk / Forte]:::ext
  ofd[Онлайн-ККМ / ОФД<br/>Webkassa, ReKassa]:::ext
  pbx[IP-телефония<br/>Binotel, Zadarma]:::ext
  agg[Агрегаторы записи<br/>2GIS, DOQ.kz-подобные, Google]:::ext
  onec[1С:Бухгалтерия для Казахстана<br/>файловый обмен]:::ext
  ai[AI-анализ снимков<br/>Diagnocat-подобный, этап C]:::ext
  xray[Рентген-ПО в клинике<br/>VistaSoft, Sidexis через tisi-bridge]:::ext

  nca[NCALayer / eGov Mobile<br/>ЭЦП НУЦ РК]:::gov
  moh[Национальные контуры МЗ РК<br/>Нацпаспорт здоровья, платформа ЭЗ, СУР-2<br/>объём — подтвердить с МЗ/РЦЭЗ]:::gov

  owner -->|отчёты, деньги, настройки, подписка| tisi
  staff -->|календарь, медкарта, касса, CRM| tisi
  patient -->|онлайн-запись, подтверждение визита,<br/>подпись согласий| tisi
  support -->|только при открытом доступе,<br/>с аудитом| tisi

  tisi -->|напоминания, подтверждения| wa
  tisi --> sms
  tisi <-->|бот, привязка чата| tg
  tisi -->|системные письма| mail
  tisi <-->|QR/счёт, webhook статуса| kaspi
  tisi <--> acq
  tisi -->|фискальные чеки| ofd
  tisi <-->|click-to-call, события звонков| pbx
  agg -->|заявки на запись| tisi
  tisi -->|выгрузка проводок| onec
  tisi <--> ai
  xray -->|снимки из папки| tisi
  staff -->|подпись врача| nca
  tisi <-->|обмен медданными, REG| moh
```

Границы ответственности:

- **Клиника** — собственник/оператор ПДн пациентов; **Tisi** — третье лицо (обработчик) по договору поручения (D-015, [raw-legal §1.2, §8.3](../../research/raw-legal.md)).
- Персональные данные пациентов не покидают ячейку, кроме: доставки сообщения провайдеру (WhatsApp — трансграничная передача, отражается в согласии пациента — D-015), передачи в национальные системы РК, AI-анализа снимков на этапе C (только при явном согласии и после юридической проверки — [integrations.md](integrations.md)).

---

## 3. C4 — уровень 2: контейнеры

```mermaid
flowchart TB
  classDef fe fill:#2e7d32,color:#fff
  classDef be fill:#1168bd,color:#fff
  classDef data fill:#6a1b9a,color:#fff
  classDef ext fill:#999,color:#fff
  classDef glob fill:#c62828,color:#fff

  subgraph Browser["Браузер / телефон"]
    web["apps/web<br/>Vue 3 SPA кабинета<br/>app.tisi.kz"]:::fe
    booking["apps/booking<br/>Vue 3 онлайн-запись<br/>book.tisi.kz/&lt;slug&gt;"]:::fe
    sw["Service Worker + IndexedDB<br/>кэш расписания, черновики"]:::fe
  end

  subgraph Global["Глобальный control plane (без ПДн пациентов)"]
    dir["directory<br/>NestJS, id.tisi.app<br/>org slug → cell, HMAC(email) → cells"]:::glob
    dirdb[("PostgreSQL tisi_directory")]:::glob
  end

  subgraph Cell["Ячейка kz1 — ЦОД РК (зона A + зона B)"]
    lb["L7 балансировщик / Ingress<br/>TLS 1.3, WAF, rate limit L7"]:::be
    api["api (N реплик)<br/>NestJS: REST /api/v1, /public/v1, /hooks<br/>Socket.IO /ws namespace /app"]:::be
    worker["worker (M реплик)<br/>BullMQ consumers + OutboxRelay (лидер)"]:::be
    sched["scheduler (1 активный)<br/>BullMQ Job Schedulers"]:::be
    gotenberg["gotenberg<br/>HTML → PDF"]:::be
    clamav["clamav (clamd)"]:::be
    pgb["pgbouncer<br/>transaction pooling"]:::data
    pg[("PostgreSQL 18<br/>primary + hot standby<br/>+ read replica (этап B)")]:::data
    redis[("Redis 7 / Valkey<br/>BullMQ, кэш прав, rate limit,<br/>Socket.IO adapter, presence")]:::data
    s3[("S3-совместимое хранилище в РК<br/>bucket tisi-kz1-files / -exports / -backups")]:::data
    obs["Наблюдаемость в РК<br/>OTel Collector → Loki, Tempo, Mimir/Prometheus,<br/>Grafana, Sentry self-hosted"]:::data
  end

  ext["Внешние провайдеры<br/>Meta, SMS, Telegram, Kaspi, Webkassa,<br/>телефония, SMTP"]:::ext
  bridge["tisi-bridge (Windows-агент в клинике)<br/>этап B/C"]:::ext

  web -->|HTTPS JSON, Bearer JWT| lb
  web <-->|WSS Socket.IO| lb
  booking -->|HTTPS /public/v1| lb
  web -->|presigned PUT/GET| s3
  web -.->|до входа: какая ячейка?| dir
  dir --- dirdb
  lb --> api
  api --> pgb --> pg
  worker --> pgb
  sched --> redis
  api --> redis
  worker --> redis
  api --> s3
  worker --> s3
  worker --> gotenberg
  worker --> clamav
  worker -->|HTTPS| ext
  ext -->|webhooks /hooks/:provider/:connection_id| lb
  bridge -->|HTTPS, токен агента| lb
  api -.-> obs
  worker -.-> obs
```

### 3.1. Каталог контейнеров

| Контейнер | Технология | Ответственность | Состояние | Масштабирование |
|---|---|---|---|---|
| `apps/web` | Vue 3, Vite, PrimeVue 4, TanStack Query, Socket.IO client | Кабинет клиники (все роли), PWA | Только кэш на клиенте | CDN/статик-хостинг в РК (nginx в ячейке; CDN — только без ПДн, бандлы ПДн не содержат) |
| `apps/booking` | Vue 3, лёгкий бандл ≤ 120 КБ gzip | Публичная онлайн-запись | — | Как `web` |
| `api` | NestJS 11 (Express 5 adapter), Socket.IO 4 | HTTP API, WebSocket, вебхуки провайдеров (только приём и сохранение) | Stateless | Горизонтально по CPU/latency, 2…N |
| `worker` | NestJS standalone app + `@nestjs/bullmq` | Фоновые задачи, OutboxRelay | Stateless (лидерство relay — advisory lock) | Горизонтально по глубине очередей |
| `scheduler` | NestJS standalone + BullMQ Job Schedulers | Cron-триггеры | Лидер через Redis-lock | 1 активный + 1 standby |
| `directory` | NestJS (тот же монорепозиторий, отдельное приложение `apps/directory` — см. OQ-6) | Маршрутизация в ячейку | БД без ПДн пациентов | 2 реплики, вне ячеек |
| PostgreSQL 18 | Patroni (self-managed) или managed PostgreSQL провайдера в РК | Система записи (OLTP), отчётные агрегаты (`reporting`), аудит (`audit`) | Stateful | Вертикально → реплики чтения → партиционирование → новые ячейки (§12) |
| pgbouncer | 1.23+, transaction mode | Пул соединений; `SET LOCAL`/`set_config(..., true)` совместим с transaction mode | — | По 1 на узел приложения или общий пул HA |
| Redis 7 / Valkey 8 | Sentinel (MVP) → Redis Cluster не требуется до года 3 | BullMQ, кэш прав (`perm:{membership_id}`), rate limit, Socket.IO adapter, presence/edit-lock | Полу-stateful (AOF everysec) | Вертикально; отдельный инстанс под BullMQ при > 5 000 jobs/s |
| S3 в РК | Object Storage провайдера; MinIO на `local` | Файлы, экспорты, импорты, бэкапы (отдельный бакет/аккаунт) | Stateful | Провайдер |
| Gotenberg 8 | Chromium в контейнере | PDF | Stateless | 2…K реплик, лимит CPU |
| ClamAV 1.4 | clamd, обновление баз через freshclam-зеркало | Антивирус загружаемых файлов | Базы сигнатур | 1–2 реплики |
| OTel Collector, Loki, Tempo, Mimir/Prometheus, Grafana, Sentry self-hosted | — | Логи, трассы, метрики, ошибки — всё в РК (D-015) | Stateful | Отдельный кластер наблюдаемости в ячейке |

---

## 4. C4 — уровень 3: компоненты

### 4.1. Процесс `api`

```mermaid
flowchart LR
  classDef mw fill:#455a64,color:#fff
  classDef mod fill:#1168bd,color:#fff
  classDef infra fill:#6a1b9a,color:#fff

  req((HTTP запрос)) --> helmet[Helmet, CORS, body limit 1 МБ]:::mw
  helmet --> reqid[RequestId + OTel span + pino-http]:::mw
  reqid --> thr[ThrottlerGuard<br/>Redis sliding window]:::mw
  thr --> auth[JwtAuthGuard<br/>EdDSA, sid не отозван]:::mw
  auth --> tctx[TenantContextGuard<br/>nestjs-cls: org, mid, user, branch]:::mw
  tctx --> perm[PermissionGuard<br/>x-permission + scope]:::mw
  perm --> feat[FeatureGuard / SubscriptionGuard<br/>x-feature, статус подписки]:::mw
  feat --> idem[IdempotencyInterceptor]:::mw
  idem --> audit[AuditInterceptor]:::mw
  audit --> tx[TenantTransactionInterceptor<br/>BEGIN; set_config app.organization_id]:::mw
  tx --> ctrl[Controller + ZodValidationPipe]:::mod
  ctrl --> app[Application service<br/>use-case]:::mod
  app --> dom[Domain: агрегаты, политики,<br/>state machines]:::mod
  app --> repo[Repositories<br/>Prisma tenant client]:::mod
  app --> pub[Public services<br/>других модулей]:::mod
  app --> outbox[OutboxWriter<br/>INSERT outbox_events в той же tx]:::infra
  repo --> db[(PostgreSQL)]:::infra
  outbox --> db
  ctrl -.ошибки.-> filt[ProblemDetailsFilter<br/>RFC 9457, маппинг SQLSTATE]:::mw

  ws((WebSocket)) --> gw[RealtimeGateway<br/>auth handshake, subscribe, rooms]:::mod
  gw --> perm2[PermissionEvaluator]:::mod
  hooks((/hooks/:provider)) --> hk[InboundWebhookController<br/>проверка подписи → inbound_webhook_events<br/>→ очередь webhooks-inbound]:::mod
```

Порядок guard'ов и interceptor'ов, коды и примеры — в [backend-architecture.md](backend-architecture.md) §«Жизненный цикл запроса».

### 4.2. Процесс `worker`

```mermaid
flowchart LR
  classDef c fill:#1168bd,color:#fff
  classDef q fill:#ef6c00,color:#fff
  classDef d fill:#6a1b9a,color:#fff

  relay[OutboxRelay<br/>лидер: pg_try_advisory_lock<br/>LISTEN outbox_new + poll 200 мс]:::c
  pg[(outbox_events)]:::d
  emitter[Socket.IO Redis emitter]:::c
  de[[domain-events]]:::q
  router[EventRouter<br/>job name = event_type → handlers]:::c
  h1[AutomationHandler]:::c
  h2[ReportsAggregateHandler]:::c
  h3[InventoryWriteOffHandler]:::c
  h4[NotificationsHandler]:::c
  h5[WebhookFanoutHandler]:::c
  inbox[(processed_events DMP-01)]:::d
  mq[[messages-whatsapp / -sms / -telegram / -email]]:::q
  others[[fiscal, payments, pdf-render, files-process,<br/>imports, exports, reports-aggregate, ...]]:::q
  procs[Processors<br/>TenantJobContext → set_config]:::c

  pg -->|SELECT ... FOR UPDATE SKIP LOCKED| relay
  relay -->|realtime-события| emitter
  relay -->|Queue.addBulk, jobId = event.id| de
  de --> router
  router --> h1 & h2 & h3 & h4 & h5
  h1 & h2 & h3 & h4 & h5 -->|INSERT ... ON CONFLICT DO NOTHING| inbox
  h1 --> mq
  mq --> procs
  others --> procs
```

### 4.3. Модули (обзор зависимостей)

Полный список модулей, их таблиц и событий — [backend-architecture.md](backend-architecture.md). Здесь — направление зависимостей (стрелка = «вызывает публичный сервис»; асинхронные связи — через события):

```mermaid
flowchart TB
  subgraph Core["Платформенное ядро"]
    Auth; Users; Organizations; Tenants; Memberships; Roles; Permissions; Subscriptions; Audit; Outbox; Idempotency; Realtime; Files
  end
  subgraph Clinic["Структура клиники"]
    Branches; Employees; Services; Diagnoses
  end
  subgraph Care["Клиника и пациенты"]
    Patients; Appointments; Calendar; Booking; DentalChart; MedicalRecords; Procedures; TreatmentPlans; Documents; Signatures
  end
  subgraph Money["Деньги"]
    Finance; Payments; Fiscal
  end
  subgraph Growth["Рост и операции"]
    Messaging; Automation; Notifications; Tasks; Crm; Inventory; Labs; Payroll; Reports; Dashboard; Telephony
  end
  subgraph Edge["Интеграционный край"]
    Integrations; Regulatory; ImportExport; PlatformAdmin; Ai
  end
  Care --> Clinic
  Care --> Core
  Money --> Care
  Money --> Core
  Growth -.события.-> Care
  Growth -.события.-> Money
  Edge -.события.-> Care
  Edge --> Core
  Clinic --> Core
```

Правило: **синхронные вызовы — только «вниз»** (Care → Clinic → Core; Money → Care для чтения услуг/процедур). Обратные и горизонтальные реакции («после оплаты — фискальный чек», «после выполнения процедуры — списание материалов, начисление зарплаты, пересчёт отчётов») — только через доменные события outbox. Нарушения ловит `eslint-plugin-boundaries` + `dependency-cruiser` в CI ([backend-architecture.md](backend-architecture.md)).

---

## 5. Процессы api / worker / scheduler

Один Docker-образ `ghcr.io/<org>/tisi-api:<git-sha>`, три entrypoint (D-002). Общий код модулей; каждый процесс подключает только нужные провайдеры (контроллеры и gateway — только в `api`, processors — только в `worker`).

```ts
// apps/api/src/main.api.ts
async function bootstrap() {
  const app = await NestFactory.create(ApiAppModule, { bufferLogs: true });
  app.useLogger(app.get(PinoLogger));
  app.enableShutdownHooks();                       // SIGTERM → закрыть HTTP, WS, пулы
  app.useWebSocketAdapter(new RedisIoAdapter(app)); // @socket.io/redis-adapter
  app.setGlobalPrefix('api/v1', { exclude: ['public/(.*)', 'hooks/(.*)', 'health/(.*)'] });
  await app.listen(env.PORT, '0.0.0.0');
}

// apps/api/src/main.worker.ts
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerAppModule, { bufferLogs: true });
  app.enableShutdownHooks();  // worker.close() дожидается активных jobs до 30 с
}

// apps/api/src/main.scheduler.ts
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(SchedulerAppModule);
  app.enableShutdownHooks();
  await app.get(SchedulerLeader).runWhenLeader(() => app.get(CronRegistry).upsertAll());
}
```

| Процесс | Входы | Выходы | Ресурсы (MVP, на реплику) | Реплик MVP / год 1 | Health |
|---|---|---|---|---|---|
| `api` | HTTP, WS, вебхуки | PG, Redis, S3 (presign), outbox | 1 vCPU, 1 ГБ; Node `--max-old-space-size=768` | 2 / 4–6 | `/health/live` (event loop lag < 1 с), `/health/ready` (PG, Redis) |
| `worker` | BullMQ, outbox | PG, Redis, S3, Gotenberg, ClamAV, внешние API | 1 vCPU, 1,5 ГБ | 2 / 4 | `/health/ready` на служебном порту 9464 + метрика `bullmq_worker_active` |
| `scheduler` | таймер | Redis (задачи) | 0,25 vCPU, 256 МБ | 1+1 standby | наличие лидера `lock:scheduler` |

Graceful shutdown: `api` перестаёт принимать новые соединения (readiness → 503), ждёт активные запросы до 25 с, отправляет WS-клиентам `server_shutdown` (клиент переподключается к другой реплике); `worker` вызывает `Worker.close()` — активные jobs дорабатывают, новые не берутся; незавершённые за 30 с возвращаются BullMQ как stalled и повторяются (обработчики идемпотентны).

---

## 6. Ключевые потоки данных

### 6.1. Создание записи на приём (конкурентная запись + real-time)

```mermaid
sequenceDiagram
  autonumber
  participant A as Админ (web)
  participant API as api
  participant PG as PostgreSQL
  participant R as OutboxRelay (worker)
  participant RD as Redis (Socket.IO adapter)
  participant B as Другие клиенты календаря
  participant Q as domain-events → automation

  A->>API: POST /api/v1/appointments (Idempotency-Key, X-Branch-Id)
  API->>API: guards: auth → tenant → appointments.appointment.create (scope branch) → feature
  API->>PG: BEGIN; set_config('app.organization_id', org, true)
  API->>PG: INSERT idempotency_keys (in_progress) ON CONFLICT
  API->>PG: INSERT appointments (period tstzrange)
  alt пересечение врача/кресла/пациента
    PG-->>API: SQLSTATE 23P01 (ex_appointments__doctor_overlap)
    API->>PG: ROLLBACK
    API->>PG: SELECT конфликтующие записи (новая tx)
    API-->>A: 409 APPOINTMENT_CONFLICT + details.conflicts
  else свободно
    PG-->>API: ok (триггер пишет appointment_status_history)
    API->>PG: INSERT appointment_services, outbox_events(appointment.created), audit_logs
    API->>PG: UPDATE idempotency_keys SET response; COMMIT
    PG-->>R: NOTIFY outbox_new
    API-->>A: 201 {appointment, version: 1}
    R->>PG: SELECT ... FOR UPDATE SKIP LOCKED LIMIT 500
    R->>RD: emit room org:{o}:branch:{b}:calendar:{date} appointment.created
    RD-->>B: appointment.created {version 1}
    R->>Q: addBulk(jobId = event.id)
    R->>PG: UPDATE outbox_events SET published_at = now()
    Q->>PG: automation: создать outbound_messages (scheduled_at = start − 24 ч, dedupe_key)
  end
```

Гарантии: (1) две параллельные транзакции с пересекающимся периодом — одна получит `23P01`; (2) ответ клиенту не зависит от доступности Redis — событие опубликуется, когда relay сможет; (3) повтор POST с тем же ключом вернёт тот же 201 (`Idempotent-Replayed: true`).

### 6.2. Напоминание о визите (каскад WhatsApp → SMS)

```mermaid
sequenceDiagram
  autonumber
  participant S as scheduler (messages.dispatch-due, 1/мин)
  participant PG as PostgreSQL
  participant QW as messages-whatsapp
  participant W as worker
  participant META as WhatsApp Cloud API
  participant H as /hooks/whatsapp_cloud/:connection_id
  participant QS as messages-sms

  S->>PG: SELECT outbound_messages WHERE status='scheduled' AND scheduled_at<=now()<br/>FOR UPDATE SKIP LOCKED LIMIT 1000 (по всем организациям — роль tisi_worker c политикой dispatcher, см. multi-tenancy.md)
  S->>PG: UPDATE status='queued'
  S->>QW: add(jobId = message.id, {organization_id, message_id})
  W->>PG: set_config(org); проверка согласия (patient_communication_consents), тихих часов (send_window)
  alt нет согласия
    W->>PG: status='skipped_no_consent'
  else тихие часы
    W->>PG: scheduled_at = начало окна, status='scheduled' (skipped_quiet_hours только если окно прошло)
  else ок
    W->>META: POST /messages (template whatsapp_template_name)
    META-->>W: 200 {messages[0].id}
    W->>PG: status='sent', provider_message_id, message_delivery_events
  end
  META->>H: webhook statuses (delivered/read/failed), X-Hub-Signature-256
  H->>PG: INSERT inbound_webhook_events (DMP-05) ON CONFLICT DO NOTHING
  H-->>META: 200 (≤ 1 с)
  Note over W: webhooks-inbound: маппинг статуса → outbound_messages.status
  alt failed (номер без WhatsApp, 131026)
    W->>PG: новое outbound_messages channel='sms', fallback_of_message_id
    W->>QS: add
  end
```

Детали провайдеров, стоимости и правил — [integrations.md](integrations.md).

### 6.3. Оплата Kaspi QR + фискальный чек

```mermaid
sequenceDiagram
  autonumber
  participant C as Кассир (web)
  participant API as api
  participant PG as PostgreSQL
  participant QP as payments
  participant K as Kaspi Pay
  participant QF as fiscal
  participant WK as Webkassa

  C->>API: POST /payments {method: kaspi_qr, amount, invoice allocations} (Idempotency-Key)
  API->>PG: INSERT payments(status='pending'), payment_intents(created) (DMP-09), outbox(payment.created?)
  API-->>C: 201 {payment pending, qr_payload}
  API->>QP: (через outbox) payments: create-qr
  QP->>K: создать счёт/QR
  K-->>QP: ref
  K->>API: webhook /hooks/kaspi_pay/:connection_id (оплачено)
  API->>PG: inbound_webhook_events → webhooks-inbound
  Note over QP: обработчик: payments.status='completed', paid_at,<br/>payment_allocations, patient_ledger_entries(payment_received),<br/>cash_transactions, outbox payment.completed — одна транзакция
  QP-->>C: WS notification + payment.completed
  PG->>QF: domain-events: payment.completed → FiscalHandler (если payment_methods.is_fiscal)
  QF->>WK: чек продажи (ИИН пациента — обязателен для медуслуг с 19.09.2026, D-015)
  WK-->>QF: fiscal_sign, ofd_url
  QF->>PG: fiscal_receipts(status='sent'), payments.fiscal_receipt_id
```

Если Kaspi-webhook не пришёл, cron `payments.poll-pending` опрашивает статус; через 15 минут без оплаты `payment_intents.status='expired'`, `payments.status='cancelled'`. Неуспешная фискализация не откатывает оплату: `fiscal_receipts.status='failed'`, повтор `fiscal.retry-failed`, уведомление `integration.error` кассиру и владельцу.

### 6.4. Подпись медзаписи

```mermaid
sequenceDiagram
  autonumber
  participant D as Врач (web)
  participant NCA as NCALayer (localhost WSS)
  participant API as api
  participant PG as PostgreSQL

  D->>API: POST /medical-records/{id}/sign/prepare (If-Match v7)
  API->>PG: канонизация content (RFC 8785 JCS) → content_hash, previous_hash
  API-->>D: {payload_hash, method_options: [simple_pin, eds_ncalayer, egov_mobile]}
  alt eds_ncalayer (этап B)
    D->>NCA: createCMSSignatureFromBase64(hash)
    NCA-->>D: CMS (PKCS#7)
  end
  D->>API: POST /medical-records/{id}/sign {method, signature_data | pin}
  API->>API: проверка CMS (цепочка НУЦ, OCSP), ИИН сертификата = employees.iin
  API->>PG: INSERT signatures, medical_record_versions(kind='signed'), UPDATE medical_records(status='signed', locked=true), outbox(medical_record.signed), audit
  API-->>D: 200 {status: signed, version 8}
```

Простая подпись PIN (MVP) — внутреннее подтверждение авторства, юридически не равна ЭЦП (D-015, [raw-legal §3](../../research/raw-legal.md)); архитектура поддерживает обе с первого дня (`signatures.method`).

### 6.5. Загрузка файла (снимок)

```mermaid
sequenceDiagram
  autonumber
  participant U as web
  participant API as api
  participant S3 as S3 (РК)
  participant W as worker (files-process)
  participant AV as clamd

  U->>API: POST /files/upload-url {mime, size, sha256, kind}
  API->>API: белый список MIME, лимит размера, квота организации (DMP-16)
  API->>PG: INSERT files(status='uploading', storage_key=org/{org}/{yyyy}/{mm}/{uuid})
  API-->>U: presigned PUT (15 мин, content-length-range)
  U->>S3: PUT
  U->>API: POST /files/{id}/complete
  API->>S3: HEAD (размер, ETag)
  API->>PG: outbox(file.uploaded)
  W->>S3: GET поток
  W->>AV: INSTREAM
  alt заражён
    W->>PG: files.status='infected'; S3 перемещение в quarantine/
  else чисто
    W->>W: sharp: удалить EXIF/GPS, превью 320/1280 px, HEIC→JPEG
    W->>S3: PUT thumbnail
    W->>PG: files.status='ready', thumbnail_key, width, height; outbox(file.ready)
  end
```

### 6.6. Онлайн-запись (публичный контур)

1. `GET /public/v1/booking/{slug}/slots?branch_id&doctor_id&service_id&date` — `CalendarModule.AvailabilityService` строит слоты из `work_shifts` − `appointments(is_active)` − `schedule_breaks` − `employee_absences` − `branch_closures`, с шагом `online_booking_settings.slot_step_minutes`; кэш в Redis 30 с с ключом `t:{org}:slots:{branch}:{doctor}:{date}` и инвалидацией по событиям `appointment.*`.
2. `POST /public/v1/booking/{slug}/holds` — создаёт `appointments(type='online_request_hold')` на 10 минут (участвует в exclusion — слот физически занят).
3. OTP (если `require_sms_otp`) → `POST .../requests` (Idempotency-Key) — `booking_requests(status='pending')`, при `auto_confirm` — hold превращается в `visit` в той же транзакции; событие `booking_request.created` → комната `org:{o}:branch:{b}:ops` и уведомление администраторам.
4. Cron `booking.expire-holds` удаляет просроченные hold.

Защита от спама — лимиты [api-specification §1.10](api-specification.md), Turnstile-подобная проверка, OTP.

---

## 7. Transactional outbox

### 7.1. Зачем

Любое бизнес-изменение, у которого есть последствия вне текущей транзакции (WebSocket, напоминания, фискализация, пересчёт отчётов, списание склада, вебхуки клиентов), записывает событие в `outbox_events` **в той же транзакции**. Это устраняет dual-write: невозможно закоммитить оплату и «забыть» поставить чек, или поставить задачу, а транзакцию откатить.

### 7.2. Схема и запись

Таблица — [database-design §17.2](database-design.md) + расширение DMP-02 (`branch_id`, `request_id`, `trace_context`, `available_at`, `last_error`, месячные партиции).

```ts
// libs/outbox/outbox.writer.ts — вызывается только внутри TenantTx
export interface DomainEvent<T = unknown> {
  eventType: DomainEventType;          // 'appointment.created' | ... (enum в @tisi/contracts)
  aggregateType: string;               // 'appointment'
  aggregateId: string;
  branchId?: string | null;
  payload: T;                          // формат API (snake_case), без медицинского содержимого
}

@Injectable()
export class OutboxWriter {
  constructor(private readonly cls: ClsService<TenantStore>) {}

  async append(tx: TenantTxClient, events: DomainEvent[]): Promise<void> {
    const { organizationId, requestId, traceparent } = this.cls.get();
    await tx.outboxEvent.createMany({
      data: events.map((e) => ({
        id: uuidv7(),
        organizationId,
        aggregateType: e.aggregateType,
        aggregateId: e.aggregateId,
        eventType: e.eventType,
        branchId: e.branchId ?? null,
        payload: e.payload as Prisma.InputJsonValue,
        requestId,
        traceContext: { traceparent },
      })),
    });
    await tx.$executeRaw`SELECT pg_notify('outbox_new', '')`; // доставляется только после COMMIT
  }
}
```

### 7.3. Relay

```ts
// apps/api/src/worker/outbox/outbox.relay.ts
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnApplicationShutdown {
  private running = false;

  async onApplicationBootstrap() {
    // лидерство: только один relay в ячейке; при падении лидера lock освобождается вместе с сессией
    this.leaderConn = await this.pgPool.connect();          // прямое соединение (не через pgbouncer tx-mode)
    const { rows } = await this.leaderConn.query(`SELECT pg_try_advisory_lock(hashtext('outbox_relay')) AS ok`);
    if (!rows[0].ok) return this.retryLeadershipIn(5_000);
    await this.leaderConn.query('LISTEN outbox_new');
    this.leaderConn.on('notification', () => this.kick());
    this.running = true;
    this.loop();                                             // + страховочный poll каждые 200 мс
  }

  private async drainOnce(): Promise<number> {
    return this.db.asRelay(async (tx) => {                   // роль tisi_worker, политика outbox_relay (см. multi-tenancy.md)
      const batch = await tx.$queryRaw<OutboxRow[]>`
        SELECT * FROM outbox_events
        WHERE published_at IS NULL AND available_at <= now()
        ORDER BY created_at, id
        LIMIT 500
        FOR UPDATE SKIP LOCKED`;
      if (!batch.length) return 0;

      for (const e of batch) this.realtime.emitFromEvent(e);           // redis-emitter, best effort
      await this.domainEvents.addBulk(batch.map((e) => ({
        name: e.event_type,
        data: { event_id: e.id, organization_id: e.organization_id, ...pick(e, ['aggregate_type','aggregate_id','branch_id','payload','request_id','trace_context','created_at']) },
        opts: { jobId: e.id },                                         // дедупликация на стороне BullMQ
      })));
      await tx.$executeRaw`
        UPDATE outbox_events SET published_at = now(), attempts = attempts + 1
        WHERE id = ANY(${batch.map((b) => b.id)}::uuid[])`;
      return batch.length;
    });
  }
}
```

### 7.4. Семантика доставки

| Свойство | Гарантия | Как |
|---|---|---|
| Доставка в очередь | at-least-once | Если relay упал после `addBulk`, но до `UPDATE published_at`, событие отправится повторно; `jobId = event.id` отсекает дубль, пока job хранится в BullMQ (`removeOnComplete: { age: 86400 }`) |
| Обработка | effectively-once | Каждый обработчик записывает `processed_events (handler, event_id)` в **своей** транзакции вместе с эффектом (DMP-01); повтор → `ON CONFLICT DO NOTHING` → пропуск |
| Порядок | По агрегату — «почти упорядоченно»; глобально — не гарантирован | Relay читает по `created_at, id`; обработчики, чувствительные к порядку (проекции), сравнивают `version` агрегата, а не порядок прихода |
| WebSocket | best effort | Клиент дедуплицирует по `version`; после переподключения перезапрашивает видимый диапазон ([api-specification §1.14](api-specification.md)) |
| Задержка | p95 < 500 мс от COMMIT до WS | LISTEN/NOTIFY + poll 200 мс; алерт `outbox_lag_seconds > 60` (cron `outbox.lag-monitor`) |
| Хранение | 30 дней опубликованных, затем drop партиции | `partitions.ensure` / `cleanup.daily` |

### 7.5. Обработчики событий (подписки)

```ts
// libs/events/on-event.decorator.ts
@OnDomainEvent('procedure.performed', { handler: 'inventory.write_off', phase: 'B', feature: 'inventory' })
async handle(evt: DomainEnvelope<ProcedurePerformedPayload>, tx: TenantTxClient) {
  // tx уже открыта в контексте evt.organization_id; processed_events вставлен до вызова
  await this.writeOff.forProcedure(tx, evt.payload.performed_procedure_id);
}
```

`EventRouter` в worker находит все обработчики по `event_type`, для каждого открывает отдельную транзакцию (`TenantJobContext`), вставляет `processed_events`, вызывает обработчик. Ошибка одного обработчика не влияет на другие: job `domain-events` содержит одно событие, обработчики выполняются последовательно, успешно отработавшие при повторе пропускаются по `processed_events`.

Матрица «событие → потребители» (основные):

| Событие | Потребители |
|---|---|
| `appointment.created` / `updated` / `status_changed` / `cancelled` | Realtime, Automation (создать/перепланировать/отменить напоминания), Reports (daily_branch_metrics, daily_doctor_metrics), Waitlist (освободившийся слот → предложение), Webhooks (C), Crm (лид → won) |
| `booking_request.created` | Realtime (ops), Notifications (`appointment.created_online`), Automation |
| `procedure.performed` / `voided` | Inventory (списание FEFO), Payroll (начисление, B), Reports, Recalls (создать recall по правилам услуги), TreatmentPlans (статус строки) |
| `medical_record.signed` / `amended` | Regulatory (передача в нацсистемы, REG), Documents (перегенерация выписки), Audit-аналитика |
| `invoice.issued` / `cancelled` | Reports, Automation (`invoice.overdue` отсчёт), Webhooks |
| `payment.completed` / `refund.completed` | Fiscal, Reports, Notifications, Payroll (`percent_of_paid`), TreatmentPlans (`paid_amount`), Webhooks |
| `cash_shift.closed` | Reports, Fiscal (Z-отчёт, если провайдер поддерживает) |
| `patient.merged` / `erased` | Messaging (перепривязка/удаление bindings), Files (анонимизация), Reports |
| `rbac.changed` / `membership.changed` | Permissions (инвалидация `perm:{mid}`), Realtime (`rbac.changed` → клиент перезапрашивает права; переоценка членства в комнатах) |
| `file.ready` | Ai (C, если включено), Realtime (галерея) |
| `organization.suspended` / `reactivated` | Realtime (`subscription.changed` в `org:{o}:broadcast`), Automation (пауза рассылок) |
| `stock.low` | Notifications, Tasks |
| `employee.schedule_changed` / `absence_created` | Calendar-кэш слотов, Notifications (конфликтующие записи) |

---

## 8. Очереди и фоновые задачи

Этот раздел — **канонический реестр** очередей BullMQ и cron-задач ячейки. Код (`QueueRegistry`, `CRON_JOBS`, `@Processor(...)`) обязан ему соответствовать; расхождение ловит архитектурный тест `queues.spec.ts` (сравнивает имена `@Processor` и `CRON_JOBS` с таблицей `packages/contracts/src/jobs/queues.ts`, генерируемой из этого раздела). Как устроены процессоры, конверт задачи и семафоры — [backend-architecture.md](backend-architecture.md) §11, [multi-tenancy.md](multi-tenancy.md) §2.8, §6.3.

### 8.1. Общие правила

| Правило | Значение |
|---|---|
| Префикс ключей | `tisi:{cell}:bull` (`prefix` в `QueueOptions`); одна Redis-БД на ячейку, отдельный инстанс под BullMQ при > 5 000 jobs/s (§12) |
| Конверт | `JobEnvelope` (`organizationId`, `actor`, `requestId`, `traceContext`, `eventId?`, `data`) — обязателен для арендных задач; кросс-арендные cron-задачи несут `{ cron: name }` и только порождают арендные задачи |
| `jobId` | Детерминированный: `{event_id}` (domain-events), `{org}:{message_id}` (messages-*), `fiscal:{receipt_id}`, `pdf:{document_id}:{version}`, `file:{file_id}`, `import:{data_import_id}:{chunk}` — повторная постановка не создаёт дубль |
| Payload | Только идентификаторы; ПДн читаются обработчиком из БД (Redis не шифрует данные) |
| Хранение задач | `removeOnComplete: { age: 86_400, count: 100_000 }`, `removeOnFail: { age: 7 × 86_400 }` (для `fiscal`, `payments`, `regulatory` — 30 дней) |
| Таймауты внешних вызовов | 10 с (мессенджеры, ККМ, платежи), 60 с (Gotenberg), 120 с (AI), 30 с (нацсистемы) — `AbortSignal.timeout` |
| Повтор при `rate_limited` | `job.moveToDelayed(now + retryAfterMs)` + `DelayedError` — **не** расходует `attempts` |
| Окончательный отказ | Метрика `bullmq_failed_total{queue,name}`, алерт; для денежных и регуляторных очередей — `integration_connections.last_error` + уведомление `integration.error` (backend-architecture §11.3) |
| Stalled | `stalledInterval: 30 s`, `maxStalledCount: 2` → после двух «зависаний» задача `failed` (защита от «ядовитых» задач, роняющих процесс) |
| Справедливость | Семафор на организацию для тяжёлых очередей; лимит на организацию в межарендных выборках (`p_per_org`) — multi-tenancy §6.3 |
| Приостановленный арендатор | `assertOrgActiveForJobs` — задачи сообщений/рассылок для `suspended` организаций завершаются без отправки (`skipped`), денежные и регуляторные — выполняются |

Стандартные политики повторов (`packages/contracts/src/jobs/retry-policies.ts`):

```ts
export const RetryPolicies = {
  /** внутренние операции с БД/S3: быстрые повторы */
  internal:  { attempts: 5,  backoff: { type: 'exponential', delay: 2_000 } },          // 2, 4, 8, 16 с
  /** внешние провайдеры сообщений: окно ~30 мин */
  messaging: { attempts: 6,  backoff: { type: 'exponential', delay: 30_000 } },         // 30 с … 16 мин
  /** деньги: дольше, плюс cron-досылка после исчерпания */
  money:     { attempts: 10, backoff: { type: 'exponential', delay: 15_000 } },         // 15 с … ~2 ч суммарно
  /** нацсистемы: часы, затем next_attempt_at в regulatory_submissions */
  regulatory:{ attempts: 8,  backoff: { type: 'tisi-capped', delay: 60_000 } },         // 1, 2, 4 … ≤ 60 мин
  /** исходящие вебхуки клиентов (api-specification §1.13) */
  webhookOut:{ attempts: 7,  backoff: { type: 'tisi-schedule', delays: [0, 60_000, 300_000, 1_800_000, 7_200_000, 21_600_000, 86_400_000] } },
  /** тяжёлые задачи пользователя: один повтор, ошибка видна в UI */
  heavy:     { attempts: 2,  backoff: { type: 'fixed', delay: 60_000 } },
} as const satisfies Record<string, JobsOptions>;

// Пользовательские стратегии регистрируются в Worker({ settings: { backoffStrategy } })
export const backoffStrategy: BackoffStrategy = (attemptsMade, type, err, job) => {
  if (type === 'tisi-capped') return Math.min(60_000 * 2 ** (attemptsMade - 1), 3_600_000) + jitter(10_000);
  if (type === 'tisi-schedule') return (job!.opts.backoff as any).delays[attemptsMade] ?? 86_400_000;
  return 0;
};
```

### 8.2. Реестр очередей

Concurrency — на одну реплику `worker` (MVP: 2 реплики). Limiter — глобальный на очередь (BullMQ limiter работает через Redis и действует на все реплики).

| Очередь | Этап | Владелец (модуль) | Задачи (`job.name`) | Concurrency | Limiter | Повторы | Семафор на орг. | Особенности |
|---|---|---|---|---|---|---|---|---|
| `domain-events` | A | OutboxModule | `{event_type}` (одно событие = одна задача); `medical.autosign` (cron) | 20 | — | `internal` (повтор только упавших обработчиков — `processed_events`) | — | Публикует только OutboxRelay; `jobId = event.id` |
| `maintenance` | A | разные (маршрутизация по `job.name`) | `messages.dispatch-due`, `booking.expire-holds`, `partitions.ensure`, `cleanup.daily`, `subscriptions.billing`, `outbox.lag-monitor`, `exports.expire`, `tenants.purge-deleted`, `retention.apply`, `keys.rotate-dek`, `device-agents.offline-check` | 4 | — | `internal` | — | Кросс-арендные выборки только через `app_private.*`/`ops.*`-функции (DMP-38, MT-P5) |
| `automation` | A | AutomationModule | `automation.time-triggers`, `automation.birthdays`, `rule.evaluate`, `reminders.replan`, `campaign.expand` (B) | 8 | — | `internal` | `campaign.expand` — 1 | Маркетинговые кампании разворачиваются порциями по 500 получателей с `priority: 10` (ниже сервисных) |
| `messages-whatsapp` | A | MessagingModule | `send`, `fallback-check` (delayed) | 10 | 70/с (лимит пропускной способности Cloud API на номер — с запасом) | `messaging` | — | Каскад на SMS по `invalid_recipient`/`policy` и по `fallback-check` (integrations §6.1) |
| `messages-sms` | A | MessagingModule | `send` | 10 | 30/с | `messaging` | — | Длина/сегменты считаются до отправки |
| `messages-telegram` | A | MessagingModule | `send`, `answer-callback` | 10 | 25/с (лимит Bot API ≈ 30/с на бота) | `messaging` | — | 403 «bot was blocked» → `messenger_bindings.unlinked_at` |
| `messages-email` | A (Should) | MessagingModule | `send` | 5 | 10/с | `messaging` | — | Релей в РК (integrations §6.6) |
| `mail-system` | A | AuthModule, MembershipsModule | `verify-email`, `password-reset`, `invitation`, `new-device-login`, `export-ready` | 5 | 10/с | `messaging` | — | Без ПДн пациентов |
| `notifications-push` | A | NotificationsModule | `webpush.send` | 10 | — | `internal` (410 Gone → `push_subscriptions.revoked_at`) | — | DMP-11 |
| `payments` | A (B — API) | PaymentsModule | `intent.create` (фолбэк асинхронного создания), `intent.poll`, `payments.poll-pending` (cron), `refund.execute`, `statement.reconcile` | 5 | на провайдера: 10/с | `money` | — | Повтор `refund.execute` сначала запрашивает статус у провайдера |
| `fiscal` | A (Should) | FiscalModule | `receipt.issue`, `shift.open`, `shift.close`, `cash.inout`, `fiscal.retry-failed` (cron), `fiscal.shift-guard` (cron) | 5 | — | `money` | — | Сериализация по кассе: Redis-lock `lock:fiscal:{cash_register_id}`; `findByExternalId` перед повторной выдачей |
| `webhooks-inbound` | A | IntegrationsModule → модуль-владелец | `{provider}` (`whatsapp_cloud`, `telegram_bot`, `mobizon`, `kaspi_pay`, `binotel`, …) | 20 | — | `internal` | — | `jobId = inbound_webhook_events.id`; обработка — с `processed_events` |
| `webhooks-outbound` | C | IntegrationsModule | `deliver` | 10 | на endpoint: 5/с | `webhookOut` | — | Порядок не гарантирован; `webhook_deliveries`; endpoint → `failing` после исчерпания |
| `pdf-render` | A | DocumentsModule | `document.render`, `invoice.render`, `plan.render`, `chart.render` | 4 | — | `heavy` | 2 | Gotenberg, таймаут 60 с; выносится в отдельный деплоймент (`WORKER_QUEUES=pdf-render`) |
| `files-process` | A | FilesModule | `scan-and-thumbnail`, `heic-convert`, `dicom-index` (C) | 4 | — | `internal` | 2 | ClamAV `INSTREAM`, sharp; большие файлы — потоково |
| `imports` | A | ImportExportModule | `import.validate`, `import.chunk`, `import.rollback` | 2 | — | `heavy` | 1 | Чанки по 1 000 строк, каждый — своя транзакция, прогресс в `data_imports.stats` |
| `exports` | A | ImportExportModule | `export.full`, `export.patient`, `report.xlsx`, `accounting.export` (B, DMP-17) | 2 | — | `heavy` | 1 | `COPY … TO STDOUT` потоком в S3 `tisi-{cell}-exports` |
| `reports-aggregate` | A | ReportsModule | `day.recompute` (по событию), `reports.nightly-recompute` (cron) | 4 | — | `internal` | 1 | Пул `reporting` PgBouncer (multi-tenancy §6.2) |
| `projections-verify` | A | DentalChart, Finance | `projections.verify` (cron) → `tooth-states.verify`, `balances.verify` по организации | 2 | — | `internal` | 1 | Расхождение проекции с журналом → алерт + пересборка |
| `schedules-generate` | A | EmployeesModule | `schedules.generate-shifts` (cron) → `employee.generate` | 4 | — | `internal` | — | Горизонт генерации смен — 60 дней |
| `integrations-sync` | A–B | IntegrationsModule | `sms.dlr-poll`, `whatsapp.templates-sync`, `connection.health`, `aggregator.push-catalog` (B–C), `aggregator.push-availability` (C) | 4 | на провайдера | `internal` | — | Health-check подключений каждые 15 мин |
| `telephony` | B | TelephonyModule | `call.event`, `recording.fetch`, `call.match` | 5 | — | `internal` (`recording.fetch` — `heavy`) | — | Записи разговоров скачиваются в S3 РК (если включено) |
| `regulatory` | REG / B | RegulatoryModule | `submission.send`, `submission.status`, `dictionary.sync`, `regulatory.dispatch-due` (cron) | 2 | по требованиям МЗ (TBC) | `regulatory` | 1 | Журнал `regulatory_exchange_log` (DMP-04); объём — после получения спецификаций МЗ/РЦЭЗ |
| `ai-analysis` | C | AiModule | `analysis.submit`, `analysis.poll` | 2 | по договору с провайдером | `heavy` | 1 | Только при явном включении организацией и согласии (DMP-19) |

> **Примечание о согласованности.** В примере `CronRegistry` (backend-architecture §11.1) инжектируется `messages-dispatch-proxy` — такой очереди **нет**: `messages.dispatch-due` исполняется в `maintenance`, что и указано в `CRON_JOBS`. Пример подлежит исправлению при реализации.

### 8.3. Cron-задачи (scheduler)

Все расписания — в UTC (`tz: 'UTC'`); «ночные» задачи привязаны к 02:00–04:00 по `Asia/Almaty` (UTC+5) — минимальная нагрузка клиник. Регистрация — `upsertJobScheduler` (идемпотентно), единственный активный scheduler (Redis-lock `lock:scheduler`).

| Cron | Расписание (UTC) | Очередь | Что делает | Источник в коде |
|---|---|---|---|---|
| `messages.dispatch-due` | `* * * * *` | `maintenance` | Находит созревшие `outbound_messages` (справедливо по организациям) → задачи в `messages-{channel}` | `CRON_JOBS` |
| `booking.expire-holds` | `* * * * *` | `maintenance` | Снимает просроченные `online_request_hold` | `CRON_JOBS` |
| `outbox.lag-monitor` | `* * * * *` | `maintenance` | Метрика и алерт `outbox_lag_seconds > 60` | `CRON_JOBS` |
| `payments.poll-pending` | `*/2 * * * *` | `payments` | Опрос статусов интентов без вебхука; истечение по `expires_at` | `CRON_JOBS` |
| `automation.time-triggers` | `*/5 * * * *` | `automation` | Правила по времени (`invoice.overdue`, recall, «после визита») | `CRON_JOBS` |
| `fiscal.retry-failed` | `*/10 * * * *` | `fiscal` | Досылка `fiscal_receipts.status='failed'` (≤ 72 ч) | `CRON_JOBS` |
| `medical.autosign` | `*/15 * * * *` | `domain-events` | Автоподписание черновиков с `autosign_at <= now()` (если включено настройкой) | `CRON_JOBS` |
| `automation.birthdays` | `0 * * * *` | `automation` | Поздравления по локальному времени филиала (час 10:00 в TZ филиала) | `CRON_JOBS` |
| `exports.expire` | `15 * * * *` | `maintenance` | Удаление просроченных архивов экспорта | `CRON_JOBS` |
| `schedules.generate-shifts` | `0 19 * * *` | `schedules-generate` | Генерация смен на горизонт 60 дней (00:00 Алматы) | `CRON_JOBS` |
| `reports.nightly-recompute` | `0 21 * * *` | `reports-aggregate` | Пересчёт агрегатов за вчера и 7 дней назад (поздние правки) | `CRON_JOBS` |
| `projections.verify` | `0 22 * * *` | `projections-verify` | Сверка `tooth_states`, `patient_balances` с журналами | `CRON_JOBS` |
| `cleanup.daily` | `0 23 * * *` | `maintenance` | Удаление старых партиций outbox (30 дн.), `inbound_webhook_events` (90 дн.), `idempotency_keys`, сессий | `CRON_JOBS` |
| `partitions.ensure` | `30 0 * * *` | `maintenance` | Создание партиций на 3 месяца вперёд | `CRON_JOBS` |
| `tenants.purge-deleted` | `0 1 * * *` | `maintenance` | Физическое удаление организаций после 30 дней (multi-tenancy §5.6) | `CRON_JOBS` |
| `subscriptions.billing` | `0 3 * * *` | `maintenance` | Счета платформы, переходы `past_due`/`suspended` | `CRON_JOBS` |
| `fiscal.shift-guard` | `*/15 * * * *` | `fiscal` | Смены ККМ старше 23 ч 30 мин → автозакрытие/уведомление по настройке (integrations §8, п. 4) | **добавить** в `CRON_JOBS` |
| `sms.dlr-poll` | `*/5 * * * *` | `integrations-sync` | Опрос статусов SMS у провайдеров без DLR-вебхуков | **добавить** |
| `connections.health` | `*/15 * * * *` | `integrations-sync` | `healthCheck()` активных подключений, баланс SMS-провайдера | **добавить** |
| `whatsapp.templates-sync` | `0 */6 * * *` | `integrations-sync` | Статусы одобрения шаблонов Meta | **добавить** |
| `retention.apply` | `0 20 * * *` | `maintenance` | Движок сроков хранения (SEC-128): кандидаты на анонимизацию → подтверждение владельцем | **добавить** (этап A2) |
| `keys.rotate-dek` | `0 2 1 * *` | `maintenance` | Плановая ротация DEK организаций (DMP-10), перешифровка `config_encrypted` порциями | **добавить** |
| `device-agents.offline-check` | `*/5 * * * *` | `maintenance` | `device_agents.last_seen_at` > 15 мин → `offline` + уведомление (B) | **добавить** (B) |
| `regulatory.dispatch-due` | `*/5 * * * *` | `regulatory` | `regulatory_submissions` с `next_attempt_at <= now()` | **добавить** (REG) |
| `ai.poll-results` | `*/2 * * * *` | `ai-analysis` | Опрос незавершённых анализов без вебхука (C) | **добавить** (C) |

### 8.4. Мониторинг очередей

| Метрика | Порог алерта | Действие |
|---|---|---|
| `bullmq_waiting{queue}` | `messages-*` > 5 000 или растёт 10 мин подряд | Масштабировать `worker`; проверить limiter/провайдера |
| `bullmq_oldest_waiting_seconds{queue}` | `messages-*` > 300 с; `fiscal` > 900 с; `domain-events` > 60 с | P2-инцидент: напоминания и чеки опаздывают |
| `bullmq_failed_total{queue}` rate | > 1 % задач очереди за 15 мин | Разбор по `last_error`, проверка статуса провайдера |
| `outbox_lag_seconds` | > 60 с | Проверить лидерство relay, блокировки PG |
| `scheduler_leader` | нет лидера > 60 с | Перезапуск/переключение standby |
| `fiscal_receipts_failed_open` | > 0 старше 1 ч | Уведомление владельцу и поддержке (штраф 20–40 МРП за непробитый чек — integrations §8) |

Панель «Очереди» для платформы — Bull Board за VPN/bastion, **без payload** (только `jobId`, очередь, ошибка, attempts — multi-tenancy §2.8).

---

## 9. Real-time: WebSocket

### 9.1. Назначение и границы

WebSocket — **только канал уведомлений** о том, что данные изменились (api-specification §1.14). Все изменения — через REST; клиент никогда не считает WS-событие источником истины для денег, прав и медданных. Потеря события не ломает систему: после переподключения клиент перечитывает видимые данные REST-ом.

Сценарии: календарь (создание/перенос/статус записей другими пользователями), очередь заявок онлайн-записи, личные уведомления (`notification.created`), статусы оплаты Kaspi на экране кассира, статусы доставки сообщений в карточке пациента, предупреждение о параллельном редактировании карточки (`patient.locked_by`), принудительное обновление прав/тарифа (`rbac.changed`, `subscription.changed`), служебное `server_shutdown`.

### 9.2. Подключение и аутентификация

| Параметр | Значение |
|---|---|
| URL | `wss://api.tisi.kz/ws`, Socket.IO 4, namespace `/app` |
| Транспорт | `websocket` первым; `polling` — фолбэк для корпоративных прокси (требует sticky sessions — cookie-affinity на ingress) |
| Аутентификация | `auth: { token }` — тот же access token (EdDSA). Handshake-middleware проверяет подпись, `exp`, отзыв `sid` (`revoked:sid:{sid}`), активность членства (`mship:{mid}`) и статус организации |
| Истечение токена | Сервер хранит `exp` в `socket.data`; таймер разрывает соединение с `reason: 'token_expired'` за 0 с после `exp`; клиент делает silent refresh и переподключается (frontend-architecture §9, §11) |
| Обновление токена без разрыва | `emit('auth.refresh', { token })` — сервер проверяет, что `sub`/`org`/`mid` совпадают, продлевает `exp` (избегаем лавины переподключений каждые 15 мин) |
| Heartbeat | `pingInterval 25 s`, `pingTimeout 20 s` |
| Лимиты | ≤ 10 соединений на membership, ≤ `limits.ws_connections` (DMP-25, по умолчанию 500) на организацию; `maxHttpBufferSize 64 KB`; ≤ 20 сообщений клиента/с (иначе разрыв `rate_limited`) |
| Origin | Allowlist `PUBLIC_APP_URL`; соединения с других origin отклоняются |

```ts
// modules/realtime/realtime.gateway.ts (процесс api)
@WebSocketGateway({ path: '/ws', namespace: '/app', cors: { origin: env.PUBLIC_APP_URL, credentials: false },
                    pingInterval: 25_000, pingTimeout: 20_000, maxHttpBufferSize: 64 * 1024 })
export class RealtimeGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server!: Namespace;

  constructor(private readonly jwt: JwtVerifier, private readonly memberships: MembershipCache,
              private readonly rooms: RoomAuthorizer, private readonly limits: WsConnectionLimiter,
              private readonly presence: PatientEditPresence, private readonly metrics: RealtimeMetrics) {}

  afterInit(ns: Namespace) {
    ns.use(async (socket, next) => {
      try {
        const claims = await this.jwt.verifyAccess(String(socket.handshake.auth?.token ?? ''));
        const m = await this.memberships.getActive(claims.mid);              // кэш 60 с, инвалидация membership.changed
        if (!m || m.organizationId !== claims.org) return next(wsError('FORBIDDEN'));
        if (!(await this.limits.tryAcquire(claims.org, claims.mid, socket.id))) return next(wsError('RATE_LIMITED'));
        socket.data.auth = { org: claims.org, mid: claims.mid, uid: claims.sub, sid: claims.sid, exp: claims.exp };
        next();
      } catch { next(wsError('UNAUTHENTICATED')); }
    });
  }

  async handleConnection(s: TenantSocket) {
    const { org, mid, exp } = s.data.auth;
    await s.join([`org:${org}:user:${mid}`, `org:${org}:broadcast`]);
    s.data.expiryTimer = setTimeout(() => s.disconnect(true), Math.max(0, exp * 1000 - Date.now()));
    this.metrics.connections.add(1, { cell: env.CELL_CODE });
  }

  async handleDisconnect(s: TenantSocket) {
    clearTimeout(s.data.expiryTimer);
    await this.limits.release(s.data.auth?.org, s.data.auth?.mid, s.id);
    await this.presence.releaseAllFor(s.id);                                 // снять patient-edit-lock этого сокета
    this.metrics.connections.add(-1, { cell: env.CELL_CODE });
  }
}
```

### 9.3. Комнаты

Клиент **никогда не передаёт имя комнаты** — только тип и параметры; имя строит сервер после проверки прав (multi-tenancy §2.9).

| Комната | Кто вступает | Проверка при вступлении | Что приходит |
|---|---|---|---|
| `org:{org}:user:{mid}` | автоматически при подключении | членство активно | `notification.created`, `payment_intent.status_changed` (свои), `export.ready`, `import.progress` |
| `org:{org}:broadcast` | автоматически | — | `rbac.changed`, `subscription.changed`, `organization.maintenance`, `server_shutdown` |
| `org:{org}:branch:{b}:calendar:{date}` | `subscribe {room:'calendar', branch_id, date_from, date_to}` | `appointments.appointment.read` со scope, покрывающим филиал; диапазон ≤ 31 день | `appointment.*` в «маскированном» виде (без ФИО пациента), если у филиала `hide_other_doctors_patients` |
| `org:{org}:branch:{b}:calendar:{date}:full` | то же, автоматически вместо обычной | право видеть имена пациентов всех врачей (scope `branch`/`org` у `patients.patient.read`, либо настройка выключена) | `appointment.*` с полным объектом |
| `org:{org}:branch:{b}:ops` | `subscribe {room:'ops', branch_id}` | `booking.request.manage` или `appointments.appointment.status` в филиале | `booking_request.created`, `appointment.checked_in`, `waitlist.slot_available` |
| `org:{org}:patient:{p}` | `subscribe {room:'patient', patient_id}` | `patients.patient.read` в scope для этого пациента (`patientScopeWhere`) | `patient.locked_by`, `outbound_message.status_changed`, `file.ready`, `medical_record.signed` (только id и версия) |
| `org:{org}:cash:{cash_register_id}` | `subscribe {room:'cash', cash_register_id}` | `finance.payment.create` в филиале кассы | `payment.completed`, `fiscal_receipt.status_changed` |

Отписка — `emit('unsubscribe', {...})` или автоматически при разрыве. Переоценка при `rbac.changed`/`membership.changed`: сервер (через Redis adapter `fetchSockets` по комнате `org:{org}:user:{mid}`) выводит сокеты из всех комнат, кроме базовых, и шлёт `rbac.changed` — клиент перезапрашивает права и переподписывается.

### 9.4. События сервер → клиент

Формат единый: `{ type, id, organization_id, occurred_at, version?, data }`, где `id` — `outbox_events.id` (клиент дедуплицирует), `version` — версия агрегата (клиент игнорирует событие с `version ≤` имеющейся в кэше).

| Событие | Источник (outbox `event_type`) | `data` | Действие клиента (frontend-architecture §8.3) |
|---|---|---|---|
| `appointment.created` / `updated` / `status_changed` / `deleted` | `appointment.*` | Объект записи в формате API (или маскированный) | `setQueryData` для календарных ключей с проверкой `version`; при сомнении — `invalidateQueries` |
| `booking_request.created` | `booking_request.created` | `{id, branch_id, requested_start, service_name}` | Инвалидация очереди заявок + toast |
| `notification.created` | служебное `notification.created` | Объект уведомления | Счётчик колокольчика, toast по приоритету |
| `patient.locked_by` | Presence (Redis, не outbox) | `{patient_id, membership_id, display_name, since}` или `null` | Баннер «Карточку редактирует …» |
| `outbound_message.status_changed` | `message.status_changed` | `{id, status, channel}` | Обновить журнал сообщений пациента |
| `payment.completed` / `payment_intent.status_changed` | `payment.completed`, `payment_intent.*` | `{payment_id \| intent_id, status}` | Закрыть диалог ожидания Kaspi QR |
| `fiscal_receipt.status_changed` | `fiscal_receipt.*` | `{id, status, ofd_url?}` | Баннер нефискализированных чеков |
| `file.ready` | `file.ready` | `{id, thumbnail_url_expires_at}` | Обновить галерею |
| `rbac.changed` / `subscription.changed` | `rbac.changed`, `subscription.changed` | `{}` | Перезапросить `/me/permissions`, `/me/entitlements`; переподписаться |
| `server_shutdown` | api при SIGTERM | `{reconnect_in_ms}` | Переподключение с джиттером 0–5 с |

Медицинское содержимое (тексты медзаписей, диагнозы) по WS **не передаётся** никогда — только идентификаторы и версии.

### 9.5. Presence: редактирование карточки пациента

```ts
// client → server
socket.emit('presence.patient.lock', { patient_id })     // при открытии формы редактирования
socket.emit('presence.patient.heartbeat', { patient_id }) // каждые 20 с
socket.emit('presence.patient.unlock', { patient_id })

// server: Redis SET tisi:{cell}:lock:patient-edit:{org}:{patient_id} = {mid, socket_id, since} NX EX 60
// при успехе — broadcast в org:{org}:patient:{p} событие patient.locked_by
// при неуспехе — ответ { ok:false, locked_by:{...} } — форма открывается, но с предупреждением
```

Блокировка **информационная** (мягкая): сохранение защищено оптимистичной блокировкой `version` (api-specification §1.8), presence лишь снижает вероятность конфликта.

### 9.6. Публикация из worker и масштабирование

```mermaid
flowchart LR
  subgraph W["worker (OutboxRelay)"]
    R[RealtimeEmitter<br/>@socket.io/redis-emitter]
  end
  subgraph RD["Redis (Socket.IO adapter, pub/sub)"]
    CH[(канал socket.io#/app#)]
  end
  subgraph A1["api реплика 1"]
    G1[RealtimeGateway<br/>@socket.io/redis-adapter]
  end
  subgraph A2["api реплика 2"]
    G2[RealtimeGateway]
  end
  R -->|PUBLISH room + event| CH
  CH --> G1 & G2
  G1 -->|только сокетам в комнате| C1((клиенты))
  G2 --> C2((клиенты))
```

- `api` использует `@socket.io/redis-adapter` (pub/sub), `worker` — `@socket.io/redis-emitter` (без собственного Socket.IO-сервера).
- Ёмкость: Node.js-процесс уверенно держит 5–10 тыс. соединений при нашей интенсивности событий; цель года 1 (2 000 пиковых сессий, §1.4) — 2 реплики `api` с запасом. При > 20 000 соединений — sharded Redis adapter (`createShardedAdapter`, Redis 7 `SPUBLISH`) и/или выделенный деплоймент `api-ws` (тот же образ, `PROCESS_ROLE=api`, только gateway).
- Метрики: `ws_connections{cell}`, `ws_events_emitted_total{type}`, `ws_room_joins_denied_total{reason}`, задержка «COMMIT → emit» (`outbox_ws_latency_seconds`, цель p95 < 500 мс — §7.4).

---

## 10. Ячейки (cells) и резидентность данных

Модель ячеек, каталог `tisi_directory`, вход пользователя и процедура миграции арендатора — в [multi-tenancy.md](multi-tenancy.md) §7. Здесь — инфраструктурная сторона: что входит в ячейку, что глобально, как ячейки создаются и обновляются.

### 10.1. Состав ячейки и глобального контура

```mermaid
flowchart TB
  subgraph G["Глобальный control plane (без ПДн пациентов; размещение — kz1 до заключения юриста, multi-tenancy OQ-1)"]
    DIR[directory: slug → cell, HMAC(email) → cells]
    REL[Релизный контур: реестр образов, CI/CD, Terraform state]
    PM[Платформенные метрики без ПДн:<br/>число организаций, MRR, версии ячеек]
  end
  subgraph KZ1["Ячейка kz1 — РК (Алматы + DR Астана)"]
    K1[api / worker / scheduler] --- K2[(PostgreSQL)] --- K3[(Redis)]
    K1 --- K4[(S3 РК)]
    K1 --- K5[Наблюдаемость kz1]
  end
  subgraph UZ1["Ячейка uz1 — РУз (этап C, если требуется)"]
    U1[тот же стек]
  end
  DIR -. регистрация слагов .- K1
  DIR -. регистрация слагов .- U1
  REL -->|одинаковый образ git-sha| K1 & U1
  K5 -->|агрегаты без ПДн| PM
```

| Компонент | В ячейке | Глобально | Почему |
|---|---|---|---|
| PostgreSQL (все арендные данные, аудит, outbox) | ✓ | — | ПДн и медданные — только в стране (D-015) |
| S3 (файлы, экспорты, бэкапы) | ✓ | — | То же; бэкапы — во втором ЦОД той же страны |
| Redis, BullMQ, Socket.IO | ✓ | — | Содержит идентификаторы и кэши прав; задержка |
| Логи, трейсы, Sentry | ✓ | — | Даже «без ПДн» логи могут содержать идентификаторы; проще держать в стране (backend-architecture §13) |
| `directory` | — | ✓ | Только слаг, `cell_code`, HMAC(email) (DMP-06) |
| Платформенный биллинг (подписки, счета платформы) | ✓ (`SubscriptionsModule` в ячейке организации) | агрегаты MRR | Реквизиты клиник и ФИО владельцев — ПДн сотрудников клиник, тоже подлежат локализации ([raw-legal §8.1 п. 2](../../research/raw-legal.md)) |
| Образы, CI/CD, Terraform state | — | ✓ | Не содержат данных; секреты ячейки — в секрет-менеджере ячейки |
| Статика SPA (`apps/web`, `apps/booking`) | ✓ (nginx в ячейке) | CDN допустим | Бандлы не содержат данных |

### 10.2. Реестр ячеек

| Ячейка | Страна | Размещение | Этап | Правовое основание (по [raw-legal](../../research/raw-legal.md)) | Статус решения |
|---|---|---|---|---|---|
| `kz1` | РК | Основной ЦОД Алматы (2 зоны/2 зала, если провайдер даёт) + DR во втором ЦОД (Астана) | A | Ст. 12(2) Закона о ПД (ред. № 326-VIII), п. 19 ДСМ-30, требование ДСМ-80 о размещении ПО МИС в РК (§1.5, §2.4, §8.1) | Обязательно |
| `uz1` | РУз | ЦОД в Узбекистане | C | По raw-legal §8.1 п. 1: с 27.03.2026 локализация в РУз сохраняется только для биометрии, генетики и телеком-данных; обслуживание из `kz1` возможно при SCC/согласиях, **но отраслевые медицинские требования — [ЮРИСТ]**. multi-tenancy §7.1 исходил из обязательной локализации (ст. 27-1) — **расхождение, требует решения** (OQ-4) | Решение после заключения юриста |
| `kg1` | КР | Своя ячейка или обслуживание из `kz1` | C | Обязательной локализации по обзору ICNL нет, трансграничная передача — по ст. 89 Цифрового кодекса КР (raw-legal §6.2, §8.1) — [ЮРИСТ] | По умолчанию — из `kz1` с согласием на трансграничную передачу |
| `kz-dedicated-*` | РК | Выделенная ячейка для крупной сети | C (Enterprise) | Нагрузка/договор (multi-tenancy §6.5) | По запросу |

### 10.3. Создание и сопровождение ячеек

- **Инфраструктура как код:** модуль Terraform `infra/terraform/modules/cell` (сеть, ВМ/кластер, managed PG или Patroni, Redis, бакеты, KMS/секреты, DNS `api.<cell>`), параметры — `infra/terraform/cells/<cell>.tfvars`. Провайдер-специфика (Yandex Cloud KZ / PS Cloud / Kazteleport) — в отдельных провайдер-модулях; выбор провайдера — OQ-1.
- **Одинаковый код:** все ячейки работают на одном git-sha образа; отличия — только конфигурация (`CELL_CODE`, URL, ключи, перечень провайдеров по стране в `ProviderRegistry.available(country)`).
- **Релизы по ячейкам (волнами):** `staging` → `kz1` canary (10 % трафика `api`, 30 мин наблюдения SLO) → `kz1` 100 % → остальные ячейки. Миграции БД — expand/contract (§11.4), поэтому разные ячейки могут временно быть на соседних версиях.
- **Межъячеечные операции** запрещены, кроме: регистрация слага/HMAC в `directory`, отправка агрегатов без ПДн в платформенные метрики, процедура миграции арендатора (multi-tenancy §7.5) по отдельному согласованию.
- **Маршрутизация вебхуков провайдеров:** URL содержит хост ячейки (`api.tisi.kz/hooks/...`); единый Meta App для всех ячеек маршрутизирует по `phone_number_id` → ячейка через `directory` (отдельная таблица `platform.webhook_routes` — SA-P2, §17).

---

## 11. Окружения и топология развёртывания

### 11.1. Окружения

| Окружение | `APP_ENV` | Где | Данные | Кто имеет доступ | Назначение |
|---|---|---|---|---|---|
| `local` | `local` | Ноутбук разработчика, Docker Compose | Синтетические (сиды `pnpm db:seed`, генератор пациентов) | Разработчик | Разработка, интеграционные тесты (Testcontainers) |
| `dev` (preview) | `preview` | Облако РК, общий стенд + эфемерные стенды на PR (этап B, k8s namespace на PR, TTL 72 ч) | Синтетические | Команда | Демонстрация фичей, ручное тестирование, E2E в CI |
| `staging` | `staging` | ЦОД РК, топология как у prod в уменьшенном размере (2× api, 2× worker, PG primary + standby) | Синтетические + обезличенный снимок структуры (без ПДн; копировать prod-данные запрещено) | Команда, QA, пилотные клиники для приёмки | Приёмка релиза, нагрузочные тесты, учения DR, проверка миграций на объёме |
| `prod` (`kz1`) | `prod` | ЦОД РК: Алматы (основной) + Астана (DR) | Реальные | Только CI/CD и дежурный через bastion с записью сессий (multi-tenancy §8.1, SEC §16) | Клиники |

Песочницы провайдеров: `dev`/`staging` используют тестовые номера WhatsApp (Meta test number), тестовый бот Telegram, тестовую кассу Webkassa (если предоставляется), SMS — в «заглушку» `sms-sink` (сообщения пишутся в Mailpit-подобный UI), Kaspi — эмулятор `kaspi-mock` (OQ-2). Отправка реальных сообщений пациентам из не-prod окружений **запрещена** на уровне `ProviderRegistry` (`APP_ENV !== 'prod'` → только провайдеры с `sandbox: true` или allowlist номеров команды).

### 11.2. Локальная среда (Docker Compose)

```yaml
# infra/compose/compose.local.yml (фрагмент)
name: tisi-local
services:
  postgres:
    image: postgres:18
    environment: { POSTGRES_PASSWORD: dev, POSTGRES_DB: tisi }
    command: ["postgres", "-c", "shared_preload_libraries=pg_stat_statements", "-c", "wal_level=logical"]
    ports: ["5432:5432"]
    volumes: [pg:/var/lib/postgresql, ./initdb:/docker-entrypoint-initdb.d]   # роли tisi_owner/tisi_app/tisi_worker/tisi_relay
  pgbouncer:
    image: edoburu/pgbouncer:latest
    environment: { DATABASE_URL: postgres://tisi_app:dev@postgres:5432/tisi, POOL_MODE: transaction, MAX_CLIENT_CONN: 500 }
    ports: ["6432:5432"]
  redis:
    image: valkey/valkey:8
    command: ["valkey-server", "--appendonly", "yes", "--maxmemory-policy", "noeviction"]   # noeviction обязателен для BullMQ
    ports: ["6379:6379"]
  minio:
    image: minio/minio:latest
    command: server /data --console-address ":9001"
    ports: ["9000:9000", "9001:9001"]
  gotenberg:
    image: gotenberg/gotenberg:8
    ports: ["3001:3000"]
  clamav:
    image: clamav/clamav:1.4
  mailpit:
    image: axllent/mailpit:latest          # перехват писем и «SMS» (sms-sink пишет в SMTP mailpit)
    ports: ["8025:8025", "1025:1025"]
  otel-collector:
    image: otel/opentelemetry-collector-contrib:latest
  grafana-lgtm:
    image: grafana/otel-lgtm:latest         # Loki+Grafana+Tempo+Mimir в одном контейнере для local
    ports: ["3000:3000"]
volumes: { pg: {} }
```

`apps/api` запускается на хосте (`pnpm dev:api`, `pnpm dev:worker`, `pnpm dev:scheduler`) для быстрого перезапуска; `apps/web` — `pnpm dev:web` (Vite, прокси `/api`, `/ws` на `localhost:3000`).

### 11.3. Продуктивная топология `kz1`

**Этап A (MVP): Docker Compose на ВМ** (D-003) — минимум движущихся частей, но без единой точки отказа.

```mermaid
flowchart TB
  subgraph DC1["ЦОД 1 — Алматы"]
    subgraph ZA["Зона/зал A"]
      LB1[LB + WAF]
      APP1["ВМ app-1: api, worker, scheduler(leader)"]
      PG1[("ВМ pg-1: PostgreSQL primary<br/>Patroni + pgBackRest")]
      RD1[("redis-1 master + sentinel")]
    end
    subgraph ZB["Зона/зал B"]
      LB2[LB + WAF]
      APP2["ВМ app-2: api, worker, scheduler(standby)"]
      PG2[("ВМ pg-2: hot standby (синхронная реплика)")]
      RD2[("redis-2 replica + sentinel")]
    end
    RD3[("sentinel-3 на ВМ obs")]
    OBS["ВМ obs: OTel, Loki, Tempo, Mimir, Grafana, Sentry"]
    S3A[("S3 провайдера")]
    ETCD["etcd ×3 (на app-1, app-2, obs) для Patroni"]
  end
  subgraph DC2["ЦОД 2 — Астана (DR)"]
    PG3[("pg-dr: асинхронная реплика<br/>(standby cluster Patroni)")]
    BK[("Хранилище бэкапов: pgBackRest repo<br/>+ репликация S3, Object Lock")]
    APPDR["ВМ app-dr: холодный резерв (образы предзагружены)"]
  end
  LB1 & LB2 --> APP1 & APP2
  APP1 & APP2 --> PG1
  PG1 -->|sync streaming| PG2
  PG1 -->|async streaming| PG3
  PG1 -->|WAL archive| BK
  S3A -->|репликация объектов| BK
```

| Узел | MVP (мес. 6) | Год 1 | Примечание |
|---|---|---|---|
| app-1, app-2 | 4 vCPU, 8 ГБ | 8 vCPU, 16 ГБ ×3 | api ×2, worker ×1–2, scheduler ×1 на узел; gotenberg и clamav — на тех же ВМ с лимитами cgroup |
| pg-1, pg-2 | 8 vCPU, 32 ГБ, NVMe 500 ГБ | 16 vCPU, 64 ГБ, NVMe 2 ТБ | `shared_buffers` 25 %, `effective_cache_size` 70 %; PgBouncer на каждой app-ВМ |
| pg-dr | 8 vCPU, 32 ГБ | как primary | Асинхронная; RPO ≤ 5 мин (SEC-132) |
| redis-1/2 | 2 vCPU, 4 ГБ | 4 vCPU, 8 ГБ | AOF everysec, `noeviction` |
| obs | 4 vCPU, 16 ГБ, 1 ТБ | 8 vCPU, 32 ГБ | Хранение логов 30 дней |

Если у выбранного провайдера одна зона доступности (у Yandex Cloud KZ заявлена `kz1-a` — [raw-legal §5.4](../../research/raw-legal.md)), «зона B» размещается в другом зале/у другого провайдера в Алматы, а DR — у второго провайдера в Астане (SEC OQ-5).

**Этап B+: Kubernetes** (k3s на ВМ или managed k8s провайдера РК). Деплойменты: `api` (HPA по CPU 60 % и p95), `worker-default`, `worker-heavy` (`WORKER_QUEUES=pdf-render,files-process,imports,exports`), `worker-messages` (`messages-*`), `scheduler` (replicas 2, лидерство по lock), `gotenberg`, `clamav`; PostgreSQL остаётся на выделенных ВМ (Patroni) или managed-сервисе — не в k8s.

### 11.4. Поставка изменений

```mermaid
flowchart LR
  PR[Pull request] --> CI["CI: lint, typecheck, unit, integration<br/>(Testcontainers PG18+Redis), tenancy-suite,<br/>api:check, size-limit, Semgrep, SCA"]
  CI --> IMG["Сборка образа tisi-api:sha,<br/>tisi-web:sha; SBOM, подпись cosign"]
  IMG --> DEV[deploy dev]
  DEV --> E2E[Playwright E2E + axe]
  E2E --> STG["deploy staging<br/>migrate job → rolling"]
  STG --> GATE{"Ручное одобрение<br/>release manager"}
  GATE --> CAN["kz1 canary"] --> PROD["kz1 100 %"]
```

Правила миграций (expand/contract): (1) миграция выполняется отдельной задачей под `tisi_owner` **до** выкатки кода; (2) миграция совместима с предыдущей версией кода (новые колонки `NULL`/с `DEFAULT`, новые таблицы, новые индексы `CONCURRENTLY`); (3) удаление/переименование — только следующим релизом после того, как код перестал использовать; (4) тяжёлые бэкфиллы — через задачу `maintenance` порциями, не в миграции; (5) `lock_timeout = '3s'` в миграциях — при невозможности взять блокировку миграция падает, а не вешает прод.

Окно обслуживания: плановые работы с простоем — только в окне 02:00–04:00 по Алматы, ≤ 30 мин/мес, с уведомлением клиник за 72 ч (баннер + email владельцам); считаются ли они простоем по ДСМ-80 — SEC OQ-3.

---

## 12. Ёмкость и путь масштабирования

### 12.1. Принцип

Масштабируемся **по измеренному узкому месту**, а не заранее. Каждый шаг имеет количественный триггер (метрика из §13), стоимость и обратимость. Код с первого дня готов к шагам 2–5: stateless-процессы, `organization_id` в каждом ключе и индексе, разделение `WORKER_QUEUES`, read-модели отчётов, uuidv7.

```mermaid
flowchart LR
  S0["Шаг 0<br/>Вертикально:<br/>1 primary + sync standby,<br/>2 app-ВМ"] --> S1["Шаг 1<br/>Горизонтально stateless:<br/>N api, worker по классам очередей,<br/>k8s"]
  S1 --> S2["Шаг 2<br/>Реплики чтения:<br/>отчёты, поиск, экспорт,<br/>дашборды"]
  S2 --> S3["Шаг 3<br/>Партиционирование и архив:<br/>журналы по времени,<br/>холодное хранение файлов"]
  S3 --> S4["Шаг 4<br/>Разделение Redis,<br/>выделенный pg для reporting"]
  S4 --> S5["Шаг 5<br/>Ячейки:<br/>новая ячейка / выделенная<br/>ячейка для крупной сети"]
```

### 12.2. Шаги, триггеры и действия

| Шаг | Триггер (любой) | Действие | Обратимость | Ориентир по времени (§1.4) |
|---|---|---|---|---|
| 0. Вертикально | Старт | Primary 8 → 16 → 32 vCPU; RAM так, чтобы горячий набор (≈ 12 мес. записей, пациенты, проекции) помещался в `shared_buffers` + page cache | Высокая | MVP → год 1 |
| 1. Stateless горизонтально | CPU `api` > 60 % 15 мин; p95 API > 300 мс при CPU-причине; глубина `messages-*` растёт | HPA `api` 2→N; worker разнесены по классам очередей (`worker-messages`, `worker-heavy`, `worker-default`); переход на k8s (этап B) | Высокая | Год 1 |
| 2. Реплики чтения | CPU primary > 60 % при доле чтения > 70 %; отчёты > 20 % времени БД (`pg_stat_statements`) | 1–2 асинхронные реплики; на них — `ReportsModule`, полнотекстовый поиск пациентов, экспорт, дашборды; Prisma `$extends(readReplicas)` только для явно помеченных query-сервисов | Высокая | Год 1–2 |
| 3. Партиционирование и архив | Таблица > 100 млн строк или > 200 ГБ; autovacuum не успевает | Уже партиционированы с A: `audit_logs`, `outbox_events`, `inbound_webhook_events`, `regulatory_exchange_log`. Далее — `outbound_messages`, `message_delivery_events`, `appointment_status_history`, `dental_chart_events` по `created_at` (месяц/квартал); старые партиции `audit_logs` → отдельный tablespace / выгрузка в Parquet в S3 РК (поиск по запросу); файлы старше 2 лет → класс хранения Cold (≈ 8,91 ₸/ГБ·мес против 16,67 ₸ у Standard — Yandex Cloud KZ, [raw-legal §5.4](../../research/raw-legal.md)) | Средняя | Год 2–3 |
| 4. Разделение Redis / reporting | Redis CPU > 70 % или BullMQ > 5 000 jobs/s; отчётные запросы мешают репликам | Отдельные инстансы: `redis-queues` (BullMQ), `redis-cache` (права, rate limit, presence, Socket.IO); отдельная реплика/кластер для `reporting` с логической репликацией агрегатов | Средняя | Год 3 |
| 5. Ячейки | Primary > 32 vCPU и > 70 % CPU; > 5 000 организаций в ячейке; размер БД > 3 ТБ; требование страны; Enterprise-сеть с непропорциональной нагрузкой | Новая ячейка (новые организации идут туда) или перенос арендатора в выделенную ячейку процедурой multi-tenancy §7.5 | Низкая (дорого) | Год 3+ |

**Чего не делаем без доказательств:** шардирование одной БД (Citus) внутри ячейки, микросервисы, отдельный поисковый движок (D-003: `pg_trgm` достаточно до 10⁷ пациентов), CQRS с event sourcing для всего домена (event-журналы есть только там, где этого требует D-007).

### 12.3. Расчёт ключевых точек (год 3, §1.4)

| Ресурс | Нагрузка | Оценка | Вывод |
|---|---|---|---|
| API | 2 500 RPS пик | ~300–500 RPS на vCPU для типичного запроса с 2–3 SQL → 6–10 vCPU `api` | 4–6 реплик по 2 vCPU |
| PostgreSQL запись | 180 000 записей/день + 4,5 млн строк аудита/день ≈ 60–100 вставок/с в среднем, пики ×10 | Укладывается в один primary 16–32 vCPU; узкое место — хэш-цепочка аудита на организацию (backend OQ-5) | Мониторить `audit` отдельно |
| `audit_logs` | 4,5 млн/день ≈ 1,6 млрд/год, ~400 байт/строка → ~650 ГБ/год | Месячные партиции; горячие 13 мес. в PG, остальное — архив | Шаг 3 обязателен к году 3 |
| WebSocket | 12 000 сессий | 3 реплики `api` по 4 000 | Redis adapter достаточен; sharded — не нужен |
| Сообщения | 450 000/день, пик утром 08:00–10:00 → ~60/с | Limiter WhatsApp 70/с на номер платформы; собственные номера клиник не делят квоту | `platform_default` — несколько номеров при росте |
| Файлы | ~50 ТБ к году 3 | ≈ 50 000 ГБ × 16,67 ₸ ≈ 833 тыс. ₸/мес (Standard) против ≈ 445 тыс. ₸ при переводе 2/3 объёма в Cold [расчёт по ценам raw-legal §5.4] | Lifecycle-политика на класс хранения с года 2 |

---

## 13. Наблюдаемость, надёжность, DR

### 13.1. SLO и бюджет ошибок

Требование к поставщику МЦС: простой **не более 24 ч в год** (ДСМ-80 ред. 2025 по вторичному пересказу, D-015, [raw-legal §2.4](../../research/raw-legal.md)). 24 ч / 8 760 ч = 0,274 % → доступность **≈ 99,726 %**. Проектная цель (SEC-134) — **99,8 % в месяц** (бюджет ≈ 87,6 мин/мес ≈ 17,5 ч/год), что оставляет запас ≈ 6,5 ч/год на непредвиденное.

| SLO | SLI (как меряем) | Цель | Окно |
|---|---|---|---|
| Доступность API кабинета | Доля успешных (не 5xx, не таймаут) запросов к `/api/v1/*` + синтетика каждые 30 с из 2 точек в РК | ≥ 99,8 % | 30 дней |
| Доступность онлайн-записи | То же для `/public/v1/booking/*` | ≥ 99,8 % | 30 дней |
| Латентность API | p95 `http_server_duration` по маршрутам кабинета (без отчётов/экспорта) | ≤ 300 мс; p99 ≤ 1 с | 7 дней |
| Календарь | p95 `GET /appointments/calendar` (день, филиал до 10 кресел) | ≤ 400 мс | 7 дней |
| Real-time | p95 от COMMIT до доставки WS | ≤ 1 с | 7 дней |
| Напоминания | Доля сервисных сообщений, отправленных не позже 5 мин после `scheduled_at` | ≥ 99 % | 30 дней |
| Фискализация | Доля чеков `sent` в течение 15 мин после оплаты (норма ОФД — 15 мин, [raw-market §7.6](../../research/raw-market.md)) | ≥ 99,5 % | 30 дней |
| Долговечность | Потеря подтверждённых (COMMIT) транзакций | RPO ≤ 5 мин при потере ЦОД; 0 при отказе одного узла (синхронная реплика) | — |
| Восстановление | Время возврата сервиса | RTO ≤ 15 мин при отказе узла/зоны; ≤ 4 ч при потере ЦОД (SEC-132) | — |

Политика бюджета ошибок: израсходовано > 50 % месячного бюджета — заморозка рискованных релизов (только исправления); > 100 % — постмортем и план устранения обязательны.

### 13.2. Отказы и реакции

| Отказ | Обнаружение | Реакция | Влияние на пользователя | RTO / RPO |
|---|---|---|---|---|
| Падение реплики `api` | readiness, LB health | LB исключает узел; WS-клиенты переподключаются | Переподключение 1–5 с | 0 / 0 |
| Падение `worker` | `bullmq_worker_active`, stalled jobs | Задачи возвращаются как stalled и повторяются; relay переходит к другому лидеру (advisory lock освобождается вместе с сессией) | Задержка напоминаний/чеков до 1 мин | 1 мин / 0 |
| Отказ primary PostgreSQL | Patroni (TTL лидера 30 с) | Автоматическое переключение на синхронную реплику; PgBouncer переподключается по DNS/VIP | 30–60 с ошибок записи; клиент повторяет с тем же `Idempotency-Key` | ≤ 1 мин / 0 |
| Отказ Redis master | Sentinel | Переключение на реплику; возможна потеря ≤ 1 с BullMQ-операций — компенсируется outbox (события не помечены `published_at` → переотправятся) и cron-досылками | Кратковременные ошибки WS/rate limit | ≤ 30 с / ≤ 1 с |
| Отказ S3 провайдера | Синтетика upload/download | Загрузки временно недоступны (баннер); данные БД работают | Нельзя загрузить/открыть снимок | Зависит от провайдера |
| Отказ внешнего провайдера (Meta, SMS, Webkassa, Kaspi) | Ошибки адаптеров, health-check | Каскад каналов; повтор чеков; ручной режим Kaspi (integrations §1 п. 8) | Деградация функций, не основного сценария | — |
| Потеря ЦОД Алматы | Синтетика из Астаны, недоступность обеих зон | Ручное решение дежурного (runbook DR-1): promote `pg-dr`, развернуть app на `app-dr`, переключить DNS `api.tisi.kz` (TTL 60 с) | Простой до 4 ч | ≤ 4 ч / ≤ 5 мин |
| Логическая порча данных (ошибка релиза) | Алерты проекций, жалобы | PITR в изолированный контур, точечное восстановление строк арендатора | Частичная | По ситуации / до точки до инцидента |

### 13.3. Резервное копирование

По SEC-132 и [backup-recovery.md](../06-security/backup-recovery.md): pgBackRest — полный еженедельно, разностный ежедневно, непрерывный архив WAL, PITR 35 дней; репозиторий — во втором ЦОД РК, шифрование AES-256, Object Lock; S3 — версионирование и репликация в пределах РК; конфигурация и секреты ячейки — в зашифрованном бэкапе секрет-менеджера. Ежемесячное учение восстановления (SEC-133) с замером фактических RTO/RPO; ежеквартально — полное учение DR-1 на `staging`.

### 13.4. Наблюдаемость

| Сигнал | Инструмент | Хранение | Ключевые панели и алерты |
|---|---|---|---|
| Метрики | OTel SDK → Collector → Mimir/Prometheus | 13 мес. (downsampling) | RED по маршрутам, пулы БД, лаг outbox, очереди (§8.4), WS, ошибки адаптеров по провайдеру, `APPOINTMENT_CONFLICT` rate, бизнес-метрики (записей/час, оплат/час — аномалия падения = инцидент) |
| Логи | pino JSON → Loki | 30 дней | Без ПДн (backend-architecture §13); поиск по `request_id`, `org` |
| Трейсы | OTel → Tempo | 7 дней | Семплинг 10 % + все ошибки и > 1 с; сквозной `traceparent` HTTP → outbox → job |
| Ошибки | Sentry self-hosted в ячейке | 90 дней | `beforeSend` скраббинг; фронтенд — тот же Sentry |
| Синтетика | Blackbox exporter / k6 из 2 точек в РК | — | Логин, календарь, онлайн-запись, presign-upload каждые 30–60 с |
| БД | `pg_stat_statements`, postgres_exporter, auto_explain (> 500 мс) | 30 дней | Топ-запросы по организациям, блокировки, bloat, autovacuum, лаг реплик |
| Аудит доступа персонала | `audit_logs` (`actor_type='support'`), журнал bastion | ≥ 5 лет | Алерт на break-glass (multi-tenancy §8.3) |

Дежурство: on-call 24/7 с этапа коммерческого запуска (P1 — реакция 15 мин, P2 — 1 ч, P3 — следующий рабочий день); статус-страница `status.tisi.kz` (вне ячейки, без данных); правила уведомления клиник об инцидентах с ПДн — SEC §17 (клинике — не позднее 12–24 ч, чтобы она уложилась в 1 рабочий день по ст. 25(2)(8)).

---

## 14. Реестр архитектурных решений (ADR)

Формат: контекст → решение → рассмотренные альтернативы с причиной отказа → последствия → **условие пересмотра** (измеримый триггер). Полные тексты ADR хранятся в `docs/adr/NNNN-*.md` (MADR); здесь — реестр. Статусы: `accepted`, `proposed`, `superseded`.

| ADR | Решение | Статус | Связь |
|---|---|---|---|
| ADR-001 | Модульный монолит, три процесса | accepted | D-002 |
| ADR-002 | Изоляция арендаторов: общая схема + RLS | accepted | D-005 |
| ADR-003 | ORM: Prisma 7 + ручной SQL | accepted | D-003 |
| ADR-004 | Календарь: FullCalendar Premium за `CalendarAdapter` | accepted | D-003 |
| ADR-005 | Real-time: Socket.IO | accepted | D-003 |
| ADR-006 | Асинхронность: transactional outbox + BullMQ | accepted | D-002 |
| ADR-007 | REST + OpenAPI из Zod, без GraphQL | accepted | api-specification §1.1 |
| ADR-008 | Ячейки для резидентности | accepted | D-005, D-015 |
| ADR-009 | Сессия: access JWT в памяти + refresh в `__Host-` cookie | accepted | api-specification §1.3 |
| ADR-010 | Файлы: прямая загрузка в S3 РК по presigned URL | accepted | api-specification §1.11 |
| ADR-011 | PDF: Gotenberg + Handlebars | accepted | D-003 |
| ADR-012 | Поиск: PostgreSQL `pg_trgm`, без Elasticsearch | accepted | D-003 |
| ADR-013 | Инфраструктура: Compose на ВМ (A) → Kubernetes (B) | accepted | D-003 |
| ADR-014 | Наблюдаемость self-hosted в ячейке | accepted | D-015 |
| ADR-015 | Идентификаторы uuidv7, деньги `numeric` + строки в API | accepted | D-006 |
| ADR-016 | Неизменяемость: журналы + версии + сторно (не event sourcing всего домена) | accepted | D-007 |

### ADR-001. Модульный монолит vs микросервисы

- **Контекст.** Команда 4–8 инженеров, MVP за 5 месяцев (DR-8), сильная связность домена (запись ↔ пациент ↔ медкарта ↔ счёт), транзакционные инварианты (конфликты записи, баланс пациента), требование ≤ 24 ч простоя в год.
- **Решение.** Один репозиторий, один образ, процессы `api`/`worker`/`scheduler`; модули с жёсткими границами (публичные сервисы + события через outbox), линтеры границ.
- **Альтернативы.**

| Вариант | Плюсы | Минусы | Итог |
|---|---|---|---|
| Микросервисы с первого дня (запись, пациенты, финансы, сообщения) | Независимое масштабирование и деплой | Распределённые транзакции (сага для «запись → счёт → оплата → чек»), сетевые отказы, 5–10 сервисов на маленькую команду, сложная локальная разработка, дублирование tenant-контекста и RLS | Отвергнут |
| «Классический» монолит без границ | Быстрый старт | Через год — «большой ком грязи», невозможно вынести модуль | Отвергнут |
| Serverless (функции) | Нет серверов | Нет провайдера FaaS с ЦОД в РК с нужной зрелостью; холодные старты; WebSocket | Отвергнут |

- **Последствия.** Один деплой затрагивает всё — компенсируется canary и feature flags. Масштабирование — по процессам и классам очередей (§12).
- **Пересмотр.** Модуль выносится в сервис, если (а) ему нужен иной профиль масштабирования, который нельзя закрыть отдельным деплойментом того же образа, или (б) за ним закреплена отдельная команда ≥ 3 человек и > 30 % его изменений не связаны с остальным кодом. Кандидаты этапа C: `Messaging`, `Regulatory`, `Ai`.

### ADR-002. Изоляция арендаторов: RLS vs schema-per-tenant vs db-per-tenant

- **Контекст.** Тысячи мелких клиник (1–10 кресел), абсолютная изоляция (DR-1), сетевые отчёты внутри организации, экономика тарифа 14 900 ₸/филиал.

| Вариант | Изоляция | Стоимость на арендатора | Миграции | Кросс-арендные задачи (рассылки, биллинг) | Итог |
|---|---|---|---|---|---|
| **Общая схема + `organization_id` + RLS `FORCE` + составные FK** | Логическая, два контура (код + БД) | ≈ 0 | Одна миграция на ячейку | Простые (`ops.*`-функции) | **Принят** |
| Схема на арендатора | Сильнее (search_path) | Каталог PG растёт: 3 000 арендаторов × ~150 таблиц = 450 тыс. отношений → деградация `pg_catalog`, autovacuum, бэкапов | 3 000 миграций на релиз, частичные отказы | Сложно (UNION по схемам) | Отвергнут |
| БД на арендатора | Максимальная | Высокая (пулы соединений, бэкапы × N) | N миграций, оркестрация | Очень сложно | Отвергнут для массового сегмента; доступен как «выделенная ячейка» Enterprise (§10.2) |

- **Последствия.** Ошибка в RLS-политике = риск утечки → обязательные pgTAP-тесты каталога политик и автоматический кросс-арендный API-набор (multi-tenancy §9); индексы начинаются с `organization_id`; защита от noisy neighbor (multi-tenancy §6).
- **Пересмотр.** Требование регулятора о физической изоляции данных клиники или клиент Enterprise с договорным требованием → выделенная ячейка, без изменения модели.

### ADR-003. ORM: Prisma vs TypeORM vs Drizzle

| Критерий | Prisma 7 (+ `@prisma/adapter-pg`) | TypeORM 0.3 | Drizzle | Kysely / чистый SQL |
|---|---|---|---|---|
| Типобезопасность запросов | Высокая (генерируемый клиент) | Слабая (QueryBuilder строками, `any` в relations) | Высокая (SQL-подобный TS) | Высокая (Kysely) |
| RLS + `set_config` на транзакцию | Через interactive transaction + расширение (backend §7.4–7.5) | Через QueryRunner | Через транзакцию | Через транзакцию |
| `tstzrange`, `EXCLUDE`, партиции, триггеры | Не моделирует → ручной SQL в миграциях, `$queryRaw` | Частично | Лучше (custom types), но DDL всё равно руками | Полностью руками |
| Миграции | `prisma migrate` + ручной SQL в той же миграции | Известные проблемы генерации/дрейфа | drizzle-kit, зрелость ниже | Отдельный инструмент |
| Экосистема, найм в РК/СНГ | Широкая | Широкая, но репутация проблем | Растущая | Узкая |
| Производительность | Prisma 7 без Rust-движка (TS query compiler) — приемлемо | Приемлемо | Высокая | Высокая |

- **Решение.** Prisma 7 для CRUD и типовых запросов; ручной SQL для DDL (RLS, EXCLUDE, триггеры, партиции) и сложных запросов (календарь, отчёты) через `$queryRaw` с типизированными результатами (Zod-парсинг строк).
- **Пересмотр.** Доля `$queryRaw` в модуле > 30 % запросов через 2 месяца разработки (backend OQ-1) → модуль переходит на Drizzle/Kysely (сосуществуют на одном `pg`-пуле и том же `TenantTx`).

### ADR-004. Календарь: FullCalendar Premium vs собственная разработка

| Вариант | Срок | Стоимость | Риски | Итог |
|---|---|---|---|---|
| **FullCalendar 6 + Premium** (resource-timegrid, resource-timeline) за `CalendarAdapter` | 3–4 недели интеграции | Лицензия Premium (коммерческая, на разработчиков, ежегодное продление — цену уточнить у вендора; в research цены нет) | Стилизация под нашу дизайн-систему; CSP `style-src` (SEC OQ-8); зависимость от вендора | **Принят** |
| Собственный календарь (Vue + виртуализация) | 3–4 месяца для ресурсов, DnD, resize, зон, доступности, печати | Зарплата 1–2 FE на квартал (существенно дороже лицензии) | Ошибки в краевых случаях (DST не актуален для РК с 2024, но актуален для будущих рынков), доступность | Отвергнут для MVP |
| Schedule-X | 2–3 недели | Премиум-плагины платные | Моложе, меньше ресурсных видов | Резерв |
| vue-cal | 1–2 недели | Бесплатно | Нет полноценных ресурсов | Отвергнут |

- **Последствия.** Весь код календаря обращается к `CalendarAdapter` (frontend-architecture §12), а не к API FullCalendar; бизнес-правила (свободные окна, конфликты) — в `modules/calendar/domain`, не в колбэках библиотеки.
- **Пересмотр.** После MVP (D-003): если > 25 % дефектов календаря связаны с ограничениями библиотеки или стоимость лицензии на команду превысит 1 месяц работы FE-разработчика в год.

### ADR-005. Real-time: Socket.IO vs SSE vs нативный WebSocket

| Критерий | **Socket.IO 4** | SSE (EventSource) | Нативный WS (`ws`) | Long polling |
|---|---|---|---|---|
| Направление | Двунаправленное (subscribe, presence, auth.refresh) | Только сервер → клиент; подписки — отдельными REST-вызовами | Двунаправленное | Сервер → клиент |
| Комнаты, broadcast между репликами | Встроено + Redis adapter/emitter | Писать самим (Redis pub/sub + реестр подписок) | Писать самим | Писать самим |
| Реконнект, буферизация, ack | Встроено | Реконнект встроен, `Last-Event-ID` | Писать самим | — |
| Авторизация Bearer | `auth` в handshake | Только cookie/query (EventSource не умеет заголовки) → конфликт с моделью «токен в памяти» | Через первый кадр | Заголовок |
| Прокси/HTTP/2 | Фолбэк на polling | Хорошо через HTTP/2 | Иногда блокируется | Везде |
| NestJS | `@nestjs/websockets` первоклассно | Через `@Sse()` | Адаптер `ws` | — |

- **Решение.** Socket.IO (D-003): нужны комнаты с авторизацией на подписку, presence редактирования карточки, обновление токена без разрыва и публикация из worker — всё это у Socket.IO готово.
- **Последствия.** Протокол Socket.IO (не «чистый» WS) — клиент обязан использовать `socket.io-client`; sticky sessions для polling-фолбэка.
- **Пересмотр.** Публичный API этапа C для партнёров — real-time через исходящие вебхуки и, возможно, SSE `/api/v1/events` (стандартный протокол для внешних клиентов), не Socket.IO.

### ADR-006. Асинхронность: transactional outbox + BullMQ

- **Альтернативы:** прямая постановка задач из HTTP-обработчика (dual-write: потеря событий при сбое между COMMIT и `queue.add`) — отвергнута; pg-boss (очереди в PostgreSQL — меньше компонентов, но нагрузка на OLTP-БД, слабее rate limiting и наблюдаемость) — отвергнут; Temporal (долгие саги, но отдельный кластер и экспертиза) — избыточен; Kafka/RabbitMQ — избыточны для объёма и команды.
- **Решение.** Outbox в той же транзакции (§7) + BullMQ на Redis (D-003): limiter на провайдера, delayed jobs (напоминания, fallback-check), приоритеты, повторы с backoff, Job Schedulers для cron.
- **Пересмотр.** > 5 000 jobs/s на ячейку или требования к упорядоченности по ключу — оценить BullMQ Pro (группы) или Redis Streams/Kafka для `domain-events`.

### ADR-007 – ADR-016 (кратко)

| ADR | Альтернативы и причина отказа | Пересмотр |
|---|---|---|
| ADR-007 REST + OpenAPI | GraphQL — сложнее авторизация по полям/строкам и rate limiting (api-specification §1.1); tRPC — привязывает внешних партнёров к TS | Публичный API этапа C остаётся REST |
| ADR-008 Ячейки | Один глобальный регион — нарушает локализацию (D-015); «гео-шардирование» одной БД — межстрановые реплики ПДн | Юридическое заключение по UZ/KG (§10.2) |
| ADR-009 JWT в памяти + refresh cookie | JWT в localStorage — XSS-кража; серверные сессии на cookie для всего API — CSRF-поверхность и sticky-кэш; BFF — лишний компонент | Появление мобильного нативного приложения (refresh в Keychain/Keystore) |
| ADR-010 Presigned upload в S3 | Загрузка через API — нагрузка и лимиты тела, таймауты на снимках до 2 ГБ | Провайдер S3 в РК без поддержки presigned/`content-length-range` (backend OQ-3) |
| ADR-011 Gotenberg | Puppeteer в процессе worker — утечки памяти Chromium в основном процессе; pdfmake/PDFKit — сложная вёрстка kk/ru/en шаблонов | Нагрузка > 50 PDF/с |
| ADR-012 `pg_trgm` | Elasticsearch/OpenSearch — ещё один кластер с ПДн в РК, синхронизация, стоимость | > 10⁷ пациентов в ячейке или p95 поиска > 300 мс на реплике |
| ADR-013 Compose → k8s | k8s с первого дня — операционная нагрузка на маленькую команду; PaaS — нет зрелых PaaS с ЦОД в РК | Этап B или > 6 app-узлов |
| ADR-014 Self-hosted наблюдаемость | Datadog/New Relic/облачный Sentry — трансграничная передача потенциально персональных идентификаторов (raw-legal §8.1 п. 3) | Появление поставщика в РК с DPA |
| ADR-015 uuidv7 + `numeric` | bigserial — утечка объёмов и коллизии при миграции между ячейками; float для денег — ошибки округления | — |
| ADR-016 Журналы + версии + сторно | Полный event sourcing — сложность проекций и запросов для всего домена; «мягкое удаление» везде — не обеспечивает неизменяемость | — |

---

## 15. Атрибуты качества → тактики → проверка

Сценарии качества в формате «стимул → среда → отклик → мера». Числовые цели НФТ детализируются в `03-product/nfr.md` (NFR-*); здесь — архитектурная трассировка.

| Атрибут | Сценарий (мера) | Архитектурные тактики | Где описано | Как проверяем |
|---|---|---|---|---|
| **Доступность** | Отказ любого одного узла в рабочее время → сервис продолжает работать, ошибки ≤ 60 с; годовой простой ≤ 24 ч (**≈ 99,73 %**, требование к поставщику МЦС, D-015); проектно 99,8 %/мес | Stateless api/worker ×2+, Patroni с синхронной репликой, Redis Sentinel, DR-ЦОД в Астане, graceful shutdown, идемпотентные повторы, деградация интеграций без блокировки приёма | §5, §11.3, §13 | Ежемесячные chaos-учения на staging (kill primary, kill redis, kill worker); SLO-отчёт по синтетике; учение DR ежеквартально |
| **Целостность расписания** | 50 параллельных попыток записать на один слот → ровно одна успешна, остальные 409 | `EXCLUDE USING gist` по `tstzrange`, оптимистичная блокировка `version`, идемпотентность | §6.1, database-design §8.1 | Тест конкурентной записи (backend §17.3) в CI |
| **Изоляция арендаторов** | Запрос с токеном организации A к ресурсу B → 404; задача без `organizationId` не исполняется | 6 слоёв изоляции, RLS `FORCE`, составные FK, ключи Redis/S3/комнаты WS с `org` | multi-tenancy §2 | pgTAP, автогенерированный кросс-арендный набор по OpenAPI, Semgrep-правила; блокирующий gate в CI |
| **Производительность** | 400 RPS (год 1) → p95 ≤ 300 мс API, ≤ 400 мс календарь; LCP кабинета ≤ 2,5 с на среднем Android 4G | Индексы с `organization_id`, keyset-пагинация, агрегаты отчётов, кэш прав, PgBouncer, бюджеты бандла, виртуализация | §12, frontend-architecture §17 | k6-нагрузка на staging перед каждым минорным релизом; Lighthouse CI; RUM web-vitals |
| **Масштабируемость** | Рост ×10 организаций → без переписывания кода | Шаги §12 с триггерами; ячейки | §12 | Ежеквартальный capacity review по метрикам |
| **Надёжность асинхронных процессов** | Падение Redis/worker в момент оплаты → чек будет выбит, напоминание отправлено, без дублей | Outbox, `jobId` = бизнес-ключ, `processed_events`, `findByExternalId` для ККМ, cron-досылки | §7, §8 | Интеграционные тесты с «убийством» процесса между шагами; метрика `fiscal_receipts_failed_open` |
| **Безопасность** | Компрометация access token → окно ≤ 15 мин; повтор refresh → отзыв сессии; XSS не даёт украсть refresh | JWT в памяти, `__Host-` cookie, ротация refresh, CSP, MFA для владельцев, аудит с хэш-цепочкой | security-requirements | Пентест перед запуском и ежегодно; DAST в CI (ZAP baseline) |
| **Аудируемость** | «Кто открывал медкарту пациента X за 2026 год» — ответ ≤ 5 с | `audit_logs` с `patient_id`, партиции, индекс `(organization_id, patient_id, created_at)` | database-design §17.1 | Тест отчёта «кто смотрел» на объёме 100 млн строк (staging) |
| **Резидентность** | Ни один байт ПДн пациента KZ не хранится вне РК | Ячейки, self-hosted наблюдаемость, флаг `crossBorder` у адаптеров, реестр субпроцессоров | §10, integrations §1 п. 6 | Ежеквартальный контроль SEC-135; Terraform policy (OPA) — ресурсы только в регионах РК |
| **Восстанавливаемость** | Потеря ЦОД → RTO ≤ 4 ч, RPO ≤ 5 мин; логическая ошибка → PITR до минуты | pgBackRest + WAL во втором ЦОД, S3-репликация, runbook DR-1 | §13.2–13.3 | Ежемесячное восстановление (SEC-133), замер фактических RTO/RPO |
| **Модифицируемость** | Новый провайдер SMS/ККМ подключается без изменения доменных модулей ≤ 5 дней | Адаптеры за интерфейсами, `ProviderRegistry`, конфигурация в `config_encrypted` | integrations §4 | Архитектурный тест: доменные модули не импортируют `integrations/providers/*` |
| **Локализуемость** | Новый язык интерфейса без изменения кода; документы на языке пациента | vue-i18n с ленивыми бандлами, ICU, i18n-поля `jsonb`, шаблоны PDF по `locale` | frontend-architecture §18 | Линтер литералов; скриншот-тесты kk |
| **Работа при плохой сети** | Потеря сети на 10 мин во время приёма → черновик медзаписи не потерян, расписание дня читается | PWA, IndexedDB-кэш расписания, очередь черновиков с `client_draft_id` (DMP-12) | frontend-architecture §16 | Playwright `setOffline(true)` |
| **Наблюдаемость** | Любой 500 → за ≤ 2 мин найти трейс по `request_id` из UI | `request_id` во всех ответах, логах, задачах, событиях; OTel сквозь outbox | §13.4 | Учебные инциденты (game days) |
| **Соответствие МЦС (REG)** | Требования ДСМ-80 (ЭЦП, журналы, интеграции МЗ, kk+ru, хостинг в РК, простой ≤ 24 ч/год) | RegulatoryModule, SignaturesModule, аудит, ячейка `kz1` | D-013, integrations §12–13 | Протокол испытаний ИБ; чек-лист по тексту приказа № 79 после его получения |

---

## 16. Открытые вопросы

| # | Вопрос | Влияние | Владелец | Срок |
|---|---|---|---|---|
| OQ-1 | Выбор провайдера ЦОД в РК (Yandex Cloud KZ / PS Cloud / QazCloud / Kazteleport) с учётом: число зон, наличие KMS/HSM и сертифицированных СКЗИ, managed PostgreSQL 18, S3 с presigned POST/`x-amz-checksum-sha256`, возможность пройти испытания ИБ для МЦС ([raw-legal §5.4](../../research/raw-legal.md)) | Топология §11.3, стоимость, DR | CTO + юрист | До начала мес. 2 |
| OQ-2 | Наличие песочниц у Kaspi Pay и Webkassa/ReKassa; без них — собственные эмуляторы `kaspi-mock`, `fiscal-mock` по контракту адаптеров | Тестирование денежных потоков | Tech lead интеграций | Мес. 3 |
| OQ-3 | Считаются ли плановые работы простоем по ДСМ-80 (SEC OQ-3); от ответа зависит, нужен ли zero-downtime для всех миграций или достаточно окна 30 мин/мес | Процесс релизов §11.4 | Юрист | До подачи на МЦС |
| OQ-4 | Обязательна ли отдельная ячейка `uz1` (raw-legal §8.1: с 27.03.2026 локализация в РУз сужена до биометрии/генетики/телеком-данных, но медицинские отраслевые нормы не проверены) и `kg1`; синхронизировать вывод с multi-tenancy §7.1 | Стоимость экспансии этапа C | Юрист | До решения о выходе в UZ/KG |
| OQ-5 | Размещение `directory` (глобальный каталог): допустимо ли держать HMAC(email) вне страны ячейки (multi-tenancy OQ-1) | §10.1 | Юрист | До второй ячейки |
| OQ-6 | `directory` — отдельное приложение `apps/directory` в монорепо или режим `PROCESS_ROLE=directory` образа `apps/api` (D-004 не содержит `apps/directory`) | Структура монорепо | CTO | До второй ячейки |
| OQ-7 | Patroni на ВМ vs managed PostgreSQL провайдера: managed упрощает эксплуатацию, но нужны PG 18, `uuidv7()`, расширения (`btree_gist`, `pg_trgm`, `unaccent`, `pg_stat_statements`), логическая репликация, доступ к WAL для pgBackRest или эквивалентный PITR | §11.3 | DevOps | Мес. 1 |
| OQ-8 | Маскирование календарных WS-событий (два варианта комнат vs «только id + version») — backend OQ-8; замер нагрузки | §9.3 | Tech lead | После пилота |
| OQ-9 | Стоимость и модель лицензии FullCalendar Premium (в research нет) и число лицензируемых разработчиков | ADR-004 | CTO | Мес. 1 |
| OQ-10 | Нужен ли синхронный режим реплики в DR-ЦОД для RPO = 0 при потере ЦОД (задержка Алматы–Астана ~15–25 мс [гипотеза] увеличит латентность записи) — или RPO ≤ 5 мин приемлем для МЗ | §13.1 | CTO + юрист | До подачи на МЦС |
| OQ-11 | Хранение логов: достаточно ли 30 дней в Loki с учётом требований ЕТ ПП № 832 о журналах (3 года) — возможно, журналы событий ИБ (не прикладные логи) нужно хранить 3 года отдельно (SEC OQ-2) | §13.4, объём хранилища | Юрист + ИБ | Мес. 3 |

---

## 17. Предложения к модели данных

Каноничный список — [backend-architecture.md](backend-architecture.md) §20 (DMP-xx). Этот документ опирается на: DMP-01 (`processed_events`), DMP-02 (расширение `outbox_events`), DMP-04 (`regulatory_submissions`), DMP-05 (`inbound_webhook_events`), DMP-06 (каталог ячеек), DMP-08 (`fiscal_devices`), DMP-09 (`payment_intents`), DMP-10 (ключи организаций), DMP-11 (`push_subscriptions`), DMP-12 (офлайн-черновики), DMP-15 (`device_agents`), DMP-16 (`usage_counters`), DMP-22, DMP-23, DMP-25 (`limits.ws_connections`), DMP-38 (роли и функции кросс-арендного доступа).

Дополнительные предложения этого документа (рекомендуется перенести в общий список backend-architecture.md):

| ID | Предложение | Обоснование |
|---|---|---|
| SA-P1 | Таблица `platform.job_failures` (вне арендных схем, роль `tisi_platform`): `id`, `cell_code`, `queue`, `job_name`, `job_id`, `organization_id NULL`, `attempts`, `error_code`, `error_message` (без ПДн), `failed_at`, `resolved_at`, `resolved_by` | Учёт окончательно упавших задач дольше срока хранения BullMQ (7 дней), разбор инцидентов, метрики качества интеграций (§8.1) |
| SA-P2 | `platform.webhook_routes` в `tisi_directory`: `provider`, `external_account_id` (например, `phone_number_id` WhatsApp), `cell_code`, PK `(provider, external_account_id)` | Единый Meta App на несколько ячеек: маршрутизация входящего вебхука в ячейку без ПДн (§10.3); дополняет DMP-22 |
| SA-P3 | `fiscal_receipts.status_changed_at timestamptz` и индекс `(organization_id, status, created_at) WHERE status IN ('pending','failed')` | SLO фискализации «15 мин» и алерт `fiscal_receipts_failed_open` (§8.4, §13.1) |
| SA-P4 | Добавить в `CRON_JOBS` (backend-architecture §11.1) задачи, помеченные «добавить» в §8.3: `fiscal.shift-guard`, `sms.dlr-poll`, `connections.health`, `whatsapp.templates-sync`, `retention.apply`, `keys.rotate-dek`, `device-agents.offline-check`, `regulatory.dispatch-due`, `ai.poll-results`; удалить `messages-dispatch-proxy` из примера `CronRegistry` | Согласованность канонического реестра (§8) |
| SA-P5 | `organizations.settings.realtime.hide_other_doctors_patients` → вынести в `branches.settings` (или поле `branches.hide_other_doctors_patients bool`), т.к. имя комнаты WS зависит от филиала | Выбор между комнатами `calendar:{date}` и `calendar:{date}:full` на уровне филиала (§9.3) |
