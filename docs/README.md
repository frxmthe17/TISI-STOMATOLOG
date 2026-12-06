# Tisi — облачная операционная система стоматологической клиники

> Комплект продуктовой, бизнесовой и технической документации. Версия 1.0, дата исследования и проектирования — **06.12.2026**. «Tisi» — рабочее название (каз. «тіс» — зуб), до запуска нужна проверка товарного знака.

## Что это за продукт

Мультиарендная SaaS-платформа для частных стоматологических клиник. В одном продукте связаны:
- запись пациентов: календарь по врачам и креслам, онлайн-запись, лист ожидания;
- лечение: зубная формула с поверхностями и неизменяемой историей, медкарта с подписью и исправлениями, планы лечения с вариантами;
- деньги: счета из выполненных услуг, оплаты (включая Kaspi), депозиты, долги, касса, фискальные чеки;
- коммуникации: подтверждения и напоминания в WhatsApp, SMS и Telegram;
- управление: дашборды по ролям, отчёты, сотрудники, филиалы, аудит.

На этапах B и C добавляются CRM, склад, зарплата, лаборатории, сетевая аналитика и API.

Продаётся по подписке за филиал: Start / Standard / Professional / Enterprise, от 14 900 ₸ в месяц, оплата помесячно или за год со скидкой. Детали — в [02-business/pricing-strategy.md](02-business/pricing-strategy.md).

## Для кого

- **Основной сегмент:** частные клиники Казахстана на 1–10 кресел. Решение о покупке принимает владелец, часто он же практикующий врач.
- **Ежедневные пользователи:** администраторы, врачи, ассистенты, владельцы, управляющие, бухгалтеры, кладовщики.
- **Следующие рынки:** сети клиник (этап C), затем Узбекистан и Кыргызстан. Для них будут отдельные ячейки хранения данных.

## Почему клиники выберут нас

1. Процесс «формула → план → запись → медзапись → счёт → оплата» связан, повторно вводить данные не нужно.
2. Двойная запись запрещена на уровне базы данных. Медицинская и финансовая история неизменяема, все действия попадают в аудит.
3. Тариф «всё включено» для своего размера, без десятка платных опций. Входная цена ниже, чем у лидеров рынка.
4. Продукт сделан для Казахстана: казахский язык, Kaspi, официальный WhatsApp, фискализация, ИИН, хранение данных в РК, трек включения в перечень МЦС.
5. Перенос данных бесплатно, запуск за один день, удобно работать с телефона и планшета.

## Технологический стек

| Слой | Технологии |
|---|---|
| Frontend | Vue 3, TypeScript, Vite, Pinia, Vue Router, PrimeVue (unstyled) + Tailwind CSS 4, TanStack Query, VeeValidate + Zod, FullCalendar Premium, ECharts, vue-i18n, date-fns, Vitest, Playwright |
| Backend | Node.js 24 LTS, NestJS 11, TypeScript, Prisma ORM 7 + SQL-миграции, Zod-контракты → OpenAPI 3.1, BullMQ, Socket.IO |
| Данные | PostgreSQL 18 (RLS, EXCLUDE-ограничения, партиционирование), Redis 7, S3-совместимое хранилище в РК |
| Инфраструктура | Docker, Docker Compose → Kubernetes, GitHub Actions, OpenTelemetry + Grafana stack, Sentry, Gotenberg (PDF), ClamAV |

Обоснование каждого выбора — в [decision-log.md](decision-log.md) (D-003) и [05-architecture/system-architecture.md](05-architecture/system-architecture.md).

## Основные модули

Авторизация · Организация и онбординг · Подписка · Филиалы · Роли и права · Сотрудники и графики · Дашборды · Календарь и запись · Лист ожидания · Онлайн-запись · Пациенты · Зубная формула · Медкарта · Планы лечения · Прайс · Финансы и касса · Фискализация · Уведомления и автоматизация · Документы · Файлы · Отчёты · CRM и задачи (B) · Склад (B) · Зарплата (B) · Лаборатории (B) · Аудит · Локализация · Импорт/экспорт · Регуляторный трек РК.

Каталог модулей с оценкой ценности и стоимости — в [03-product/product-modules.md](03-product/product-modules.md).

## Документация

| Раздел | Документы |
|---|---|
| **Сквозные решения** | [decision-log.md](decision-log.md) — единый источник правды; при противоречии прав именно он |
| **01 Исследование** | [competitor-analysis](01-research/competitor-analysis.md) · [odontoflow-analysis](01-research/odontoflow-analysis.md) · [dentist-plus-analysis](01-research/dentist-plus-analysis.md) · [competitor-feature-matrix](01-research/competitor-feature-matrix.md) · [market-analysis](01-research/market-analysis.md) · [target-audience](01-research/target-audience.md) · [swot-analysis](01-research/swot-analysis.md) |
| **02 Бизнес** | [business-plan](02-business/business-plan.md) · [business-model](02-business/business-model.md) · [pricing-strategy](02-business/pricing-strategy.md) · [financial-model](02-business/financial-model.md) (+ `financial-model.py`, `.csv`) · [go-to-market](02-business/go-to-market.md) |
| **03 Продукт** | [product-vision](03-product/product-vision.md) · [product-strategy](03-product/product-strategy.md) · [product-blueprint](03-product/product-blueprint.md) · [product-modules](03-product/product-modules.md) · [user-roles](03-product/user-roles.md) · [user-journeys](03-product/user-journeys.md) · [user-stories](03-product/user-stories.md) · [prd](03-product/prd.md) (части: [01-platform](03-product/prd/01-platform.md) · [02-scheduling-patients](03-product/prd/02-scheduling-patients.md) · [03-clinical](03-product/prd/03-clinical.md) · [04-finance-operations](03-product/prd/04-finance-operations.md) · [05-nfr](03-product/prd/05-nfr.md)) · [mvp-scope](03-product/mvp-scope.md) · [roadmap](03-product/roadmap.md) |
| **04 Дизайн** | [ux-ui-concept](04-design/ux-ui-concept.md) · [design-system](04-design/design-system.md) · [screen-map](04-design/screen-map.md) · [navigation-map](04-design/navigation-map.md) · [interface-specification](04-design/interface-specification.md) |
| **05 Архитектура** | [system-architecture](05-architecture/system-architecture.md) · [frontend-architecture](05-architecture/frontend-architecture.md) · [backend-architecture](05-architecture/backend-architecture.md) · [database-design](05-architecture/database-design.md) · [er-diagram](05-architecture/er-diagram.md) · [api-specification](05-architecture/api-specification.md) (модули: [01-platform](05-architecture/api/01-platform.md) · [02-scheduling-patients](05-architecture/api/02-scheduling-patients.md) · [03-clinical](05-architecture/api/03-clinical.md) · [04-finance-operations](05-architecture/api/04-finance-operations.md)) · [integrations](05-architecture/integrations.md) · [multi-tenancy](05-architecture/multi-tenancy.md) |
| **06 Безопасность** | [security-requirements](06-security/security-requirements.md) · [threat-model](06-security/threat-model.md) · [data-protection](06-security/data-protection.md) · [backup-recovery](06-security/backup-recovery.md) |
| **07 Разработка** | [technical-specification](07-development/technical-specification.md) · [coding-standards](07-development/coding-standards.md) · [testing-strategy](07-development/testing-strategy.md) · [deployment-strategy](07-development/deployment-strategy.md) · [devops](07-development/devops.md) |
| **08 Планирование** | [development-estimation](08-planning/development-estimation.md) · [team-structure](08-planning/team-structure.md) · [implementation-roadmap](08-planning/implementation-roadmap.md) · [risks-and-dependencies](08-planning/risks-and-dependencies.md) |

Первичные материалы исследования (сырые заметки с источниками, скриншоты закрытого кабинета OdontoFlow, образцы ответов его API) лежат в `../research/`.

## Порядок дальнейшей разработки

1. **Подтвердить решения, которые нельзя принять без заказчика.** Список открытых вопросов — в конце [08-planning/risks-and-dependencies.md](08-planning/risks-and-dependencies.md). Главные: юрлицо-резидент РК; запрос к МЗ/РЦЭЗ о текущей редакции требований к МЦС (приказ № 79 от 17.07.2026); выбор дата-центра в РК; бюджет и команда.
2. **Нулевой спринт (2–4 недели):**
   - монорепозиторий по D-004, CI/CD, staging в ДЦ РК;
   - дизайн-система в коде и макеты экранов A1;
   - базовая схема БД с RLS и тестами изоляции.
3. **A1, месяцы 1–4: пилотная версия.** Авторизация → организация, роли, филиалы, сотрудники → пациенты, прайс, импорт → календарь → формула и медкарта → планы → счета и оплаты → напоминания → дашборды. Пилоты в 5 клиниках.
4. **A2, месяцы 5–6: коммерческий запуск.** Возвраты, смены кассы, фискализация, онлайн-запись, документы и подписи, тарифы, экспорт, отчёты.
5. **B, месяцы 7–9:** CRM, автоматизации, склад, зарплата, Kaspi Pay, телефония, ЭЦП.
6. **C, месяцы 10–12:** сетевая аналитика, кастомные роли, API и вебхуки, BI, рентген-мост, ячейка в Узбекистане.
7. **Параллельно с первого месяца — регуляторный трек (REG):** соответствие требованиям к МЦС и подача на включение в перечень.

Правила работы с документацией:
- любое изменение сквозного решения сначала вносится в `decision-log.md`, затем в зависимые документы;
- ID требований не переиспользуются;
- PRD, схема БД и API меняются в одном pull request.
