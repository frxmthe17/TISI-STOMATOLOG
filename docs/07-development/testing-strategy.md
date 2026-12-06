# Testing Strategy — стратегия тестирования Tisi

> Версия 1.0 · 2026-12-07 · Владелец: QA lead (совместно с CTO). Обязательна для всех приложений монорепозитория.
> Канон, на который опирается документ: [05-nfr.md](../03-product/prd/05-nfr.md) (NFR-001 – NFR-082), [security-requirements](../06-security/security-requirements.md) (SEC-041, SEC-104 – SEC-114), [multi-tenancy §9](../05-architecture/multi-tenancy.md), [backend-architecture §17](../05-architecture/backend-architecture.md), [frontend-architecture §19](../05-architecture/frontend-architecture.md), [backup-recovery §8](../06-security/backup-recovery.md), D-005 – D-007, D-013, D-015.
> Технические детали настройки Vitest/Playwright/Testcontainers описаны в архитектурных документах и здесь не повторяются — здесь **что, сколько, где и с какими порогами** тестируем и **когда релиз считается готовым**.
> Связанные: [coding-standards.md](coding-standards.md), [devops.md](devops.md), [deployment-strategy.md](deployment-strategy.md).

## 1. Цели и принципы

### 1.1. Что защищают тесты (по убыванию цены ошибки)

| # | Риск | Цена ошибки | Главная защита |
|---|---|---|---|
| R1 | Утечка данных между клиниками | Уголовно-административная ответственность, потеря рынка (D-005, D-015) | Автоматический кросс-арендный набор на каждый PR (SEC-041) + pgTAP RLS + канарейки в проде |
| R2 | Потеря или искажение медицинских и финансовых данных, изменение задним числом | Юридическая значимость медкарты, налоговые риски, МЦС (D-007, D-013) | Интеграционные тесты неизменяемости на реальном PostgreSQL, property-based тесты денег, ночная сверка проекций (NFR-037) |
| R3 | Двойное бронирование, «пропавшие» записи | Прямой ущерб клинике и пациенту | `EXCLUDE`-ограничения + тест 50 параллельных запросов (backend §17.3) + E2E «два браузера» |
| R4 | Простой > бюджета 24 ч/год | Потеря статуса поставщика МЦС (SEC-134) | Тесты миграций, канареечный релиз, chaos-тесты, учения DR |
| R5 | Фискальный чек не выдан / выдан дважды | Штрафы клинике по налоговому законодательству | Тесты идемпотентности очереди `fiscal`, эмулятор ОФД, E2E повтора |
| R6 | Регрессии UX в ежедневных сценариях (запись ≤ 30 с, приём, оплата) | Отток | E2E ключевых путей, визуальная регрессия ru/kk, юзабилити-тест (NFR-063) |

### 1.2. Принципы

1. **Реальная БД вместо моков** для всего, что касается данных: RLS, `EXCLUDE`, триггеры, нумерация, сторно проверяются только на PostgreSQL 18 (Testcontainers). Мок Prisma запрещён в интеграционных тестах.
2. **Тесты работают под ролью `tisi_app`** (не владельцем) — иначе RLS не проверяется (backend §17.1).
3. **Изоляция — генерируемые тесты, а не ручные** (multi-tenancy §9): новый endpoint без фабрики валит сборку.
4. **Каждый тест — своя организация** (`withOrg`) → параллельный запуск без взаимного влияния, без глобальной очистки БД.
5. **Детерминизм**: фиксированный `Clock`, сиды генераторов, никаких реальных сетевых вызовов (MSW / `undici` MockAgent / эмуляторы провайдеров). Флаки-тест — дефект S3 с SLA исправления 5 рабочих дней; помещается в карантин (`test.fixme` + тикет), но **не** для тестов изоляции и неизменяемости — их карантин запрещён.
6. **Сдвиг влево**: всё, что можно поймать на PR, ловится на PR (≤ 15 мин); nightly — тяжёлое (полный E2E, k6, фаззинг, DAST).
7. **Требование → тест**: каждый критерий приёмки Given/When/Then из PRD имеет автотест; ID требования — в названии теста (`it('[CAL-014] …')`), отчёт трассировки строится из этих меток.

---

## 2. Пирамида тестов и целевые соотношения

```mermaid
flowchart TB
  E2E["E2E Playwright<br/>≈ 3 % тестов · ~150 сценариев<br/>smoke на PR, полный — nightly"]
  API["API / контракт / tenancy<br/>≈ 17 % · Supertest, oasdiff, генерация из OpenAPI"]
  INT["Интеграционные<br/>≈ 25 % · Testcontainers PG18 + Valkey, MSW"]
  UNIT["Unit + компонентные<br/>≈ 55 % · Vitest, fast-check, Testing Library"]
  E2E --- API --- INT --- UNIT
  style E2E fill:#f6d5d5
  style API fill:#f9e7c7
  style INT fill:#e0ecd5
  style UNIT fill:#d5e4f6
```

| Уровень | Доля (по числу тестов) | Ориентир на конец MVP | Время прогона в CI | Где |
|---|---|---|---|---|
| Unit (BE domain, FE domain/utils) | ≈ 40 % | ~3 000 | < 60 с | Каждый PR |
| Компонентные FE (happy-dom, browser mode) | ≈ 15 % | ~1 100 | < 3 мин | Каждый PR |
| Интеграционные BE (репозитории, сервисы, воркеры) | ≈ 25 % | ~1 800 | < 6 мин (4 шарда) | Каждый PR |
| API/tenancy/contract | ≈ 17 % | ~1 200 (кросс-арендные генерируются: ~маршрутов × 2) | < 5 мин | Каждый PR |
| E2E | ≈ 3 % | ~150 сценариев × 3 браузера | smoke < 8 мин; полный < 45 мин | Smoke — PR, полный — nightly и перед релизом |
| Нефункциональные (k6, ZAP, chaos, a11y-аудит, DR) | — | — | часы | Nightly / еженедельно / перед релизом |

Соотношения — ориентир, а не KPI: метрика качества — пороги покрытия (§11), отсутствие утечек дефектов S1/S2 в прод и время обратной связи PR ≤ 15 мин (p90).

---

## 3. Unit-тесты

**Инструменты:** Vitest 3 (BE и FE — единый раннер; Jest не используется), `fast-check` для property-based, фиксированный `Clock`.

| Область | Что обязательно покрыть | Техника |
|---|---|---|
| Деньги (`contracts/money`, `finance/domain`, `treatment-plans/domain`) | half-up, сумма округлённых строк, распределение скидки и частичной оплаты, депозит, возврат ≤ оплаты, сторно = −исходного | Property-based: для любых строк и скидок `sum(allocate(total, w)) == total`, каждая часть ≥ 0; **одни и те же векторы** запускаются на FE (big.js) и BE (decimal.js) — тест паритета |
| Машины состояний (запись, медзапись, план лечения, счёт, смена, заявка онлайн-записи) | Все разрешённые и все запрещённые переходы | Табличный тест: матрица `from × to` генерируется из описания машины, ожидаемое — из PRD |
| Проекция зубной формулы | Применение событий в любом порядке с одинаковыми `occurred_at` даёт одно состояние; `voided` откатывает эффект | fast-check: случайные последовательности событий → `project(events) == project(replay(events))` |
| Слоты и расписание | Свободные окна с учётом смен, отсутствий, закрытий филиала, буферов; часовые пояса филиала | Таблицы + свойства («слот не пересекается с занятым») |
| Напоминания | `scheduled_at` по правилам (за 24 ч, за 2 ч, тихие часы) в зоне филиала | Табличные тесты с `Asia/Almaty`, `Asia/Oral` и датами до/после 01.03.2024 |
| Валидаторы | ИИН (контрольная сумма), E.164, `Money`, `IsoDateTime` | Позитивные/негативные векторы |
| FE utils и guards | `toErrorAction`, `localized()`, форматтеры (NFR-073), guards маршрутов | Unit |

```ts
// packages/contracts/src/money/allocate.spec.ts
import fc from 'fast-check';
it('[FIN-031] распределение скидки сохраняет сумму и не даёт отрицательных строк', () => {
  fc.assert(fc.property(
    fc.integer({ min: 0, max: 10_000_000 }).map((k) => new Decimal(k).div(100)),          // total, тиыны
    fc.array(fc.integer({ min: 1, max: 5_000_000 }).map((k) => new Decimal(k).div(100)), { minLength: 1, maxLength: 40 }),
    (total, weights) => {
      const parts = allocate(total, weights);
      expect(parts.reduce((a, p) => a.plus(p), new Decimal(0)).eq(total)).toBe(true);
      parts.forEach((p) => expect(p.gte(0)).toBe(true));
    }), { seed: 20261207, numRuns: 2_000 });
});
```

---

## 4. Интеграционные тесты (реальный PostgreSQL)

**Инструменты:** Vitest + Testcontainers (`postgres:18` с расширениями `pg_trgm`, `unaccent`, `btree_gist`, `pgtap`; `valkey/valkey:8`; MinIO для файлов), харнесс backend §17.1. Миграции применяются один раз на воркер Vitest; тесты — под `tisi_app`/`tisi_worker`; каждый тест создаёт свою организацию.

### 4.1. Что покрывается

| Группа | Примеры проверок | ID |
|---|---|---|
| Репозитории | CRUD через `TenantTx`, optimistic locking (`VERSION_CONFLICT`), keyset-пагинация, маппинг ошибок PG (CS-10.3) | INT-REPO-* |
| Ограничения БД | `EXCLUDE` по врачу/креслу/пациенту; partial unique «одна открытая кассовая смена»; составные FK на чужую организацию → `23503` | INT-DB-* |
| Конкурентность | 50 параллельных записей на слот → ровно одна `201` (backend §17.3); 20 параллельных распределений одной оплаты → сумма не превышает; два открытия смены; гонка refresh-токена | INT-CONC-* |
| Нумерация | 100 параллельных выдач номера счёта → без дублей и пропусков в пределах организации (D-006) | INT-NUM-* |
| Outbox и воркеры | Событие пишется в той же транзакции (откат транзакции → нет события); relay публикует ровно один раз при перезапуске; обработчик идемпотентен при повторной доставке (`processed_events`) | INT-OUTBOX-* |
| Интеграции | Адаптеры WhatsApp/SMS/Telegram/Webkassa/Kaspi против MSW-моков: успех, 4xx, 5xx, таймаут, `rate_limited` (не расходует `attempts`), каскад WhatsApp → SMS, `skipped_no_consent` (SEC-136) | INT-ADP-* |
| Файлы | presign → PUT в MinIO → `complete` → ClamAV (тестовый EICAR) → `rejected`/`ready` | INT-FILE-* |
| Аудит | Действия из каталога аудита пишут запись в той же транзакции; хэш-цепочка непрерывна | INT-AUD-* |

### 4.2. RLS и кросс-арендные тесты (SEC-041 — блокирует релиз)

Набор описан в [multi-tenancy §9](../05-architecture/multi-tenancy.md) и [backend §17.2](../05-architecture/backend-architecture.md); здесь — состав и правила:

| Слой | Проверка | Инструмент | Gate |
|---|---|---|---|
| Каталог схемы | Каждая таблица с `organization_id`: `relrowsecurity AND relforcerowsecurity`, политика `tenant_isolation`, `UNIQUE (organization_id, id)`, составные FK; таблица вне allowlist без RLS → провал | pgTAP (`test/db/*.test.sql`) | PR |
| Поведение RLS | Под `tisi_app` без `app.organization_id` → 0 строк; с контекстом A не видно B; `INSERT` с чужим org → `42501`; `UPDATE` строки B из контекста A → 0 строк | pgTAP | PR |
| API | Для **каждой** операции OpenAPI: токен org B (роль `owner`) + id объектов org A → `404`/`422`, списки без чужих id, маркеры ФИО org A не встречаются в теле ответа | Генерация из OpenAPI | PR, обязательный |
| Scope внутри организации | `own`/`branch`: врач не видит чужих пациентов при `hide_other_doctors_patients`; администратор филиала 1 не видит кассу филиала 2 | Матрица ролей × маршрутов | PR |
| Очереди/WS/кэш/S3 | Задача без конверта падает; подписка на комнату чужого филиала отклонена; presign чужого `file_id` → 404; ключи Redis содержат `org_id` | Интеграционные | PR |
| Клиент | После выхода/смены организации нет данных прежней в IndexedDB, Query-кэше, `localStorage` (FE-G2) | Playwright | PR (smoke) |
| Фаззинг | Schemathesis по OpenAPI с двумя токенами; fast-check случайных id | Nightly на staging | Nightly: новые находки → S1 |
| Прод-канарейки | Организации `canary-a`/`canary-b` каждые 5 мин пытаются читать друг друга | k6-скрипт в `prod` | Алерт P1 |

```sql
-- test/db/rls_catalog.test.sql (фрагмент; pgTAP)
BEGIN;
SELECT plan( (SELECT count(*)::int * 2 FROM information_schema.columns c
              JOIN pg_class t ON t.relname = c.table_name
              WHERE c.column_name = 'organization_id' AND c.table_schema = 'public' AND t.relkind IN ('r','p')) );
SELECT ok(t.relrowsecurity AND t.relforcerowsecurity, format('%s: RLS enabled+forced', t.relname))
     , ok(EXISTS (SELECT 1 FROM pg_policies p WHERE p.tablename = t.relname AND p.policyname = 'tenant_isolation'),
          format('%s: tenant_isolation policy', t.relname))
FROM pg_class t JOIN information_schema.columns c ON c.table_name = t.relname
WHERE c.column_name = 'organization_id' AND c.table_schema = 'public' AND t.relkind IN ('r','p');
SELECT * FROM finish();
ROLLBACK;
```

Правило изменения набора: исключения (`test/tenancy/exempt.ts`) и правка генератора — только с одобрением `@tisi/security` (CODEOWNERS); количество исключений публикуется в отчёте CI, рост — повод для ревью архитектора.

---

## 5. Контрактные тесты

| Проверка | Как | Gate |
|---|---|---|
| Обратная совместимость API v1 (NFR-082) | `openapi:emit` из собранного бэкенда → `oasdiff breaking base.json head.json --fail-on ERR`, где `base` — OpenAPI из `main` (на PR) и из последнего релизного тега (на релизе) | PR, релиз |
| Совпадение FE-типов с бэкендом | `api:check`: сгенерированный `schema.d.ts` из OpenAPI той же ревизии совпадает с коммитом (frontend §3) | PR |
| Ответы соответствуют схеме | `ZodSerializerInterceptor` в режиме strict в тестах (backend §9): лишнее поле или неверный тип → провал теста; в E2E — `responseValidation` middleware клиента | PR, E2E |
| Снимок контракта | `openapi.json` релиза хранится как артефакт (`contracts/snapshots/v1.<minor>.json`) — база для oasdiff и для документации интеграторов (этап C) | Релиз |
| Контракты событий | JSON Schema событий outbox (`contracts/events`) — тест: новая версия совместима по добавлению полей; потребители парсят прошлые версии (фикстуры прошлых payload) | PR |
| Контракты провайдеров | Записанные ответы песочниц (WhatsApp Cloud, Mobizon, Telegram Bot API, Webkassa, Kaspi) хранятся как фикстуры; еженедельный job `providers-contract` вызывает песочницы и сравнивает форму ответа с фикстурами | Еженедельно; расхождение → задача S2 |
| Вебхуки исходящие (этап C) | Подпись `Tisi-Signature`, формат события — по api-specification §1.13 | PR |

```yaml
# фрагмент .github/workflows/ci.yml
  contract:
    needs: build
    steps:
      - run: pnpm --filter @tisi/api openapi:emit                     # → apps/api/openapi.json
      - run: git show origin/main:contracts/snapshots/current.json > /tmp/base.json || echo '{}' > /tmp/base.json
      - uses: oasdiff/oasdiff-action/breaking@<sha>                   # действия закреплены по SHA (SEC-112)
        with: { base: /tmp/base.json, revision: apps/api/openapi.json, fail-on: ERR }
      - run: pnpm --filter @tisi/web api:check
```

---

## 6. E2E-тесты (Playwright)

**Среда:** `preview`-стенд (dev) с детерминированным сидом `pnpm seed:e2e` (две организации, 3 филиала, 12 сотрудников всех ролей, 500 пациентов, расписание на 2 недели) и эмуляторами провайдеров: `kaspi-mock`, `webkassa-mock` (ОФД), `sms-sink`, Meta test number / `whatsapp-mock`, тестовый бот Telegram (system-architecture §11.1). Время на стенде управляется через `X-Test-Clock` (только `APP_ENV=preview`, заголовок игнорируется в staging/prod — проверяется тестом).
**Браузеры:** Chromium (все сценарии), WebKit и Firefox (smoke + сценарии с датами и печатью), мобильные профили Pixel 7 и iPhone 14 (сценарии роли владельца и онлайн-записи) — по матрице NFR-065.
**Паттерны:** Page Object на модуль (`e2e/pages/*`), локаторы по ролям и `data-testid` (не по тексту — тексты на трёх языках), API-хелперы для подготовки данных (не через UI), `@axe-core/playwright` в каждом сценарии ключевых экранов (§10), trace + видео при падении.

### 6.1. Каталог ключевых сценариев (journeys)

| ID | Сценарий | Роли | Проверяемые требования | Набор |
|---|---|---|---|---|
| E2E-01 | Регистрация клиники → онбординг (филиал, кресла, врач, прайс из шаблона) → первая запись ≤ 15 мин | owner | TEN, BR, SVC, CAL | full |
| E2E-02 | Вход с MFA, смена организации, выход: нет данных прежней организации в кэше/IndexedDB (FE-G2) | doctor (2 клиники) | AUTH, SEC-041 | **smoke** |
| E2E-03 | **Запись без двойного бронирования**: два браузера (два администратора) одновременно бронируют один слот врача → один успех, второй видит `APPOINTMENT_CONFLICT` с подсказкой, календарь второго обновился по WS ≤ 2 с (NFR-006) | admin ×2 | CAL, DR-4 | **smoke** |
| E2E-04 | Создание записи нового пациента по телефону ≤ 30 с (поиск-дубль, быстрая карточка) | admin | PAT, CAL, NFR-063 | **smoke** |
| E2E-05 | Перенос перетаскиванием и изменение длительности; откат при конфликте; конфликт версий (`VERSION_CONFLICT` → диалог) | admin | CAL, NFR-004 | full |
| E2E-06 | **Сквозной клинический и финансовый путь**: зубная формула (кариес 3.6, поверхности) → план лечения с двумя вариантами → пациент принимает вариант → этап плана → запись → приход → медзапись по шаблону → подпись → счёт из выполненных услуг → частичная оплата наличными → долг в балансе → доплата картой → баланс 0 | doctor, admin | DENT, TP, CAL, MED, FIN | **smoke** (укороченный), full |
| E2E-07 | Исправление подписанной медзаписи (amendment): старая версия доступна, причина обязательна, аудит | doctor | MED, D-007 | full |
| E2E-08 | **Оплата Kaspi** (ручной режим этапа A): выбор способа Kaspi → подтверждение → чек; этап B — Kaspi QR через `kaspi-mock`: QR → вебхук оплаты → счёт оплачен → WS-обновление у администратора; просроченный QR → статус `expired`, повтор | admin | FIN, INT, integrations §Kaspi | full |
| E2E-09 | **Повтор фискального чека**: ОФД-эмулятор отвечает 500/таймаут → оплата проведена, чек в статусе «ожидает отправки» (NFR-035) → эмулятор восстановлен → чек отправлен ровно один раз (`findByExternalId`), в пределах 15 мин по `X-Test-Clock` | admin | FIN, SEC фискализации, NFR-035/036 | full |
| E2E-10 | Фискальный чек требует ИИН пациента (D-015): без ИИН → `IIN_REQUIRED_FOR_FISCAL`, ввод ИИН с проверкой контрольной суммы → успех | admin | FIN, PAT | full |
| E2E-11 | Возврат: сторно оплаты с причиной, возврат ≤ оплаченного, фискальный чек возврата; исходный документ неизменен | admin, accountant | FIN, D-007 | full |
| E2E-12 | Кассовая смена: открыть → операции → внесение/изъятие → закрыть с Z-отчётом; второе открытие отклонено | admin | FIN | full |
| E2E-13 | Онлайн-запись (мобильный профиль): выбор филиала/врача/слота → OTP через `sms-sink` → заявка → hold слота → подтверждение администратором → напоминание поставлено | пациент, admin | BOOK, NOTIF, NFR-010 | **smoke** |
| E2E-14 | Напоминание: каскад WhatsApp → SMS при `invalid_recipient`; без согласия на WhatsApp → `skipped_no_consent` и SMS (SEC-136) | system | NOTIF | full |
| E2E-15 | Офлайн-черновик медзаписи переживает потерю сети и перезагрузку, синхронизируется (frontend §19) | doctor | MED, DR-7 | full |
| E2E-16 | Импорт пациентов из Excel (1 000 строк, 20 ошибок) → отчёт ошибок → откат импорта | owner | PAT, импорт | full |
| E2E-17 | Права: ассистент не может подписать медзапись; бухгалтер не видит медданные; администратор не видит кассу чужого филиала | assistant, accountant, admin | RBAC, D-008 | **smoke** |
| E2E-18 | Тариф: функция вне тарифа (`inventory` на Start) — пункт меню с предложением апгрейда, API → `FEATURE_NOT_IN_PLAN`; триал 14 дней включает функцию | owner | SUB, D-011 | full |
| E2E-19 | Документы: согласие и план лечения в PDF на языке пациента (kk) — казахские символы в PDF (NFR-071) | doctor | DOC, I18N | full |
| E2E-20 | Объединение дублей пациентов: записи, счета, события формулы перенесены, аудит | admin | PAT | full |
| E2E-21 | Подписка приостановлена: только чтение и экспорт, баннер (`SUBSCRIPTION_INACTIVE`) | owner | SUB, TEN | full |
| E2E-22 | Экспорт данных организации и одного пациента (SEC-130), ссылка скачивания истекает | owner | SEC-130, NFR-080 | full |
| E2E-23 | Сессия поддержки с согласия владельца: баннер, запрет экспорта/подписи, истечение доступа (SEC-117/118) | support, owner | SEC | full |
| E2E-24 | Дашборд владельца на телефоне (360 px): выручка, загрузка кресел, долги (NFR-064) | owner | DASH | full |

Smoke-набор (≈ 12 сценариев, < 8 мин) — каждый PR, затрагивающий `apps/*` или `packages/*`; полный — nightly на `preview` и обязательный перед продвижением на `staging` (deployment-strategy §3). Покрытие E2E измеряется не процентом строк, а **покрытием journeys**: 100 % сценариев с пометкой Must этапа A автоматизированы до A2.

```ts
// e2e/calendar/double-booking.spec.ts
test('[CAL-021] два администратора бронируют один слот — проходит ровно одна запись', async ({ browser }) => {
  const [a, b] = await Promise.all([newAdminPage(browser, 'admin1@clinic-a.test'), newAdminPage(browser, 'admin2@clinic-a.test')]);
  const slot = { doctor: seed.doctors.ivanov, start: '2026-12-08T10:00', minutes: 45 };
  await Promise.all([a.calendar.openNewAppointment(slot), b.calendar.openNewAppointment(slot)]);
  await Promise.all([a.appointmentForm.fill(seed.patients.p1), b.appointmentForm.fill(seed.patients.p2)]);
  const [ra, rb] = await Promise.all([a.appointmentForm.submit(), b.appointmentForm.submit()]);
  expect([ra.ok, rb.ok].filter(Boolean)).toHaveLength(1);
  const loser = ra.ok ? b : a;
  await expect(loser.page.getByTestId('conflict-dialog')).toBeVisible();
  await expect(loser.calendar.eventAt(slot)).toBeVisible({ timeout: 2_000 });   // WS обновил календарь проигравшего (NFR-006)
});
```

---

## 7. Тесты производительности (k6)

**Инструменты:** k6 (скрипты в `perf/`), генератор эталонных данных `pnpm seed:perf --profile=mvp|stageC` (NFR §1: 300/3 000 организаций, 30 000/100 000 пациентов на организацию p95), Prometheus/Grafana на staging для серверных метрик, Playwright trace и Lighthouse CI для клиентских.

### 7.1. Профили нагрузки

| Профиль | Описание | Длительность | Когда |
|---|---|---|---|
| `baseline` | Эталонная смесь MVP: 300 RPS пик (NFR §1), 1 500 одновременных сессий, смесь: календарь 35 %, поиск пациента 15 %, карточка 15 %, создание/перенос записи 10 %, оплаты 5 %, медзаписи 10 %, прочее 10 % | 30 мин | Nightly на staging |
| `peak-morning` | Рост от 0 до 2× baseline за 10 мин (08:00–10:00 — запись + напоминания) | 40 мин | Перед релизом с изменениями в CAL/NOTIF |
| `stress` | Рост до отказа, фиксируем точку деградации и характер отказа (ошибки 503, а не таймауты и не потеря данных) | до отказа | Ежемесячно |
| `soak` | baseline × 0,7 на 8 ч: утечки памяти, рост пулов, лаг outbox | 8 ч | Еженедельно (выходные) |
| `noisy-neighbor` | Организация A — 10× лимит запросов и массовая рассылка; измеряем p95 организации B (NFR-023: рост ≤ 20 %) | 30 мин | Ежемесячно и при изменениях лимитов |
| `scale-out` | 1 → 3 реплики `api`: пропускная способность ≥ 2,5× (NFR-020) | 45 мин | Ежеквартально |
| `stageC` | Эталон этапа C (3 000 RPS) на отдельном стенде с данными этапа C (NFR-021) | 1 ч | Перед переходом на этап C |

### 7.2. Пороговые значения (thresholds = NFR)

| Сценарий | Порог k6 | Источник |
|---|---|---|
| GET карточек/списков ≤ 50 строк | `p(95)<300`, `p(99)<800` мс | NFR-001 |
| Запись (создание записи, оплата, подпись) | `p(95)<500` мс | NFR-002 |
| `GET /appointments/calendar` неделя, 15 врачей, 600 записей | `p(95)<400` мс | NFR-003 |
| Перенос записи (подтверждение сервера) | `p(95)<500` мс | NFR-004 |
| Поиск пациента `q` (30 000) | `p(95)<300` мс | NFR-005 |
| Real-time доставка (COMMIT → WS) | `p(95)<2000` мс (MVP), SLO ≤ 1 с | NFR-006, system-architecture §13.1 |
| PDF плана (2 стр.) | `p(95)<5000` мс до ссылки | NFR-011 |
| Отчёт за месяц по филиалу | `p(95)<2000` мс | NFR-012 |
| Напоминания | 99 % в пределах ±2 мин от `scheduled_at` | NFR-013 |
| Ошибки | `http_req_failed < 0.5%` (5xx), 0 ответов 5xx на операции с деньгами | NFR-030, NFR-036 |
| Экспорт 100 000 пациентов | ≤ 1 ч | NFR-080 |
| Импорт 10 000 пациентов | ≤ 2 мин | NFR-081 |

```js
// perf/scenarios/calendar.js
import http from 'k6/http';
import { check } from 'k6';
export const options = {
  scenarios: {
    calendar_week: { executor: 'ramping-arrival-rate', startRate: 20, timeUnit: '1s', preAllocatedVUs: 400,
      stages: [{ target: 105, duration: '5m' }, { target: 105, duration: '20m' }, { target: 0, duration: '2m' }] },
  },
  thresholds: {
    'http_req_duration{name:calendar_week}': ['p(95)<400'],          // NFR-003
    'http_req_failed{name:calendar_week}': ['rate<0.005'],
  },
};
export default function () {
  const t = pickTenant();                                              // равномерно по 300 организациям эталона
  const res = http.get(`${__ENV.API}/api/v1/appointments/calendar?branch_id=${t.branch}&from=${t.weekStart}&to=${t.weekEnd}`,
    { headers: { Authorization: `Bearer ${t.token}`, 'X-Branch-Id': t.branch }, tags: { name: 'calendar_week' } });
  check(res, { '200': (r) => r.status === 200 });
}
```

### 7.3. Клиентская производительность

- `size-limit` (NFR-009/010) — на каждый PR, превышение блокирует слияние.
- Lighthouse CI на `preview` для `/login`, `/`, `/calendar`, публичной онлайн-записи (NFR-007, NFR-008, NFR-010): Performance mobile ≥ 80 (кабинет) / ≥ 90 (booking), LCP по бюджету frontend §17.
- Vitest browser mode: календарь 10 ресурсов × 150 записей — первый рендер ≤ 500 мс; список 10 000 пациентов — прокрутка ≥ 50 fps.
- RUM в проде (web-vitals → OTel): p75 LCP ≤ 2,5 с, INP ≤ 200 мс — регрессия > 10 % неделя к неделе — задача S3.

**Правило регрессии:** nightly сравнивает p95 с медианой последних 7 прогонов; рост > 10 % по любому сценарию → задача S3, > 25 % или нарушение порога NFR → S2 и блок релиза.

---

## 8. Тесты безопасности

| Вид | Инструмент | Частота | Порог блокировки | SEC |
|---|---|---|---|---|
| SCA (зависимости) | `pnpm audit` + OSV-Scanner, Renovate | Каждый PR, ежедневно по `main` | High/Critical в prod-зависимостях без исключения в реестре рисков | SEC-104, NFR-042 |
| SAST | Semgrep (`p/typescript`, `p/nodejs`, `p/owasp-top-ten` + `.semgrep/` собственные: `v-html`, `$queryRawUnsafe`, контроллер без `@RequirePermission`, импорт базового Prisma, логирование `req/body`, `Math.random` для токенов, tenancy-правила) | Каждый PR | Новая находка High | SEC-105, multi-tenancy §9.6 |
| Секреты | gitleaks (pre-commit + CI, полная история еженедельно) | Каждый PR | Любая находка → блок + ротация | SEC-077 |
| Контейнеры и IaC | Trivy (образы, Terraform, Compose, k8s-манифесты), hadolint | Каждый PR с `infra/`/Dockerfile, ежедневно по образам релиза | Critical/High | SEC-107 |
| SBOM | Syft → CycloneDX, хранится 5 лет вместе с релизом | Каждый релиз | — (отсутствие SBOM блокирует релиз) | SEC-107 |
| DAST baseline | OWASP ZAP baseline против staging | Еженедельно | High | SEC-106 |
| DAST полный аутентифицированный | ZAP full scan с контекстом (роль `owner` тестовой организации, OpenAPI-импорт, исключение деструктивных маршрутов `/archive`, `/reverse`) | Перед каждым релизом с изменениями в auth/files/public; иначе ежемесячно | High → блок релиза | SEC-106 |
| Изоляция арендаторов | §4.2 (pgTAP, генерируемый API-набор, фаззинг Schemathesis, канарейки) | PR / nightly / постоянно | Любой провал | SEC-041 |
| Заголовки и CSP | Автотест в E2E: HSTS, CSP, `X-Content-Type-Options`, `Referrer-Policy`, cookie `__Host-` флаги | Каждый PR (smoke) | Любой провал | SEC §4 |
| Аутентификация | Интеграционные: блокировка после 10 неудач (`423`), повтор refresh-токена → отзыв сессии, лимиты OTP, CSRF-условия refresh | Каждый PR | Любой провал | SEC-001+ |
| Файлы | EICAR → `rejected`; подмена MIME; превышение размера; EXIF удалён | Каждый PR (интеграционные) | Любой провал | SEC-068 – SEC-071 |
| Пентест | Внешний подрядчик: веб, API, мультиарендность, онлайн-запись, WebSocket | До публичного запуска, ежегодно, перед испытаниями МЦС | Все High закрыты до запуска | SEC-109, NFR-043 |
| Учения | break-glass (ежеквартально), tabletop инцидентов (2 раза в год) | По календарю | — | SEC-119, SEC-127 |

```yaml
# .zap/full-scan.yaml (фрагмент; запуск zaproxy/action-full-scan, контекст аутентификации)
env:
  contexts:
    - name: tisi-staging
      urls: ["https://staging-api.tisi.kz/api/v1"]
      excludePaths: [".*/reverse$", ".*/archive$", ".*/auth/logout-all$", ".*/organizations/.*/delete$"]
      authentication:
        method: script                                   # получение access token через /auth/login тестового owner + MFA TOTP из секрета
        parameters: { script: auth/tisi-login.js }
      sessionManagement: { method: headers, parameters: { Authorization: "Bearer {%json:access_token%}" } }
jobs:
  - type: openapi
    parameters: { apiUrl: "https://staging-api.tisi.kz/api/v1/openapi.json" }
  - type: activeScan
    parameters: { policy: "API-Minimal-plus-Injection", maxScanDurationInMins: 120 }
  - type: report
    parameters: { template: sarif-json, reportFile: zap.sarif }
```

Находки DAST/пентеста получают серьёзность по SEC-108 (Critical 72 ч, High 7 дней, Medium 30 дней, Low 90 дней) и отслеживаются в реестре уязвимостей.

---

## 9. Тесты миграций

Миграции — главный источник риска простоя и порчи данных (backup-recovery §7.4). Правила написания — [coding-standards §7](coding-standards.md).

| # | Проверка | Как | Когда | Gate |
|---|---|---|---|---|
| M1 | Линт миграции | squawk + собственный `lint-migrations` (заголовок `phase`, `lock_timeout`, `CONCURRENTLY`, запрет `DROP/RENAME` в `phase: expand`) | PR с миграцией | Блок |
| M2 | Применение на чистую БД и совпадение со схемой Prisma | `prisma migrate deploy` → `prisma migrate diff --from-migrations --to-schema-datamodel` = пусто | PR | Блок |
| M3 | Каталог RLS и журналов | pgTAP (§4.2) после применения | PR | Блок |
| M4 | Обратная совместимость с предыдущей версией кода | Применить миграции **head** → запустить интеграционный и smoke API-набор **предыдущего релизного тега** против новой схемы (job `n-1-compat`) | PR с миграцией | Блок |
| M5 | Блокировки и длительность на объёме | Применение на «снимке staging с объёмом» (синтетика профиля `mvp`, 50 млн строк `audit_logs`, 5 млн `appointments`) с нагрузкой k6 `baseline × 0,5` параллельно; метрики: max время ожидания блокировок, длительность миграции, p95 API во время миграции | PR с `lock-risk ≥ medium` и все релизы | Блок, если p95 API вырос > 2× или миграция > 60 с |
| M6 | Бэкфилл | Задача бэкфилла на объёме: скорость, идемпотентность при прерывании (kill в середине → повтор → тот же результат), отсутствие длинных транзакций | PR с бэкфиллом | Блок |
| M7 | Откат | Для `phase: expand` — откат образа приложения на предыдущий после применения миграции (smoke зелёный); для `contract` — проверка, что код N−1 уже не использует удаляемое (поиск по OpenAPI/коду + M4 на N−1) | Релиз | Блок |
| M8 | Восстановление | Ежемесячное учение PITR (SEC-133) включает проверку схемы и миграционного журнала восстановленной БД | Ежемесячно | Провал → P2 |

```yaml
# фрагмент .github/workflows/ci.yml — совместимость схемы head с кодом предыдущего релиза (M4)
  n-1-compat:
    if: contains(needs.changes.outputs.paths, 'apps/api/prisma/migrations')
    steps:
      - uses: actions/checkout@<sha>
        with: { fetch-depth: 0 }
      - run: echo "PREV=$(git describe --tags --abbrev=0 --match 'v*' origin/main)" >> "$GITHUB_ENV"
      - run: pnpm install --frozen-lockfile && pnpm --filter @tisi/api db:migrate:test        # схема head
      - run: git worktree add ../prev "$PREV" && cd ../prev && pnpm install --frozen-lockfile
      - run: cd ../prev && DATABASE_URL="$HEAD_DB_URL" SKIP_MIGRATIONS=1 pnpm --filter @tisi/api test:api-smoke
```

---

## 10. Доступность, визуальная регрессия, локализация

| Проверка | Инструмент | Критерий | Когда | NFR |
|---|---|---|---|---|
| Автоматический a11y | `@axe-core/playwright` на ежедневных экранах: календарь, список пациентов, карточка, зубная формула, медзапись, оплата, онлайн-запись | 0 нарушений `serious`/`critical` | Каждый E2E-прогон | NFR-060 |
| Компонентный a11y | `vitest-axe` для компонентов `@tisi/ui` | 0 нарушений | PR | NFR-060 |
| Клавиатура | E2E: запись создаётся и оплата принимается без мыши (Tab/Enter/стрелки) | Сценарий проходит | Nightly | NFR-060 |
| Ручной аудит | Чек-лист WCAG 2.2 AA + экранный диктор NVDA/VoiceOver на 5 ключевых экранах | Нет блокирующих замечаний | Перед A2 и ежегодно | NFR-060 |
| Различимость без цвета | Снимки зубной формулы с симуляцией дейтеранопии/протанопии (Playwright `emulateMedia` + фильтр) | Состояния различимы узорами/иконками (ручное одобрение снимков) | PR с изменениями `dental-chart` | NFR-062 |
| Цели касания | Скрипт: все интерактивные элементы ≥ 44×44 px в профиле планшета | 0 нарушений на экранах врача | Nightly | NFR-061 |
| Визуальная регрессия | Playwright-снимки Storybook `@tisi/ui` и ключевых экранов: ru/kk, светлая/тёмная, 3 ширины (360, 768, 1280) | Изменения снимков одобряются вручную в PR | PR | NFR-064 |
| Полнота переводов | `pnpm i18n:check`: ключи ru = kk, enum и `ERROR_CODES` имеют переводы | kk = 100 %, en ≥ 95 % | PR (отчёт), релиз (блок) | NFR-070 |
| Казахский в PDF | Генерация документов с текстом `ӘҒҚҢӨҰҮҺІ` → извлечение текста `pdftotext` совпадает | Совпадение | PR с шаблонами документов | NFR-071 |
| Новый язык | Пилотное добавление `uz` на staging без изменений кода | Успех | Перед этапом C | NFR-072 |
| Юзабилити | 5 администраторов, 15 мин обучения: запись, перенос, оплата | Успешность ≥ 80 % | Перед A2, затем на каждый крупный редизайн | NFR-063 |

---

## 11. CI-гейты и пороги покрытия

### 11.1. Гейты по стадиям

| Стадия | Проверки (все блокирующие, если не указано иное) | Целевое время |
|---|---|---|
| **PR** | lint, typecheck (`tsc`, `vue-tsc`), unit, компонентные, интеграционные (Testcontainers, 4 шарда), tenancy-suite + pgTAP (SEC-041), contract (oasdiff, `api:check`), миграции M1–M4 (при наличии), Semgrep, OSV/pnpm audit, gitleaks, Trivy (при `infra/` и Dockerfile), `size-limit`, `i18n:check` (отчёт), покрытие (§11.2), E2E smoke на эфемерном/общем `preview` | ≤ 15 мин p90 |
| **main (после merge)** | Всё из PR + сборка образов, SBOM, подпись cosign → деплой `dev` → E2E smoke | ≤ 25 мин |
| **Nightly** | Полный E2E (3 браузера + мобильные), k6 `baseline`, Lighthouse CI, Schemathesis-фаззинг, визуальная регрессия полная, M5 на объёме для миграций за день | ≤ 3 ч |
| **Weekly** | ZAP baseline, k6 `soak`, контракт-тест песочниц провайдеров, gitleaks по всей истории, Trivy по работающим образам | — |
| **Release candidate (staging)** | Полный E2E на staging, k6 `baseline`/`peak-morning`, ZAP full (если затронуты auth/files/public), M5–M7, ручной регресс по чек-листу (≤ 2 ч), kk = 100 %, 0 открытых S1/S2 | ≤ 1 рабочий день |

### 11.2. Пороги покрытия

Покрытие считается V8-провайдером Vitest, объединяется по пакетам в CI (`coverage/merged`). Порог применяется к **пакету** (не к репозиторию в целом) и отдельно к **изменённым строкам PR** (diff coverage через `vitest --coverage` + `diff-cover`).

| Область | Строки | Ветви | Diff coverage PR |
|---|---|---|---|
| `packages/contracts` | ≥ 95 % | ≥ 90 % | ≥ 95 % |
| `apps/api/src/modules/*/domain` | ≥ 95 % | ≥ 90 % | ≥ 95 % |
| `finance`, `payments`, `fiscal`, `treatment-plans`, `dental-chart`, `medical-records` (весь модуль BE) | ≥ 90 % | ≥ 85 % | ≥ 90 % |
| Остальные модули `apps/api` | ≥ 80 % | ≥ 70 % | ≥ 80 % |
| `apps/api/src/core` | ≥ 85 % | ≥ 75 % | ≥ 85 % |
| FE: `finance`, `treatment-plans`, `calendar/domain`, `utils/money.ts` | 100 % (frontend §19) | ≥ 95 % | 100 % |
| FE: остальные `apps/web/src/modules/*/domain`, `utils`, `composables` | ≥ 90 % | ≥ 80 % | ≥ 85 % |
| FE: компоненты и страницы | ≥ 70 % | — | ≥ 70 % |
| `apps/booking` | ≥ 80 % | ≥ 70 % | ≥ 80 % |
| `packages/ui` | ≥ 80 % | — | ≥ 80 % |

Дополнительно: **мутационное тестирование** (Stryker) для `contracts/money`, `finance/domain`, `dental-chart/domain` — еженедельно, mutation score ≥ 80 % (ниже → задача S3). Покрытие не заменяет требования «каждый критерий приёмки — тест» (§1.2 п. 7).

```ts
// apps/api/vitest.config.ts (фрагмент)
coverage: {
  provider: 'v8',
  reporter: ['text-summary', 'lcov', 'json-summary'],
  include: ['src/**/*.ts'],
  exclude: ['src/**/*.module.ts', 'src/main.*.ts', 'src/**/dto.ts', 'src/**/*.spec.ts'],
  thresholds: {
    lines: 80, branches: 70,
    'src/modules/*/domain/**': { lines: 95, branches: 90 },
    'src/modules/{finance,payments,fiscal,treatment-plans,dental-chart,medical-records}/**': { lines: 90, branches: 85 },
    'src/core/**': { lines: 85, branches: 75 },
  },
},
```

---

## 12. Дефекты: серьёзность, приоритет, критерии релиза

### 12.1. Шкала серьёзности

| Уровень | Определение | Примеры | Реакция | Срок исправления (prod) |
|---|---|---|---|---|
| **S1 — блокирующий** | Утечка данных между организациями или наружу; потеря/искажение медицинских или финансовых данных; невозможность записи/приёма/оплаты для всех или многих клиник; нарушение неизменяемости; уязвимость Critical | Пользователь org B видит пациента org A; двойное списание; подписанная медзапись изменилась без версии; фискальный чек выдан дважды | Инцидент P1 (devops §10), хотфикс | ≤ 24 ч (временная мера ≤ 4 ч) |
| **S2 — критичный** | Ключевой сценарий сломан без обходного пути для части клиник; уязвимость High; нарушение NFR производительности > 2× | Нельзя перенести запись перетаскиванием в Safari; напоминания задерживаются > 30 мин; казахский PDF без букв | P2, хотфикс или ближайший релиз | ≤ 3 рабочих дней |
| **S3 — значительный** | Функция работает с обходным путём; ошибка в второстепенном сценарии; регрессия производительности > 10 %; флаки-тест | Фильтр отчёта игнорирует филиал; неверная плюрализация kk | Плановый релиз | ≤ 2 спринтов |
| **S4 — незначительный** | Косметика, тексты, неудобство | Выравнивание, опечатка | Бэклог | По приоритету продукта |

Серьёзность ставит QA (или дежурный для прод-инцидента); понижение S1/S2 — только с согласия CTO. Любой дефект изоляции арендаторов и неизменяемости — **всегда S1**, независимо от числа затронутых.

### 12.2. Критерии выхода (релиз допускается в prod)

| # | Критерий |
|---|---|
| 1 | Все гейты стадии «Release candidate» (§11.1) зелёные |
| 2 | 0 открытых дефектов S1 и S2 в составе релиза; S3 — не более 5 и каждый с решением PO «принять» |
| 3 | 100 % E2E-сценариев Must пройдены на staging; ни одного теста в карантине из групп изоляции/неизменяемости/денег |
| 4 | Пороги NFR (§7.2) выполнены на staging, нет регрессии p95 > 25 % |
| 5 | Миграции прошли M4–M7; для `lock-risk = medium` согласовано окно (deployment-strategy §7) |
| 6 | Уязвимости Critical/High в составе релиза отсутствуют или имеют утверждённое исключение (SEC-108) |
| 7 | kk = 100 %, SBOM сформирован, образ подписан |
| 8 | Release notes (ru/kk для клиник) и runbook изменений готовы |
| 9 | Бюджет ошибок SLO не исчерпан > 50 % (иначе — только исправления, system-architecture §13.1) |

### 12.3. Критерии входа в тестирование на staging

Сборка развёрнута с зелёным `main`-пайплайном; миграции применились; smoke на staging зелёный; данные сида актуальны; известные ограничения описаны в release notes черновика.

---

## 13. Устойчивость и отказоустойчивость (chaos)

| ID | Сценарий | Ожидание | Проверка | Частота |
|---|---|---|---|---|
| CH-1 | `kill -9` `api` и `worker` под нагрузкой k6 с оплатами и записями | 0 потерянных операций, подтверждённых 2xx (NFR-036): сверка ответов k6 с БД и журналами; клиенты с `Idempotency-Key` повторяют без дублей | Скрипт `chaos/kill-processes.sh` + сверка | Ежемесячно на staging |
| CH-2 | Отказ primary PostgreSQL (Patroni switchover/failover) | Ошибки записи ≤ 60 с, 0 потерь (синхронная реплика), RTO ≤ 1 мин | `patronictl failover` под нагрузкой | Ежеквартально |
| CH-3 | Отказ Redis master | Переключение ≤ 30 с; задачи не теряются (outbox переотправляет) | `docker kill redis-1` | Ежеквартально |
| CH-4 | Провайдер (WhatsApp, SMS, ОФД, Kaspi) отвечает 500/таймаут 30 мин | Основные функции работают; сообщения/чеки в очереди и повторяются; статус «ожидает отправки» (NFR-035) | Эмуляторы с режимом сбоя (`/__chaos?mode=500`) | Ежемесячно + каждый релиз с изменением адаптеров |
| CH-5 | S3 недоступен | Баннер, загрузки недоступны, остальное работает | Блокировка egress к MinIO | Ежеквартально |
| CH-6 | Сетевая задержка 300 мс + потери 2 % между app и БД | p95 деградирует предсказуемо, нет каскадных таймаутов, пулы не исчерпаны | `tc netem` | Ежеквартально |
| CH-7 | Потеря ЦОД (учение DR-1) | RTO ≤ 4 ч, RPO ≤ 5 мин | Runbook DR-1 на staging (backup-recovery §8) | Ежеквартально |
| CH-8 | Сверка проекций | `projections-verify` находит искусственно внесённое расхождение и поднимает алерт S1 (NFR-037) | Инъекция в тестовой организации staging | Ежемесячно |

---

## 14. Регрессия неизменяемости медицинских и финансовых данных (D-007)

Отдельный обязательный набор `test/immutability/` (интеграционные на PostgreSQL + API-уровень). Запускается на каждом PR, карантин запрещён, изменение набора — с одобрением CTO.

| ID | Проверка | Уровень |
|---|---|---|
| IMM-01 | Под `tisi_app`/`tisi_worker` `UPDATE`/`DELETE`/`TRUNCATE` любой журнальной таблицы (`*_history`, `*_events`, `*_entries`, `audit_logs`, `medical_record_versions`, `patient_ledger_entries`, `dental_chart_events`) → ошибка (`42501` или `P0001`) — тест генерируется по каталогу таблиц | SQL |
| IMM-02 | Подписанная медзапись: `PATCH` → `409 STATE_CONFLICT`/`RECORD_LOCKED`; `amend` без причины → `422`; `amend` создаёт версию N+1, версия N доступна и неизменна (хэш совпадает) | API |
| IMM-03 | Хэш-цепочка версий медзаписи и аудита: искусственное изменение строки в обход (под `tisi_owner` в тесте) обнаруживается верификатором | SQL + job |
| IMM-04 | Проведённый счёт: изменение строк/сумм → `409`; удаление → ошибка триггера `forbid_delete_if_posted`; сторно создаёт документ с `reversal_of_id`, сумма = −исходной, баланс пациента корректен | API |
| IMM-05 | Оплата: возврат > оплаченного → `REFUND_EXCEEDS_PAYMENT`; повтор возврата с тем же `Idempotency-Key` → тот же ответ; сумма возвратов по оплате никогда не превышает оплату при 20 параллельных запросах | API + concurrency |
| IMM-06 | Баланс пациента = Σ `patient_ledger_entries` для 10 000 случайных последовательностей операций (оплата, частичная, депозит, зачёт депозита, возврат, сторно) | property-based на PG |
| IMM-07 | Зубная формула: `tooth_states` = проекция журнала после случайных 500 событий, включая `voided`; прямая запись в `tooth_states` под `tisi_app` запрещена | property-based на PG |
| IMM-08 | История статусов записи пишется триггером при каждом изменении `status/period/doctor_id/chair_id`; ручная вставка невозможна | SQL |
| IMM-09 | Кассовая смена после закрытия: операции в ней невозможны; Z-отчёт неизменен | API |
| IMM-10 | Удаление пациента с медзаписями через API невозможно (только архив); retention-движок удаляет только по истечении сроков D-015 и при отсутствии legal hold (SEC-128, SEC-129) | API + job |
| IMM-11 | Объединение дублей пациентов не меняет подписанные медзаписи и проведённые документы — меняется только связь через журнал объединения | API |
| IMM-12 | Восстановление PITR (учение) сохраняет хэш-цепочки — верификатор на восстановленной БД зелёный | Учение SEC-133 |

---

## 15. Тестовые данные, фикстуры и обезличивание

### 15.1. Правило № 1: продуктивных данных вне продакшна нет

Копировать данные `prod` в любые непродуктивные окружения, на ноутбуки, в CI-артефакты и баг-репорты **запрещено** (SEC-113, D-015). Исключение — восстановление для учений в изолированный контур в РК с уничтожением после проверки (backup-recovery §8). Для воспроизведения прод-дефекта используется: (1) описание шагов и идентификаторы; (2) сессия поддержки с согласия владельца (SEC-117); (3) синтетический сценарий, повторяющий форму данных.

### 15.2. Источники данных

| Источник | Назначение | Где |
|---|---|---|
| Фабрики `@tisi/test-utils/factories` (`organization()`, `branch()`, `doctor()`, `patient()`, `appointment()`, `invoice()`, …) | Интеграционные и API-тесты; каждый ресурс OpenAPI имеет фабрику (условие tenancy-suite) | local, CI |
| `pnpm seed:e2e` | Детерминированный набор для E2E (фиксированные id, логины `*@clinic-a.test`) | preview |
| `pnpm seed:synthetic --orgs N` | Правдоподобная синтетика: казахские/русские ФИО по частотным словарям, ИИН с корректной контрольной суммой и датой рождения в **зарезервированном** диапазоне (век-маркер + номера `9xxx`), телефоны из тестового диапазона `+7 700 000 xx xx` (allowlist `sms-sink`), история визитов, формулы, платежи | staging, демо |
| `pnpm seed:perf --profile mvp|stageC` | Объёмы NFR §1 для нагрузочных и миграционных тестов | staging-perf |
| Записанные ответы провайдеров | Контракт-тесты адаптеров (§5) | репозиторий `test/fixtures/providers/` (без ПДн) |

```ts
// packages/test-utils/src/synthetic/iin.ts — синтетический ИИН: корректная контрольная сумма, заведомо тестовые порядковые номера
export function syntheticIin(rng: Rng, birth: LocalDate, sex: 'm' | 'f'): string {
  const yy = birth.slice(2, 4), mm = birth.slice(5, 7), dd = birth.slice(8, 10);
  const century = Number(birth.slice(0, 4)) >= 2000 ? (sex === 'm' ? 5 : 6) : (sex === 'm' ? 3 : 4);
  for (;;) {
    const serial = `9${rng.int(0, 999).toString().padStart(3, '0')}`;    // 9xxx — резерв синтетики (проверяется валидатором в prod: запрет)
    const base = `${yy}${mm}${dd}${century}${serial}`;
    const check = iinChecksum(base);
    if (check !== 10) return base + check;
  }
}
```

В `prod` валидатор ИИН отклоняет синтетический диапазон (`9xxx` + флаг `APP_ENV=prod`) — тестовые пациенты не попадут в реальные клиники и не уйдут в ОФД.

### 15.3. Обезличивание для аналитики и отладки

- Если для анализа производительности нужна «форма» реальных данных (распределения размеров, кардинальности), используется **статистический профиль**, а не данные: job `stats-profile` в prod выгружает гистограммы (число записей на врача в день, длины текстов, число событий формулы на пациента) без значений; генератор синтетики калибруется по профилю.
- Логи и трейсы из prod, прикладываемые к задачам, проходят проверку `pii-scan` (регулярки ИИН, телефонов, e-mail; словарь ФИО) — CI задачи трекера не принимает вложения без отметки проверки (процесс, devops §10).
- Скриншоты в баг-репортах из prod — только с экранов поддержки в режиме маскирования ПДн (SEC-118: ИИН маскируется) или из staging.

### 15.4. Фикстуры: правила

1. Фикстура минимальна и создаётся в тесте (Arrange) через фабрику; общие «толстые» фикстуры запрещены, кроме сидов E2E.
2. Время в фикстурах — относительно `Clock` теста; «2026-12-07» хардкодом — только в тестах календарных граничных случаев.
3. Деньги в фикстурах — строки (`'15000.00'`).
4. Фабрика нового ресурса — в том же PR, что и ресурс (CS-5.22).

---

## 16. Тестовые окружения

| Окружение | Для чего тестирование | Данные | Внешние провайдеры | Управление временем |
|---|---|---|---|---|
| `local` | Unit, интеграционные (Testcontainers), ручная разработка | Сиды, фабрики | Эмуляторы (docker compose: `kaspi-mock`, `webkassa-mock`, `sms-sink`, mailpit) | `Clock` в тестах |
| CI (GitHub Actions runners в РК, devops §5) | Все PR-гейты | Фабрики, Testcontainers | MSW / MockAgent | `Clock` |
| `preview` (dev) + эфемерные стенды PR (этап B) | E2E smoke/full, ручная проверка фич, демо PO | `seed:e2e` | Эмуляторы, Meta test number, тестовый бот Telegram | `X-Test-Clock` |
| `staging` | RC-регресс, k6, ZAP, M5–M7, chaos, учения DR, UAT пилотных клиник | `seed:synthetic`, `seed:perf` | Песочницы провайдеров (Webkassa test, Kaspi sandbox при наличии), реальная отправка — только на allowlist номеров команды | Реальное время |
| `prod` | Синтетика (blackbox, канарейки изоляции), RUM | Реальные; синтетические организации `canary-*` | Реальные | — |

Отправка реальных сообщений пациентам из не-prod окружений запрещена на уровне `ProviderRegistry` (system-architecture §11.1); тест в CI проверяет, что при `APP_ENV !== 'prod'` провайдер без `sandbox: true` не инициализируется.

---

## 17. UAT с пилотными клиниками

### 17.1. Организация

| Параметр | Значение |
|---|---|
| Пилотные клиники | 5–8 клиник РК разного размера: 2 × 1–2 кресла, 3 × 3–5 кресел, 1–2 × 6–10 кресел, хотя бы одна — 2 филиала, хотя бы одна — с казахским языком персонала, Алматы + Астана + регион |
| Этапы | **UAT-0** (мес. 4): на staging, синтетические данные, сценарии по ролям; **UAT-1** (мес. 5, A1): прод-пилот, реальные данные, параллельно с текущей системой клиники; **UAT-2** (A2): полный переход клиники |
| Договор | Соглашение о пилоте + DPA (клиника — оператор ПДн, Tisi — обработчик, D-015); согласие на обратную связь и записи сессий без ПДн |
| Каналы | Выделенный чат поддержки, еженедельный созвон, форма обратной связи в продукте (`Сообщить о проблеме` с автоматическим `request_id`, без ПДн) |
| Роли со стороны клиники | Владелец/управляющий (финансы, отчёты), администратор (запись, касса), 1–2 врача (медкарта, формула, планы), ассистент |

### 17.2. Сценарии UAT (по ролям, на основе user-journeys)

| # | Роль | Сценарий | Критерий успеха |
|---|---|---|---|
| U1 | Администратор | Рабочий день: 30+ записей, переносы, неявки, лист ожидания, приём оплаты, закрытие смены | Без помощи поддержки; время записи ≤ 30 с (медиана) |
| U2 | Врач | Приём: формула, план с вариантами, медзапись по шаблону, подпись, назначение следующего визита — на планшете | Медзапись ≤ 5 мин; врач оценивает «удобнее/как раньше» ≥ 70 % |
| U3 | Владелец | Дашборд на телефоне, отчёт по выручке и долгам, сверка кассы с фактом | Расхождение с фактом кассы = 0 |
| U4 | Администратор | Напоминания WhatsApp/SMS: доля доставленных, подтверждения пациентов | Доставка ≥ 95 %, неявки не выросли |
| U5 | Бухгалтер | Фискальные чеки (Webkassa), возвраты, выгрузка | 0 расхождений с ОФД за неделю |
| U6 | Владелец | Импорт базы из Excel / прежней системы | ≥ 98 % записей без ручной правки |
| U7 | Все | Работа на казахском языке интерфейса | Нет непереведённых строк и обрезанных текстов |

### 17.3. Критерии приёмки пилота (выход из UAT-1)

- 0 открытых S1/S2 от пилотных клиник; S3 — с планом.
- ≥ 80 % пилотных клиник готовы продолжить на платной основе (опрос) и NPS пилота ≥ 30.
- SLO за 30 дней пилота: доступность ≥ 99,8 %, p95 API ≤ 300 мс.
- Сверка данных: баланс пациентов, кассы и фискальные чеки совпадают с внешними данными клиники (ОФД, банковская выписка Kaspi) за 2 недели.
- Обучение: новый администратор после 15 мин обучения выполняет U1 (NFR-063).

Дефекты UAT заводятся с меткой `uat:<clinic-code>` (без ПДн; код клиники — внутренний), классифицируются по §12.1, ежедневный триаж QA lead + PO.

---

## 18. Роли и процесс

| Роль | Ответственность |
|---|---|
| Разработчик | Unit, интеграционные, API-тесты и фабрики для своего кода; E2E для новых сценариев совместно с QA; исправление флаки в своей зоне |
| QA lead | Стратегия, каталог E2E, критерии релиза, триаж дефектов, отчёт качества релиза, UAT |
| QA-инженер (с мес. 3) | Автоматизация E2E, ручной исследовательский тест каждой фичи на `preview`, регресс RC |
| DevOps | Стенды, CI-раннеры, k6/ZAP/chaos-инфраструктура, учения DR |
| Архитектор безопасности | Tenancy-suite, Semgrep-правила, DAST, пентест, исключения SEC-108 |
| PO | Приёмка историй на `preview`, решение по S3 в релизе, UAT с клиниками |

**Отчёт качества релиза** (автоматически из CI + ручная часть QA): число тестов по уровням и изменение, покрытие по пакетам, результаты k6 против NFR, находки SAST/DAST, открытые дефекты по серьёзности, флаки-тесты в карантине, вывод QA lead «готов/не готов». Хранится вместе с артефактами релиза.

**Метрики эффективности тестирования** (ежемесячно): утечка дефектов в prod (S1/S2 на релиз → цель 0), доля флаки-тестов (< 1 %), время обратной связи PR (p90 ≤ 15 мин), MTTR S1/S2, покрытие journeys E2E.

---

## 19. Открытые вопросы

1. **Песочницы провайдеров.** Есть ли у Webkassa/ReKassa тестовая касса и у Kaspi Pay — sandbox (system-architecture OQ-2, backend OQ-6)? Если нет — E2E-08/09 работают только на эмуляторах, и нужен ручной контрольный прогон на реальной кассе с тестовой суммой перед каждым релизом, меняющим `fiscal`/`payments`.
2. **Зарезервированный диапазон синтетических ИИН** (`9xxx` в порядковом номере) — нужно подтвердить, что реальные ИИН не выдаются с такими номерами; иначе — использовать отдельный признак синтетики в `patients` (предложение: `is_synthetic bool` только в не-prod сборках схемы нельзя — схема единая; альтернатива — словарь синтетических ИИН).
3. **CI-раннеры в РК.** Интеграционные тесты не используют ПДн, поэтому могут работать на GitHub-hosted runners; но E2E против `preview` и деплой требуют self-hosted runners в РК (devops §5). Подтвердить с юристом, что синтетические данные на зарубежных раннерах допустимы.
4. **Объём E2E на WebKit/Firefox.** Полная матрица утраивает время nightly; предлагается полный набор только на Chromium + smoke на остальных, пересмотр по статистике дефектов, специфичных для браузеров, через 3 месяца.
5. **Порог мутационного тестирования 80 %** — без исторических данных; уточнить после первого месяца.
6. **Юзабилити-тестирование на казахском** — требуется носитель языка в команде QA или внешний подрядчик; бюджет не определён.
7. **Испытания МЦС** (D-013): программа и методика испытаний по ИБ и функциональности от МЗ/РЦЭЗ неизвестны — после получения нужно добавить отдельный набор приёмочных тестов «МЦС» и трассировку к требованиям ДСМ-80 (ред. № 79).
8. **Проверка «простоя» для отчёта SLO** (backup-recovery §2.1): синтетика из двух точек в РК должна быть независима от основного провайдера — выбрать площадку для blackbox-проверок (devops OQ).
