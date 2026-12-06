# Frontend Architecture — `apps/web` (кабинет клиники) и `apps/booking`

> Статус: v1.0 (2026-12-06). Владелец: CTO / Vue-архитектор.
> Связанные документы: [../decision-log.md](../decision-log.md) (D-003 стек, D-004 монорепо, D-005 мультиарендность, D-006 типы и деньги, D-007 неизменяемость, D-010 локаль), [system-architecture.md](system-architecture.md), [backend-architecture.md](backend-architecture.md), [api-specification.md](api-specification.md) (часть 1 — обязательные правила), [database-design.md](database-design.md), [multi-tenancy.md](multi-tenancy.md), [../03-product/user-roles.md](../03-product/user-roles.md), [../06-security/data-protection.md](../06-security/data-protection.md), [../07-development/testing-strategy.md](../07-development/testing-strategy.md).
>
> Документ задаёт обязательные правила для фронтенда: библиотеки, структуру кода, слои, контракты с API, обработку ошибок, офлайн-режим и бюджеты производительности. Отступление от правила — только через запись в decision-log.

## 1. Цели и ограничения

| # | Цель | Как достигаем | Как проверяем |
|---|---|---|---|
| FE-G1 | Администратор записывает пациента за ≤ 30 секунд, врач оформляет приём без лишних кликов | Календарь с быстрыми действиями, клавиатурные сокращения, оптимистичные обновления | E2E-сценарии с замером времени, UX-тесты (04-design) |
| FE-G2 | Никакой утечки данных между организациями и между пользователями на одном устройстве | Токен только в памяти, кэш запросов привязан к `org`/`mid`, полная очистка кэша и IndexedDB при выходе/смене организации | E2E «смена организации» и «выход на общем ПК» |
| FE-G3 | Медицинский черновик не теряется при обрыве сети или закрытии вкладки | Автосохранение каждые 5 с в IndexedDB + очередь синхронизации | E2E с `context.setOffline(true)` |
| FE-G4 | Быстро на средних Android-телефонах и старых ноутбуках ресепшна | Бюджеты бандла, ленивые модули, виртуализация списков | size-limit и Lighthouse CI в пайплайне |
| FE-G5 | Типобезопасность end-to-end | Типы API генерируются из OpenAPI, формы валидируются Zod-схемами из `@tisi/contracts` | `vue-tsc --noEmit` в CI, контрактные тесты |
| FE-G6 | ru / kk / en без переписывания кода | vue-i18n, ленивые бандлы, все строки через ключи, ICU-плюрализация | Линтер «нет литералов в шаблонах», скриншот-тесты kk |

Ограничения: SPA без SSR (кабинет за авторизацией, SEO не нужен); поддерживаемые браузеры — последние 2 версии Chrome/Edge/Firefox/Safari и не ниже минимума Tailwind CSS 4: Chrome/Edge ≥ 111, Chrome Android ≥ 111, Safari macOS/iOS ≥ 16.4, Firefox ≥ 128 (`browserslist` в `packages/config`, NFR-065, D-003). Internet Explorer и старый Edge не поддерживаются.

## 2. Библиотеки и обоснование

Версии — актуальные на конец 2026 года мажорные линии; точные версии **фиксируются lock-файлом (`pnpm-lock.yaml`) на старте разработки**, обновления — через Renovate раз в 2 недели с прогоном E2E. Версии, помеченные «(проверить)», на дату документа могли уже смениться мажорно — решение о переходе принимает Vue-архитектор.

### 2.1. Ядро (D-003, не обсуждается)

| Библиотека | Версия | Назначение | Почему | Отвергнуто |
|---|---|---|---|---|
| `vue` | 3.5.x (3.6 — после стабилизации, без Vapor mode на старте) (проверить) | UI-фреймворк, Composition API, `<script setup>` | Требование заказчика | — |
| `typescript` | 5.9+ / 6.x (проверить), `strict: true`, `noUncheckedIndexedAccess: true` | Типизация | Требование | — |
| `vite` | 7.x (8.x с Rolldown — после проверки совместимости плагинов) | Сборка, dev-сервер | Требование; быстрый HMR | Webpack/Rsbuild — нет причин |
| `vue-tsc` | 3.x | Проверка типов SFC в CI | Единственный зрелый вариант | — |
| `pinia` | 3.x | Клиентское состояние (сессия, UI) | Требование; DevTools, setup-stores | Vuex — устарел |
| `vue-router` | 4.5.x (5.x — проверить) | Маршрутизация, guards | Требование. Маршруты описываем **явно в коде модулей**, без файлового роутинга | `unplugin-vue-router` (файловый роутинг) — неявные пути, сложнее контролировать `meta` с правами |

### 2.2. UI, формы, данные

| Библиотека | Версия | Назначение | Почему | Отвергнуто |
|---|---|---|---|---|
| `primevue` | 4.x, режим **unstyled + pass-through** | DataTable, DatePicker, Select, MultiSelect, TreeSelect, AutoComplete, Drawer, Dialog, Toast, Menu, VirtualScroller | Самый широкий набор сложных компонентов для Vue; в unstyled-режиме визуал полностью наш (D-003) | Vuetify (Material-визуал, тяжело уйти от него), Element Plus (слабая доступность, визуал «админки»), Naive UI (CSS-in-JS, конфликт с Tailwind), Quasar (свой билд-тулинг), Ant Design Vue (тяжёлый) |
| `tailwindcss` | 4.1+ | Утилитарные стили и дизайн-токены (`@theme`) | Токены в CSS-переменных → светлая/тёмная тема без пересборки; PT-пресет PrimeVue пишется классами Tailwind | UnoCSS — меньше экосистема; SCSS-модули — медленнее разработка |
| `@tisi/ui` (наш пакет) | workspace | Обёртки над PrimeVue с PT-пресетом, токены, иконки, `AppButton`, `AppDataTable`, `AsyncState`, `EmptyState`, `MoneyText`, `PhoneInput` | Единая дизайн-система web + booking; замена PrimeVue-компонента не затрагивает модули | — |
| `@tanstack/vue-query` | 5.x | Серверное состояние: кэш, дедупликация, ретраи, инвалидация, оптимистичные обновления | D-003; зрелый, отделяет серверный кэш от клиентского состояния | Хранить ответы API в Pinia (ручная инвалидация, гонки), Pinia Colada (молодая, меньше возможностей persist/offline), SWRV (заброшен) |
| `@tanstack/vue-virtual` | 3.x | Виртуализация длинных списков (журнал сообщений, история формулы, аудит) | Headless, работает с нашей разметкой | `vue-virtual-scroller` — медленнее развивается |
| `vee-validate` + `@vee-validate/zod` | 4.15+ (Standard Schema) | Формы: состояние полей, dirty, ошибки, массивы полей | D-003; поддерживает Zod-схемы напрямую | FormKit (своя схема-DSL, не наши Zod-схемы), Vuelidate (валидаторы в коде компонента) |
| `zod` | 4.x | Схемы валидации из `@tisi/contracts` | Одна схема на FE и BE (`nestjs-zod`) | Yup, Valibot — нет общего контракта с бэкендом |
| `openapi-typescript` | 7.x (dev) | Генерация TS-типов из `/api/v1/openapi.json` | Типы без рантайма, 0 КБ в бандле | Orval/openapi-generator (генерируют хуки/классы: скрывают соглашения о ключах кэша и инвалидации, раздувают бандл) |
| `openapi-fetch` | 0.14+ (проверить) | Типизированный HTTP-клиент поверх `fetch` (~6 КБ) с middleware | Пути, параметры и ответы проверяются компилятором; middleware для токена/заголовков | axios (лишние 13 КБ, XHR-адаптер, нет типизации путей), ky (нет типизации путей) |
| `socket.io-client` | 4.8.x | Real-time | Сервер на Socket.IO (D-003); авто-реконнект | Нативный WebSocket/SSE — см. ADR в system-architecture.md |
| `@vueuse/core` | 13.x+ | `useBroadcastChannel`, `useOnline`, `useIdle`, `useEventListener`, `useStorage` (только для UI-настроек) | Проверенные composables | Самописные аналоги |

### 2.3. Предметные компоненты

| Библиотека | Версия | Назначение | Почему | Отвергнуто |
|---|---|---|---|---|
| `@fullcalendar/core`, `/vue3`, `/resource-timegrid`, `/resource-timeline`, `/interaction`, `/luxon3`→ **не используем**, вместо него собственный плагин tz на `@date-fns/tz` | 6.1.x (+ Premium-лицензия; 7.x — проверить) | Календарь по ресурсам (врачи/кресла), DnD, resize | D-003: покупка лицензии дешевле месяцев разработки; спрятан за `CalendarAdapter` (§12) | Schedule-X (резерв на случай отказа от лицензии), vue-cal (нет ресурсов на нужном уровне), собственный календарь (3–4 месяца разработки) |
| `echarts` + `vue-echarts` | 6.x + 7.x/8.x (проверить) | Графики дашбордов и отчётов | D-003: производительность на больших рядах, tree-shaking (`echarts/core`) | Chart.js (меньше типов графиков, хуже на 10⁴ точек), ApexCharts (SVG, тяжёлый) |
| SortableJS через `vue-draggable-plus` | 0.6+ | DnD строк плана лечения, этапов, воронки CRM, сортировки прайса | D-003 (SortableJS); `vuedraggable@4` не поддерживается, `vue-draggable-plus` — поддерживаемая обёртка того же SortableJS | `@vueuse/integrations/useSortable` — допустим для простых случаев |
| `@tiptap/vue-3` | 3.x | Rich-text в свободных полях медзаписи и шаблонах документов (ограниченный набор: жирный, списки, заголовок уровня 3) | Расширяемый, ProseMirror, выдаёт JSON (храним JSON + санитизированный HTML) | Quill (устаревшая архитектура), contenteditable вручную |
| `dompurify` | 3.x | Санитизация любого HTML перед `v-html` (превью документов, тексты шаблонов) | Стандарт отрасли | — |
| `libphonenumber-js` | 1.12+ (`min` metadata) | Нормализация E.164 (D-010) | Те же правила, что на бэкенде | Регулярные выражения |
| `big.js` | 7.x | Денежная арифметика в UI (предпросмотр итога плана/счёта) | Деньги — строки (api-spec §1.5); `Number` теряет точность; half-up (D-006) | `decimal.js` (тяжелее), `dinero.js` (избыточен) |
| `date-fns` + `@date-fns/tz` | 4.x + 1.x | Даты, IANA-зоны филиала (D-010) | D-003; иммутабельность, tree-shaking | Day.js (мутабельные плагины tz), Luxon (крупнее, классы) |
| `vue-i18n` | 11.x | Локализация ru/kk/en, ленивые бандлы | D-003 | `i18next-vue` — меньше интеграции с Vue SFC |
| `intl-messageformat` | 10.x | ICU-формат сообщений через `messageCompiler` vue-i18n | D-003 требует ICU (плюрализация kk/ru, select по полу) | Встроенный формат vue-i18n (не ICU) |
| `dexie` | 4.x | IndexedDB: офлайн-кэш расписания, очередь черновиков медзаписей | Транзакции, индексы, миграции схемы, `liveQuery` | `idb-keyval` (нет индексов/транзакций), localForage (заброшен) |
| `vite-plugin-pwa` (Workbox 7) | 1.x | Service Worker: precache оболочки, офлайн-страница | Стандартный путь для Vite | Ручной SW |
| `lucide-vue-next` | последняя | Иконки (tree-shaking по одной) | Лицензия ISC, единый стиль | Font Awesome (вес, лицензия Pro) |
| `@sentry/vue` | 9.x/10.x (проверить) | Ошибки фронтенда (self-hosted Sentry или EU-регион **без ПДн**, D-003) | Source maps, breadcrumbs | — |
| `web-vitals` | 5.x | LCP/INP/CLS → OTel-коллектор | Метрики реальных пользователей | — |

### 2.4. Инструменты разработки и тесты

| Инструмент | Назначение |
|---|---|
| `vitest` 3.x/4.x + `@vue/test-utils` 2.x + `@testing-library/vue` 8.x | Unit и компонентные тесты (jsdom/happy-dom), browser mode Vitest для календаря и формулы |
| `msw` 2.x | Моки API в тестах и в Storybook; обработчики типизированы типами OpenAPI |
| `@playwright/test` 1.5x | E2E: Chromium, WebKit, Firefox, мобильные эмуляции; сценарии из testing-strategy.md |
| `@axe-core/playwright` | Автоматическая проверка доступности (WCAG 2.2 AA) на ключевых экранах |
| `storybook` 9.x (Vue 3 + Vite) | Каталог `@tisi/ui` и презентационных компонентов модулей, visual regression через Playwright-снимки |
| `eslint` 9 flat config + `eslint-plugin-vue`, `typescript-eslint`, `eslint-plugin-boundaries`, `@intlify/eslint-plugin-vue-i18n` | Стиль, границы модулей, отсутствие строковых литералов в шаблонах |
| `size-limit` | Бюджеты бандла в CI (§17) |
| `@lhci/cli` | Lighthouse CI на `preview`-окружении |
| `knip` | Неиспользуемые файлы/экспорты |

## 3. Место фронтенда в монорепозитории

```
tisi/
  apps/web/                 — SPA кабинета (этот документ)
  apps/booking/             — публичная онлайн-запись (§21), лёгкий бандл
  packages/contracts/       — Zod-схемы, enum статусов, коды ошибок, коды прав, коды фич
  packages/ui/              — дизайн-система (PT-пресет PrimeVue, токены, базовые компоненты)
  packages/config/          — eslint, tsconfig, browserslist, prettier
```

Зависимости `apps/web`: `@tisi/contracts` (схемы, enum, `PERMISSIONS`, `FEATURES`, `ERROR_CODES`), `@tisi/ui`. Обратных зависимостей нет. Типы HTTP генерируются в `apps/web/src/api/generated/schema.d.ts` командой:

```bash
pnpm --filter web api:generate   # openapi-typescript $API_URL/api/v1/openapi.json -o src/api/generated/schema.d.ts
```

В CI шаг `api:check` генерирует схему из **собранного бэкенда той же ревизии** (`apps/api` экспортирует OpenAPI без запуска БД: `node dist/openapi-export.js`) и падает, если `schema.d.ts` в коммите отличается — фронтенд и бэкенд не расходятся.

## 4. Структура `apps/web/src`

```
apps/web/
  index.html
  vite.config.ts
  public/                       — favicon, manifest.webmanifest, offline.html
  src/
    main.ts                     — точка входа: createApp, плагины, mount
    app/                        — сборка приложения (composition root)
      App.vue                   — корень: <RouterView>, глобальные Toast/ConfirmDialog, баннеры (offline, подписка)
      plugins/
        query.ts                — QueryClient, defaultOptions, persister, глобальный onError
        i18n.ts                 — createI18n, ICU-компилятор, ленивые загрузчики
        primevue.ts             — PrimeVue unstyled + PT-пресет из @tisi/ui
        sentry.ts               — инициализация, beforeSend (скраббинг ПДн)
        realtime.ts             — регистрация клиента Socket.IO как провайдера
        directives.ts           — v-can, v-feature, v-autofocus
      providers/                — provide/inject ключи (ApiClient, Realtime, Clock)
      error-handler.ts          — app.config.errorHandler, unhandledrejection
      bootstrap.ts              — восстановление сессии до монтирования роутера
    assets/
      styles/                   — tailwind.css (@import "tailwindcss"; @theme токены), fonts.css, print.css
      fonts/                    — Inter (кириллица + казахские Ә Ғ Қ Ң Ө Ұ Ү Һ І), self-hosted
      images/                   — иллюстрации пустых состояний (SVG)
      dental/                   — SVG-примитивы зубов (контуры коронок/корней по FDI)
    components/                 — общие, НЕ привязанные к модулю компоненты уровня приложения
      shell/                    — AppSidebar, AppHeader, BranchSwitcher, OrgSwitcher, GlobalSearch, UserMenu
      feedback/                 — AsyncState, EmptyState, ErrorState, OfflineBanner, VersionConflictDialog
      data/                     — DataTableServer (обёртка курсорной пагинации), FilterBar, DateRangeFilter
      forms/                    — FormField, MoneyInput, PhoneInput, PatientPicker, EmployeePicker, ToothPicker
      files/                    — FileUploader, FileGallery, FilePreview
      patient/                  — PatientAlertBanner, PatientBadge (используется в нескольких модулях)
    composables/                — общие composables без привязки к домену
      useApiError.ts            — нормализация ApiError → UX-действие
      useCan.ts                 — проверка прав/scope (поверх permissions store)
      useFeature.ts             — проверка функции тарифа
      useBranchTime.ts          — форматирование в зоне филиала
      useConfirm.ts, useToast.ts, useUnsavedChanges.ts, useIdempotencyKey.ts
      useFileUpload.ts          — presign → PUT → complete (§15)
      useRealtimeRoom.ts        — подписка на комнату Socket.IO с автоочисткой
      useOfflineStatus.ts
    layouts/
      AuthLayout.vue            — вход, регистрация, сброс пароля
      AppLayout.vue             — sidebar + header + контент
      FocusLayout.vue           — полноэкранные режимы: приём пациента, печать
      BlankLayout.vue           — ошибки 403/404/500, выбор организации
    modules/                    — функциональные модули (§5), каждый — вертикальный срез
      auth/  dashboard/  calendar/  patients/  dental-chart/  medical-records/
      treatment-plans/  crm/  finance/  inventory/  employees/  branches/
      reports/  settings/  booking-admin/  notifications/  documents/
    router/
      index.ts                  — createRouter, сборка маршрутов из modules/*/routes.ts
      guards/                   — auth.ts, organization.ts, subscription.ts, permission.ts, feature.ts, unsaved.ts
      meta.d.ts                 — типизация RouteMeta
    stores/                     — глобальные Pinia-хранилища (§10)
      session.ts  organization.ts  branch.ts  permissions.ts  features.ts
      ui.ts  realtime.ts  offline.ts
    services/                   — инфраструктурные сервисы без UI
      auth/                     — tokenManager.ts (память + таймер refresh), authChannel.ts (BroadcastChannel)
      realtime/                 — socket.ts, eventRouter.ts (WS → инвалидация)
      offline/                  — db.ts (Dexie), draftQueue.ts, syncEngine.ts, scheduleCache.ts
      telemetry/                — webVitals.ts, otel.ts
      print/                    — printPdf.ts (открыть presigned PDF в скрытом iframe)
    api/
      generated/schema.d.ts     — СГЕНЕРИРОВАНО, не редактировать
      client.ts                 — createClient<paths>() + middleware
      middleware/               — auth.ts, context.ts (X-Branch-Id, Accept-Language), idempotency.ts, problem.ts, telemetry.ts
      errors.ts                 — класс ApiError, type guards по code
      query-keys.ts             — корневая фабрика ключей (§8.1), модули расширяют
      types.ts                  — удобные алиасы: Schema<'Patient'>, ListResponse<T>
    types/                      — глобальные типы: env.d.ts, shims, утилитарные типы (Brand, Money)
    utils/                      — чистые функции: money.ts (big.js, half-up), phone.ts, fdi.ts, cursor.ts, download.ts, assert.ts
    locales/
      ru/ kk/ en/               — common.json, errors.json (по code из ERROR_CODES), validation.json, enums.json
                                — модульные словари лежат в modules/*/locales и грузятся лениво
```

### 4.1. Назначение папок и правила

| Папка | Что кладём | Чего НЕ кладём |
|---|---|---|
| `app/` | Сборка приложения, плагины, глобальные обработчики | Бизнес-логику |
| `assets/` | Статику, стили, токены | Компоненты |
| `components/` | Компоненты, нужные ≥ 2 модулям и не владеющие доменом (оболочка, пикеры, обратная связь) | Компоненты одного модуля; компоненты дизайн-системы (они в `@tisi/ui`) |
| `composables/` | Общие composables без знания домена | `usePatient…` и т.п. — это модуль `patients` |
| `layouts/` | Каркасы страниц | Данные |
| `modules/` | Всё, что относится к домену: страницы, компоненты, запросы, схемы | Кросс-модульные импорты внутренностей (§5.2) |
| `router/` | Сборка маршрутов и guards | Маршруты модулей (они в `modules/*/routes.ts`) |
| `stores/` | Глобальное клиентское состояние | Ответы API (они в кэше TanStack Query) |
| `services/` | Инфраструктура без UI: токены, сокеты, IndexedDB | Vue-компоненты |
| `api/` | Транспорт, сгенерированные типы, ключи кэша | Вызовы конкретных эндпоинтов (они в `modules/*/api`) |
| `types/`, `utils/` | Чистые типы и функции без зависимостей от Vue | Побочные эффекты |
| `locales/` | Общие словари | Строки модулей |

## 5. Модули

### 5.1. Стандартная внутренняя структура модуля

```
modules/patients/
  index.ts                 — ПУБЛИЧНЫЙ API модуля (единственная точка импорта для других модулей)
  routes.ts                — RouteRecordRaw[] модуля с meta (permission, feature, layout, title)
  pages/                   — страницы-контейнеры (связывают данные и UI; один файл = один маршрут)
    PatientsListPage.vue
    PatientDetailsPage.vue
    PatientCreatePage.vue
  components/              — презентационные компоненты модуля (props in, events out, без запросов)
    PatientTable.vue  PatientForm.vue  DuplicateCandidates.vue  PatientHeader.vue  MergeWizard/
  composables/             — сценарии UI: связывают queries/mutations, формы, подтверждения
    usePatientForm.ts  usePatientMerge.ts  useDuplicateCheck.ts
  api/                     — обращения к API и TanStack Query
    patients.api.ts        — тонкие функции над apiClient (GET/POST/PATCH), без кэша
    patients.keys.ts       — ключи кэша модуля
    patients.queries.ts    — usePatientQuery, usePatientsInfiniteQuery, …
    patients.mutations.ts  — useCreatePatient, useUpdatePatient (оптимистика/инвалидация)
  stores/                  — локальные Pinia-хранилища модуля (только UI-состояние: фильтры, выбранные строки)
    patientsFilters.store.ts
  schemas/                 — Zod-схемы форм: реэкспорт из @tisi/contracts + UI-уточнения (напр. подтверждение поля)
    patient.form.ts
  domain/                  — чистая доменная логика модуля без Vue (тестируется unit-тестами)
    duplicateScore.ts  fullName.ts
  locales/                 — ru.json, kk.json, en.json модуля
  __tests__/               — тесты модуля (unit для domain, компонентные для components, интеграционные для pages с MSW)
```

`domain/` присутствует в модулях с нетривиальной логикой (calendar, dental-chart, treatment-plans, finance, medical-records). Остальные папки — в каждом модуле.

### 5.2. Правила зависимостей (проверяются `eslint-plugin-boundaries`)

```mermaid
flowchart LR
  pages --> composables
  pages --> components
  composables --> api
  composables --> domain
  composables --> stores
  components --> domain
  api --> core_api[src/api]
  pages -.-> other_index["другой модуль: только index.ts"]
  components -.x-> api
```

1. `components/` модуля **не импортируют** `api/` и `stores/` — получают данные через props, сообщают через emits. Это делает их тестируемыми в Storybook и переиспользуемыми.
2. `domain/` не импортирует Vue, Pinia, TanStack — только `utils/` и `@tisi/contracts`.
3. Межмодульный импорт — только через `modules/<name>/index.ts`. Пример: `calendar` использует `PatientPicker` и `usePatientQuery` из `patients/index.ts`.
4. Циклические зависимости модулей запрещены (`import/no-cycle`). Если двум модулям нужен общий компонент — он переезжает в `src/components/`.
5. Модуль не знает о другом модуле через роутер-строки: ссылки строятся по именованным маршрутам (`{ name: 'patient-details', params: { id } }`).

### 5.3. Каталог модулей

| Модуль | Маршруты (основные) | Ключевые страницы и компоненты | Право / фича | Этап |
|---|---|---|---|---|
| `auth` | `/login`, `/register`, `/forgot-password`, `/reset-password/:token`, `/verify-email/:token`, `/invite/:token`, `/mfa`, `/select-organization`, `/account/security` | LoginPage, RegisterClinicWizard (организация → филиал → владелец), AcceptInvitationPage (новый пользователь / существующий), MfaChallengePage, MfaSetupPage (TOTP QR + коды восстановления), SessionsList (выход со всех устройств) | публичные; `/account/*` — любой аутентифицированный | A |
| `dashboard` | `/` | DashboardPage выбирает набор виджетов по правам: `dashboard.owner.read` → владелец/управляющий; иначе по роли — администратор (приёмы сегодня, неподтверждённые, опоздания, свободные окна, новые заявки), врач (моё расписание, мои пациенты, незакрытые медзаписи, планы) | `reports.operational.read` или базовый | A |
| `calendar` | `/calendar?date=&view=&resource=` | CalendarPage, CalendarToolbar, AppointmentDrawer (создание/просмотр), QuickStatusMenu, FreeSlotsPanel, WaitlistPanel, BlockTimeDialog; `domain/`: расчёт свободных окон, сетка рабочего времени, проверка локальных конфликтов перед запросом | `appointments.appointment.read` | A (WL — Should) |
| `patients` | `/patients`, `/patients/new`, `/patients/:id/(overview|visits|chart|records|plans|finance|documents|files|messages|tasks|history)` | Список с поиском `q` (ФИО/телефон/номер карты/ИИН), карточка с вкладками, проверка дублей при создании, MergeWizard (выбор значений полей), алерты, анкета, согласия на коммуникации | `patients.patient.read` | A |
| `dental-chart` | вложен в `/patients/:id/chart`; полноэкранно `/patients/:id/chart/full` | DentalChart (SVG, FDI, постоянные/молочные/смешанный прикус), ToothPanel (поверхности M/D/O/I/B/L/P/V/C, корни), ConditionPalette (из `platform.tooth_conditions`), ToothHistory (журнал `dental_chart_events`), SnapshotAtDate, PrintChart; `domain/`: применение событий к проекции на клиенте для превью до сохранения | `dental.chart.read` / `dental.chart.write` | A (пародонтограмма — B) |
| `medical-records` | `/patients/:id/records`, `/medical-records/:id`, `/visit/:appointmentId` (режим приёма, FocusLayout) | RecordEditor по шаблону (`medical_record_templates.schema`), PhraseSnippets, DiagnosisPicker (МКБ-10), SignDialog (PIN / NCALayer — этап B), AmendDialog (обязательная причина), VersionHistory с diff, DraftSyncIndicator | `medical.record.read` / `medical.record.write` / `medical.record.sign` | A |
| `treatment-plans` | `/patients/:id/plans`, `/treatment-plans/:id` | PlanEditor (этапы, строки, DnD), VariantsCompare (A/B/«Эконом»), PlanTotals (big.js), PresentDialog (печать/отправка), AcceptDialog (подпись пациента), RevisionHistory; `domain/`: расчёт итогов и скидок half-up | `treatment.plan.read` / `treatment.plan.write` | A |
| `crm` | `/crm/leads`, `/crm/leads/:id`, `/crm/pipelines`, `/tasks`, `/recalls` | Kanban воронки (vue-draggable-plus), LeadCard, SLA-индикатор, задачи и recall-списки | `crm.lead.read` + фича `crm` (задачи `tasks.task.read` — без фичи) | B (задачи — A) |
| `finance` | `/finance/cash`, `/finance/invoices`, `/finance/invoices/:id`, `/finance/payments`, `/finance/refunds`, `/finance/expenses`, `/finance/debts` | CashShiftPanel (открыть/закрыть смену, расхождение), InvoiceEditor (строки из выполненных процедур), PaymentDialog (частичная оплата, депозит, Kaspi QR — B), AllocationDialog, RefundDialog (SoD — второе лицо одобряет), PatientLedger, ReceivablesTable | `finance.invoice.read`, `finance.payment.create`, `finance.cash_shift.manage` | A |
| `inventory` | `/inventory/items`, `/inventory/stock`, `/inventory/movements`, `/inventory/purchase-orders`, `/inventory/transfers`, `/inventory/counts`, `/inventory/suppliers` | Номенклатура, остатки по складам/партиям, приход, перемещение, инвентаризация со сканером штрихкодов (камера через BarcodeDetector API, фолбэк — ручной ввод) | `inventory.item.read` + фича `inventory` | B |
| `employees` | `/employees`, `/employees/:id`, `/employees/:id/schedule`, `/schedules`, `/absences`, `/payroll` | Карточка, специализации, филиалы, ScheduleEditor (weekly/cycle), ShiftsGrid, AbsenceDialog с разрешением конфликтов записей, приглашение пользователя, роли членства; зарплата — B | `staff.employee.read`; `payroll.accrual.read` + фича `payroll` | A (зарплата — B) |
| `branches` | `/branches`, `/branches/:id` (кресла, кабинеты, часы работы, закрытия, кассы) | BranchForm (timezone IANA, working_hours), ChairsList, ClosuresCalendar | `branches.branch.read` / `branches.branch.manage` | A |
| `reports` | `/reports`, `/reports/:reportCode` | ReportCatalog, ReportViewer (фильтры периода/филиала/врача, ECharts + таблица offset-пагинации), ExportButton (асинхронный экспорт XLSX) | `reports.operational.read` / `reports.financial.read` / `reports.clinical.read`; сетевые — фича `multi_branch_analytics` | A базовые, B расширенные |
| `settings` | `/settings/organization`, `/settings/roles`, `/settings/services`, `/settings/price-lists`, `/settings/templates/(medical|documents|messages)`, `/settings/automation`, `/settings/channels`, `/settings/integrations`, `/settings/finance`, `/settings/subscription`, `/settings/import`, `/settings/export`, `/settings/audit`, `/settings/support-access` | Реквизиты, политики (`organizations.settings`), RoleEditor (матрица прав с scope), прайс с историей цен, каналы сообщений (WhatsApp Cloud API Embedded Signup, SMS, Telegram-бот), мастер импорта Excel с маппингом колонок, журнал аудита | `org.settings.read`; отдельные разделы — `org.settings.update`, `rbac.role.manage`, `services.price.manage`, `comms.template.manage`, `org.integrations.manage`, `org.subscription.manage`, `org.import.run`, `org.export.full`, `org.audit.read`, `org.support_access.manage` | A |
| `booking-admin` | `/booking/requests`, `/booking/settings` | Очередь заявок онлайн-записи (real-time `booking_request.created`), подтверждение/отклонение, настройки (`online_booking_settings`), предпросмотр публичной страницы, QR-код ссылки | `booking.request.manage` / `booking.settings.manage` + фича `online_booking` | A (Should) |
| `notifications` | `/notifications`, выпадающая панель в header, `/account/notifications` | NotificationBell (счётчик из `notification.created`), NotificationList, NotificationPreferences (`in_app`/`email`/`push`), регистрация WebPush (DMP-11) | любой аутентифицированный | A |
| `documents` | `/patients/:id/documents`, `/documents/:id` | GenerateDocumentDialog (выбор шаблона по типу и языку пациента), DocumentPreview (PDF через presigned URL), SignOnTablet (canvas-подпись пациента → `patient_tablet`), VoidDialog | `documents.document.read` / `documents.document.generate` | A |

### 5.4. Публичный API модуля (`index.ts`)

```ts
// modules/patients/index.ts
export { patientRoutes } from './routes'
export { usePatientQuery, usePatientSearch } from './api/patients.queries'
export { patientKeys } from './api/patients.keys'
export { default as PatientPicker } from './components/PatientPicker.vue'
export type { PatientSummary } from './api/patients.api'
// Всё остальное — внутреннее и не импортируется снаружи (eslint-plugin-boundaries: "entry-point")
```

## 6. Разделение бизнес-логики и UI

Слои внутри модуля (сверху вниз; стрелка — «зависит от»):

| Слой | Пример | Правила |
|---|---|---|
| **Page** (контейнер) | `PatientDetailsPage.vue` | Читает параметры маршрута, вызывает composables, раскладывает результаты по презентационным компонентам. Без бизнес-расчётов |
| **Composable сценария** | `useAppointmentReschedule()` | Оркестрация: мутация + подтверждение + обработка конфликтов + toast. Возвращает реактивное состояние и команды |
| **Query / Mutation** | `useUpdateAppointment()` | Только кэш: ключи, оптимистичные апдейты, инвалидация |
| **API-функция** | `appointmentsApi.update(id, body, version)` | Только транспорт: путь, параметры, заголовки |
| **Domain** | `computePlanTotals(items)`, `freeSlots(shifts, appointments, step)` | Чистые функции, 100% unit-покрытие критичных расчётов |
| **Презентационный компонент** | `AppointmentCard.vue` | Props/emits, никакого доступа к API/stores, ≤ 250 строк |

Принципы: **сервер — источник истины** для любых правил (права, конфликты, деньги); клиентские расчёты (итоги плана, свободные окна) — только для мгновенного превью, итоговые значения всегда берутся из ответа API. Денежные значения приходят строками и не конвертируются в `number` ни на каком шаге (линтер-правило запрещает `Number(…amount)` и `parseFloat` в модулях `finance`, `treatment-plans`).

```ts
// modules/treatment-plans/domain/totals.ts — чистая функция, half-up до 2 знаков (D-006)
import Big from 'big.js'
Big.RM = Big.roundHalfUp

export interface PlanLine { quantity: string; unit_price: string; discount_type: 'none' | 'percent' | 'amount'; discount_value: string | null }

export function lineTotal(l: PlanLine): string {
  const gross = new Big(l.unit_price).times(l.quantity)
  const discount =
    l.discount_type === 'percent' ? gross.times(l.discount_value ?? '0').div(100)
    : l.discount_type === 'amount' ? new Big(l.discount_value ?? '0')
    : new Big(0)
  const total = gross.minus(discount)
  return (total.lt(0) ? new Big(0) : total).round(2).toFixed(2)
}

/** Итог = сумма округлённых строк (D-006), а не округление суммы. */
export function planTotal(lines: PlanLine[]): string {
  return lines.reduce((acc, l) => acc.plus(lineTotal(l)), new Big(0)).toFixed(2)
}
```

Пример composable сценария (оркестрация без бизнес-правил сервера):

```ts
// modules/calendar/composables/useAppointmentReschedule.ts
export function useAppointmentReschedule() {
  const { t } = useI18n()
  const toast = useToast()
  const conflicts = ref<AppointmentConflict[] | null>(null)
  const mutation = useRescheduleAppointment()            // api-слой: оптимистика + откат (§8.4)

  async function reschedule(a: AppointmentView, to: { start: string; end: string; doctorId: string; chairId: string | null }) {
    // 1) мгновенная локальная проверка (только UX; сервер всё равно проверит EXCLUDE-ограничением)
    const local = findLocalConflicts(a, to)               // domain/conflicts.ts — чистая функция
    if (local.length && !(await confirmOverlap(local))) return { status: 'cancelled' as const }
    try {
      await mutation.mutateAsync({ id: a.id, version: a.version, ...to })
      toast.success(t('calendar.rescheduled'))
      return { status: 'ok' as const }
    } catch (e) {
      if (isApiError(e, 'APPOINTMENT_CONFLICT')) { conflicts.value = e.details.conflicts; return { status: 'conflict' as const } } // SCR-212
      if (isApiError(e, 'VERSION_CONFLICT')) return { status: 'stale' as const }   // глобальный VersionConflictDialog (§8.5)
      throw e                                             // остальное — в глобальный обработчик (§14)
    }
  }
  return { reschedule, conflicts, isPending: mutation.isPending }
}
```

## 7. Типизированный API-клиент

### 7.1. Генерация и слои

```mermaid
flowchart LR
  Z["@tisi/contracts<br/>Zod-схемы"] -->|nestjs-zod| OA["apps/api<br/>openapi.json (3.1)"]
  OA -->|openapi-typescript| T["apps/web/src/api/generated/schema.d.ts<br/>paths, components"]
  T --> C["api/client.ts<br/>createClient&lt;paths&gt;() + middleware"]
  C --> F["modules/*/api/*.api.ts<br/>тонкие функции"]
  F --> Q["modules/*/api/*.queries.ts / *.mutations.ts<br/>TanStack Query"]
  Z -->|те же схемы| V["Формы: VeeValidate + Zod"]
```

- Типы ответов и параметров — **только** из `schema.d.ts` (алиасы в `api/types.ts`: `Schema<'Appointment'>`, `Body<'/appointments','post'>`, `ListResponse<T>`). Ручное описание интерфейсов ответов API запрещено (ESLint `no-restricted-syntax` для `interface *Response` в `modules/*/api`).
- Схемы форм — из `@tisi/contracts` (те же Zod, что валидирует бэкенд), UI-уточнения — `.extend()` в `modules/*/schemas`.
- Рантайм-валидация ответов Zod **не выполняется** в prod (цена CPU на телефонах); в `dev`/E2E включается `responseValidation` middleware, который парсит ответы схемами `@tisi/contracts` и падает при расхождении — ловит дрейф контракта до релиза.

### 7.2. Клиент и middleware

```ts
// src/api/client.ts
import createClient, { type Middleware } from 'openapi-fetch'
import type { paths } from './generated/schema'
import { authMiddleware } from './middleware/auth'
import { contextMiddleware } from './middleware/context'
import { idempotencyMiddleware } from './middleware/idempotency'
import { problemMiddleware } from './middleware/problem'
import { telemetryMiddleware } from './middleware/telemetry'

export const apiClient = createClient<paths>({
  baseUrl: `${import.meta.env.VITE_API_URL}/api/v1`,
  credentials: 'omit',                 // refresh-cookie нужен только /auth/refresh (отдельный fetch с 'include')
})
// Порядок важен: onRequest — сверху вниз, onResponse — снизу вверх
apiClient.use(telemetryMiddleware, contextMiddleware, idempotencyMiddleware, authMiddleware, problemMiddleware)
```

```ts
// src/api/middleware/auth.ts — «интерсептор» токена и silent refresh при 401
export const authMiddleware: Middleware = {
  async onRequest({ request }) {
    const token = await tokenManager.getValidAccessToken()      // при < 60 с до exp — обновит заранее (single-flight)
    if (token) request.headers.set('Authorization', `Bearer ${token}`)
    return request
  },
  async onResponse({ request, response }) {
    if (response.status !== 401) return response
    const body = await response.clone().json().catch(() => null)
    if (body?.code !== 'UNAUTHENTICATED' || request.headers.get('X-Retry-After-Refresh')) return response
    const refreshed = await tokenManager.refresh()               // single-flight: параллельные 401 ждут один refresh
    if (!refreshed) { sessionEvents.emit('session-expired'); return response }
    const retry = new Request(request, { headers: new Headers(request.headers) })
    retry.headers.set('Authorization', `Bearer ${refreshed}`)
    retry.headers.set('X-Retry-After-Refresh', '1')              // не зацикливаемся
    return fetch(retry)                                          // тело Request повторно читаемо: openapi-fetch клонирует его
  },
}
```

```ts
// src/api/middleware/context.ts — заголовки контекста (api-specification §1.4, §1.12)
export const contextMiddleware: Middleware = {
  onRequest({ request }) {
    const branch = useBranchStore()
    const { locale } = i18n.global
    if (branch.currentBranchId) request.headers.set('X-Branch-Id', branch.currentBranchId)
    request.headers.set('Accept-Language', locale.value)        // ru | kk | en
    request.headers.set('X-Client-Version', __APP_VERSION__)    // сервер может ответить 426 при несовместимой версии
    return request
  },
}

// src/api/middleware/idempotency.ts — обязательные ключи (api-specification §1.9)
const REQUIRES_KEY = [/^\/payments$/, /^\/refunds$/, /^\/invoices\/[^/]+\/issue$/, /^\/appointments$/, /^\/messages$/, /^\/cash-shifts\//]
export const idempotencyMiddleware: Middleware = {
  onRequest({ request, schemaPath, options }) {
    if (request.method !== 'POST' || request.headers.has('Idempotency-Key')) return request
    // Ключ должен жить столько же, сколько «попытка пользователя», а не один fetch:
    // мутации передают его явно через useIdempotencyKey(); здесь — страховка для пропущенных случаев
    if (REQUIRES_KEY.some((r) => r.test(schemaPath))) request.headers.set('Idempotency-Key', crypto.randomUUID())
    return request
  },
}

// src/api/middleware/problem.ts — RFC 9457 → ApiError
export const problemMiddleware: Middleware = {
  async onResponse({ response, request }) {
    if (response.ok) return response
    const problem = await response.clone().json().catch(() => ({ code: 'INTERNAL', status: response.status }))
    throw new ApiError(problem, { status: response.status, requestId: response.headers.get('X-Request-Id') ?? problem.request_id, method: request.method, url: request.url })
  },
  onError({ error }) {                                          // сеть, CORS, AbortError
    if ((error as Error)?.name === 'AbortError') throw error
    throw new NetworkError(error)
  },
}
```

```ts
// src/api/errors.ts
export class ApiError<C extends ErrorCode = ErrorCode> extends Error {
  readonly code: C; readonly status: number; readonly details: ErrorDetails[C]; readonly fieldErrors: FieldError[]
  readonly requestId?: string
  constructor(p: ProblemDetails, meta: { status: number; requestId?: string | null; method: string; url: string }) {
    super(p.detail ?? p.title ?? p.code)
    this.code = p.code as C; this.status = meta.status; this.details = (p.details ?? {}) as ErrorDetails[C]
    this.fieldErrors = p.errors ?? []; this.requestId = meta.requestId ?? undefined
  }
}
export const isApiError = <C extends ErrorCode>(e: unknown, code?: C): e is ApiError<C> =>
  e instanceof ApiError && (code === undefined || e.code === code)
export class NetworkError extends Error { constructor(readonly cause: unknown) { super('network') } }
```

`ErrorCode` и `ErrorDetails` генерируются из `@tisi/contracts/errors` (`ERROR_CODES`), поэтому `e.details.conflicts` для `APPOINTMENT_CONFLICT` типизирован.

### 7.3. API-функции модуля

```ts
// modules/appointments/api/appointments.api.ts (модуль calendar использует его через index.ts)
export type AppointmentView = Schema<'Appointment'>

export const appointmentsApi = {
  calendar: (q: Query<'/appointments/calendar', 'get'>, signal?: AbortSignal) =>
    unwrap(apiClient.GET('/appointments/calendar', { params: { query: q }, signal })),
  create: (body: Body<'/appointments', 'post'>, idemKey: string) =>
    unwrap(apiClient.POST('/appointments', { body, headers: { 'Idempotency-Key': idemKey } })),
  reschedule: (id: string, version: number, body: Body<'/appointments/{id}', 'patch'>) =>
    unwrap(apiClient.PATCH('/appointments/{id}', { params: { path: { id } }, body, headers: { 'If-Match': `"v${version}"` } })),
}
/** openapi-fetch возвращает {data, error}; ошибки уже брошены middleware, здесь только сужение типа */
async function unwrap<T>(p: Promise<{ data?: T }>): Promise<T> { return (await p).data as T }
```

## 8. TanStack Query: соглашения

### 8.1. Ключи кэша

Ключи — иерархические массивы, **первый элемент — область арендатора** `['t', orgId, mid]`. Это гарантирует, что кэш одной организации/членства никогда не отдаётся другой (FE-G2), и позволяет удалить всё одной командой при выходе или смене организации.

```ts
// src/api/query-keys.ts
export const scope = () => {
  const s = useSessionStore()
  return ['t', s.organizationId!, s.membershipId!] as const
}

// modules/patients/api/patients.keys.ts — фабрика ключей модуля
export const patientKeys = {
  all:     () => [...scope(), 'patients'] as const,
  lists:   () => [...patientKeys.all(), 'list'] as const,
  list:    (f: PatientListFilters) => [...patientKeys.lists(), f] as const,
  details: () => [...patientKeys.all(), 'detail'] as const,
  detail:  (id: string) => [...patientKeys.details(), id] as const,
  ledger:  (id: string) => [...patientKeys.detail(id), 'ledger'] as const,
  files:   (id: string) => [...patientKeys.detail(id), 'files'] as const,
}

// modules/calendar/api/calendar.keys.ts
export const calendarKeys = {
  all:   () => [...scope(), 'calendar'] as const,
  range: (branchId: string, from: string, to: string, view: 'doctors' | 'chairs') =>
           [...calendarKeys.all(), branchId, from, to, view] as const,
  day:   (branchId: string) => [...calendarKeys.all(), branchId] as const,   // префикс для инвалидации филиала
}
```

Правила: (1) фильтры — объектом в конце ключа (TanStack сравнивает структурно); (2) даты в ключах — `YYYY-MM-DD` в зоне филиала; (3) никаких ПДн в ключах (ключи попадают в DevTools и Sentry breadcrumbs) — только id и фильтры; поисковая строка `q` — допустима, но persister её не сохраняет (§16).

### 8.2. Настройки по умолчанию

```ts
// src/app/plugins/query.ts
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,                       // большинство экранов; real-time инвалидирует раньше
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: true,              // ресепшн часто переключает вкладки
      refetchOnReconnect: true,
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
      retryDelay: (n) => Math.min(1_000 * 2 ** n, 8_000),
      networkMode: 'offlineFirst',             // отдаём кэш офлайн, не «висим» в pending (§16)
    },
    mutations: {
      retry: 0,                                // мутации не повторяем автоматически (кроме офлайн-очереди черновиков)
      networkMode: 'online',
      onError: (err) => handleMutationError(err), // глобальная обработка, если компонент не обработал (§14)
    },
  },
  queryCache: new QueryCache({ onError: (err, q) => reportQueryError(err, q.queryKey) }),
})
```

| Данные | `staleTime` | Почему |
|---|---|---|
| Календарь (диапазон) | 15 с | Обновляется по WS; страховка на случай пропущенных событий |
| Карточка пациента | 30 с | WS-комната пациента |
| Справочники (услуги, прайс, сотрудники, кресла) | 5 мин | Меняются редко; инвалидация по мутациям в настройках |
| Права и фичи (`/me/permissions`, `/me/entitlements`) | 10 мин | Инвалидация по `rbac.changed`/`subscription.changed` |
| Отчёты | 0 + `placeholderData: keepPreviousData` | Дорогие; запрашиваются явно по кнопке/фильтру |

### 8.3. Инвалидация по WebSocket-событиям

`services/realtime/eventRouter.ts` — единственное место, где WS-события превращаются в операции с кэшем. Модули регистрируют обработчики через `registerRealtimeHandlers()` в своём `index.ts`.

```ts
// services/realtime/eventRouter.ts
type Handler<E extends RealtimeEvent> = (e: E, qc: QueryClient) => void
const handlers = new Map<RealtimeEvent['type'], Handler<any>[]>()
const seen = new LRU<string, true>(2_000)                                  // дедупликация по event id

export function routeEvent(e: RealtimeEvent, qc: QueryClient) {
  if (seen.has(e.id)) return
  seen.set(e.id, true)
  for (const h of handlers.get(e.type) ?? []) h(e, qc)
}

// modules/calendar/realtime.ts
registerRealtimeHandler('appointment.updated', (e, qc) => {
  const a = e.data as AppointmentView
  // Точечное обновление всех загруженных диапазонов филиала, где запись видна, с проверкой версии
  qc.setQueriesData<CalendarRange>({ queryKey: calendarKeys.day(a.branch_id) }, (old) =>
    old ? upsertIfNewer(old, a) : old)                                   // upsertIfNewer: игнор при a.version <= cached.version
  qc.setQueryData(appointmentKeys.detail(a.id), (old?: AppointmentView) => (!old || a.version > old.version ? a : old))
})
registerRealtimeHandler('appointment.deleted', (e, qc) =>
  qc.setQueriesData<CalendarRange>({ queryKey: calendarKeys.day(e.data.branch_id) }, (old) => old && removeById(old, e.data.id)))
registerRealtimeHandler('booking_request.created', (e, qc) => qc.invalidateQueries({ queryKey: bookingKeys.requests() }))
registerRealtimeHandler('rbac.changed', (_e, qc) => {
  qc.invalidateQueries({ queryKey: meKeys.permissions() }); realtime.resubscribeAll()
})
```

После переподключения сокета: `qc.invalidateQueries({ queryKey: calendarKeys.all(), refetchType: 'active' })` и аналогично для открытой карточки пациента — события, пропущенные во время разрыва, восстанавливаются перечитыванием (api-specification §1.14).

### 8.4. Оптимистичные обновления

Применяются только там, где откат понятен пользователю и сервер почти всегда соглашается: перенос записи DnD, смена статуса записи, перестановка строк плана, отметки задач. **Не применяются** для денег (оплата, возврат, счёт), подписи медзаписей, объединения пациентов — там UI ждёт ответа сервера.

```ts
// modules/calendar/api/calendar.mutations.ts
export function useRescheduleAppointment() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: RescheduleVars) => appointmentsApi.reschedule(v.id, v.version, toBody(v)),
    onMutate: async (v) => {
      const key = calendarKeys.day(v.branchId)
      await qc.cancelQueries({ queryKey: key })                       // не дать устаревшему refetch затереть оптимистику
      const snapshot = qc.getQueriesData<CalendarRange>({ queryKey: key })
      qc.setQueriesData<CalendarRange>({ queryKey: key }, (old) => old && moveAppointment(old, v, { pending: true }))
      return { snapshot }
    },
    onError: (_e, _v, ctx) => ctx?.snapshot.forEach(([k, d]) => qc.setQueryData(k, d)),   // откат + FullCalendar revert()
    onSuccess: (saved) => qc.setQueriesData<CalendarRange>({ queryKey: calendarKeys.day(saved.branch_id) },
                                                         (old) => old && upsertIfNewer(old, saved)),
    onSettled: (_d, _e, v) => qc.invalidateQueries({ queryKey: calendarKeys.day(v.branchId), refetchType: 'none' }),
    meta: { suppressGlobalErrorFor: ['APPOINTMENT_CONFLICT', 'VERSION_CONFLICT'] },     // обрабатывает composable
  })
}
```

Оптимистичная запись помечается `pending: true` — карточка в календаре полупрозрачна с индикатором до ответа сервера.

### 8.5. Конфликт версий (UX)

```mermaid
sequenceDiagram
  autonumber
  participant U as Пользователь
  participant F as Форма (useVersionedForm)
  participant API as API
  U->>F: Сохранить (version 7)
  F->>API: PATCH If-Match "v7"
  API-->>F: 409 VERSION_CONFLICT, details.current (version 9, updated_by, updated_at)
  F->>F: diff(локальные изменения, details.current) по полям
  F-->>U: VersionConflictDialog (SCR-1506): «Изменил(а) Иванова А. в 10:42»<br/>таблица полей: моё / текущее
  alt Обновить (по умолчанию)
    U->>F: «Взять актуальные данные»
    F->>F: reset(details.current); мои изменения → в буфер «Ваши несохранённые правки» (можно скопировать)
  else Перезаписать (только если права и поля не пересекаются с чужими правками или пользователь явно подтвердил)
    U->>F: «Сохранить мои изменения поверх»
    F->>API: PATCH If-Match "v9" (только изменённые мной поля)
  end
```

Правила: (1) автоматическое слияние без вопроса — если множества изменённых полей не пересекаются (сервер прислал `details.current`, клиент сравнивает с исходным снимком формы); (2) для медзаписей (черновик) — без «перезаписать»: показывается diff версий и предлагается создать новую версию на основе актуальной (D-007); (3) для подписанных записей конфликт невозможен — изменение только через amendment.

## 9. Real-time клиент (Socket.IO)

Серверная сторона — [system-architecture.md](system-architecture.md) §9. Клиент — один сокет на вкладку, создаётся после восстановления сессии и пересоздаётся при смене организации.

```ts
// services/realtime/socket.ts
export function createRealtime(qc: QueryClient) {
  const socket = io(`${import.meta.env.VITE_WS_URL}/app`, {
    path: '/ws',
    transports: ['websocket', 'polling'],
    autoConnect: false,
    reconnectionDelay: 1_000, reconnectionDelayMax: 15_000, randomizationFactor: 0.5,
    auth: async (cb) => cb({ token: await tokenManager.getValidAccessToken() }),   // при каждом (пере)подключении — свежий токен
  })
  const rooms = new Map<string, SubscribeRequest>()                               // активные подписки для восстановления

  socket.on('connect', async () => {
    useRealtimeStore().setStatus('online')
    for (const req of rooms.values()) await socket.emitWithAck('subscribe', req)  // восстановить комнаты
    qc.invalidateQueries({ predicate: isRealtimeBacked, refetchType: 'active' })  // догнать пропущенное
  })
  socket.on('disconnect', (reason) => {
    useRealtimeStore().setStatus(reason === 'io server disconnect' ? 'offline' : 'reconnecting')
    if (reason === 'io server disconnect') socket.connect()                      // token_expired → auth() даст новый токен
  })
  socket.on('connect_error', (err) => { if (err.message === 'UNAUTHENTICATED') sessionEvents.emit('session-expired') })
  socket.onAny((type, payload) => routeEvent({ type, ...payload }, qc))
  tokenManager.onRefreshed((token) => socket.connected && socket.emit('auth.refresh', { token }))  // без разрыва

  return {
    connect: () => socket.connect(),
    disconnect: () => { rooms.clear(); socket.disconnect() },
    async subscribe(req: SubscribeRequest) {
      const id = roomId(req); rooms.set(id, req)
      const ack = await socket.emitWithAck('subscribe', req)
      if (!ack.ok) rooms.delete(id)
      return () => { rooms.delete(id); socket.emit('unsubscribe', req) }
    },
    resubscribeAll: () => rooms.forEach((r) => socket.emit('subscribe', r)),
  }
}
```

```ts
// composables/useRealtimeRoom.ts — подписка с автоочисткой при размонтировании/смене параметров
export function useRealtimeRoom(req: MaybeRefOrGetter<SubscribeRequest | null>) {
  const realtime = inject(RealtimeKey)!
  watchEffect(async (onCleanup) => {
    const r = toValue(req); if (!r) return
    const off = await realtime.subscribe(r)
    onCleanup(off)
  })
}
// использование в CalendarPage: useRealtimeRoom(() => ({ room: 'calendar', branch_id, date_from, date_to }))
```

Статус соединения показывает `OfflineBanner` (SCR-1507): «Нет соединения — данные могут быть неактуальны» при `reconnecting` > 5 с; в календаре — индикатор «⟳ live» в тулбаре.

## 10. Pinia-хранилища

Pinia хранит **только клиентское состояние**. Ответы API живут в кэше TanStack Query; дублировать их в Pinia запрещено (исключение — `session`, `permissions`, `features`: они нужны синхронно в guards и директивах, наполняются из запросов `/me/*` и синхронизируются с кэшем).

| Store | Состояние | Персистентность | Сбрасывается |
|---|---|---|---|
| `session` | `status` (`unknown`/`authenticated`/`anonymous`), `userId`, `organizationId`, `membershipId`, `employeeId` (если член — сотрудник), `sessionId`, `amr`, `accessTokenExp` (сам токен — в `tokenManager`, не в store, чтобы не попадать в DevTools) | Нет | Выход, смена организации, `session-expired` |
| `organization` | Список членств пользователя (`id`, название, роль, статус подписки) для OrgSwitcher; текущая организация: `timezone` по умолчанию, `currency`, `locale`, `settings` (выборочно: `hide_other_doctors_patients`, `doctors_see_all_patients`, лимиты скидок) | Нет | Смена организации |
| `branch` | `currentBranchId`, доступные филиалы членства (`branch_scope`), `timezone` филиала | `localStorage` ключ `tisi:{org}:{mid}:branch` (только id) | Смена организации |
| `permissions` | `Map<code, scope>` из `GET /me/permissions`; `can(code, ctx?)` | Нет | `rbac.changed`, смена организации |
| `features` | Фичи и лимиты тарифа (`GET /me/entitlements`): `online_booking`, `crm`, `inventory`, `payroll`, `labs`, `multi_branch_analytics`, `api_access`, …; статус подписки (`active`, `past_due`, `suspended`) | Нет | `subscription.changed` |
| `ui` | Тема, плотность, свёрнутость сайдбара, последний вид календаря, размеры панелей | `localStorage` `tisi:ui` (без ПДн) | Никогда (настройки устройства) |
| `realtime` | `status` (`online`/`reconnecting`/`offline`), время последнего события | Нет | — |
| `offline` | `isOnline` (`useOnline`), очередь черновиков (счётчик из Dexie `liveQuery`), конфликты синхронизации, время последней синхронизации расписания | Нет (данные — в IndexedDB) | Выход |

Модульные stores (`modules/*/stores`) — только UI-состояние экрана: фильтры, выбранные строки, раскрытые группы. Именование `use<Module><Thing>Store`, id `'<module>/<thing>'`.

```ts
// stores/permissions.ts
export const usePermissionsStore = defineStore('permissions', () => {
  const grants = shallowRef(new Map<PermissionCode, Scope>())
  function load(list: Array<{ code: PermissionCode; scope: Scope }>) { grants.value = new Map(list.map((g) => [g.code, g.scope])) }
  /** Только для UI. Сервер всё равно проверит scope и вернёт 403/404. */
  function can(code: PermissionCode, ctx?: { branchId?: string; ownerEmployeeId?: string }): boolean {
    const scope = grants.value.get(code)
    if (!scope) return false
    if (scope === 'org' || !ctx) return true
    if (scope === 'branch') return !ctx.branchId || useBranchStore().allowedBranchIds.has(ctx.branchId)
    return !ctx.ownerEmployeeId || ctx.ownerEmployeeId === useSessionStore().employeeId      // own
  }
  return { grants, load, can, $reset: () => (grants.value = new Map()) }
})
```

## 11. Аутентификация и сессия

### 11.1. Модель

- **Access token** (JWT, 15 мин) — только в памяти модуля `services/auth/tokenManager.ts` (замыкание, не Pinia, не `window`). Не попадает в `localStorage`, `sessionStorage`, IndexedDB, логи, Sentry.
- **Refresh token** — `__Host-tisi_rt` (HttpOnly, Secure, SameSite=Strict) — JS к нему доступа не имеет; вызывается только `POST /auth/refresh` с `credentials: 'include'` и `X-Requested-With: tisi-web` (api-specification §1.3).
- **Восстановление при загрузке** (`app/bootstrap.ts`): до монтирования роутера — `refresh()`; успех → `GET /me` (+ `/me/permissions`, `/me/entitlements` параллельно) → `session.status='authenticated'`; 401 → `anonymous`.

```mermaid
sequenceDiagram
  autonumber
  participant T1 as Вкладка 1 (лидер refresh)
  participant BC as BroadcastChannel 'tisi-auth'
  participant T2 as Вкладка 2
  participant API as api
  Note over T1,T2: Обе вкладки держат свой access token в памяти
  T1->>T1: таймер: exp − 60 с
  T1->>BC: navigator.locks.request('tisi-refresh') — Web Locks, один refresh на браузер
  T1->>API: POST /auth/refresh (cookie rt₁)
  API-->>T1: 200 {access_token}, Set-Cookie rt₂ (ротация)
  T1->>BC: {type:'token', token, exp}
  BC-->>T2: token — T2 принимает без собственного refresh (rt₁ уже недействителен!)
  Note over T2: Без координации T2 отправил бы rt₁ → сервер увидел бы повтор → отзыв всей сессии (token_reuse_detected)
  T2->>BC: {type:'logout'} при выходе
  BC-->>T1: очистка кэша, IndexedDB, переход на /login
```

### 11.2. `tokenManager`

```ts
// services/auth/tokenManager.ts
let accessToken: string | null = null
let exp = 0
let inflight: Promise<string | null> | null = null
const channel = new BroadcastChannel('tisi-auth')
const listeners = new Set<(t: string) => void>()

channel.onmessage = (m: MessageEvent<AuthMessage>) => {
  if (m.data.type === 'token') set(m.data.token, m.data.exp, /*broadcast*/ false)
  if (m.data.type === 'logout') sessionEvents.emit('logged-out-elsewhere')
  if (m.data.type === 'org-switched') sessionEvents.emit('org-switched-elsewhere', m.data.organizationId)
}

function set(token: string, expSec: number, broadcast = true) {
  accessToken = token; exp = expSec
  listeners.forEach((l) => l(token))
  if (broadcast) channel.postMessage({ type: 'token', token, exp: expSec })
  scheduleProactiveRefresh()
}

export const tokenManager = {
  async getValidAccessToken() {
    if (accessToken && exp * 1000 - Date.now() > 60_000) return accessToken
    return this.refresh()
  },
  refresh(): Promise<string | null> {
    // single-flight в вкладке + Web Locks между вкладками; внутри блокировки повторно проверяем,
    // не получили ли мы свежий токен от другой вкладки, пока ждали
    inflight ??= navigator.locks.request('tisi-refresh', async () => {
      if (accessToken && exp * 1000 - Date.now() > 60_000) return accessToken
      const res = await fetch(`${API}/auth/refresh`, { method: 'POST', credentials: 'include', headers: { 'X-Requested-With': 'tisi-web' } })
      if (!res.ok) { clear(); return null }
      const { access_token, expires_in } = await res.json()
      set(access_token, Math.floor(Date.now() / 1000) + expires_in)
      return access_token
    }).finally(() => { inflight = null })
    return inflight
  },
  onRefreshed: (fn: (t: string) => void) => (listeners.add(fn), () => listeners.delete(fn)),
  clear,
}
```

Фолбэк без Web Locks (Safari < 15.4 не поддерживается `browserslist`, поэтому фолбэк не нужен) — не реализуется.

### 11.3. Выход, смена организации, истечение

| Событие | Действия клиента |
|---|---|
| Выход (`POST /auth/logout`) | `tokenManager.clear()`; `queryClient.clear()`; `realtime.disconnect()`; `offlineDb.wipe(orgId, mid)` — **кроме** неотправленных черновиков медзаписей: если они есть, выход блокируется диалогом «N черновиков не отправлены — отправить / удалить» (FE-G3 vs FE-G2); `BroadcastChannel` → `logout`; переход на `/login` |
| Смена организации (`POST /auth/switch-organization`) | Новый токен; `queryClient.removeQueries({ queryKey: ['t'] })`; пересоздание сокета; сброс stores `organization`, `branch`, `permissions`, `features`; полная перезагрузка маршрута на `/`; другие вкладки получают `org-switched` и показывают «Организация изменена в другой вкладке — перезагрузить» |
| `session-expired` (refresh 401) | Модальное окно «Сессия истекла» с повторным входом **без потери текущей страницы**: несохранённая форма сохраняется в `sessionStorage` (кроме медданных — те уже в Dexie-черновиках) |
| Простой (`useIdle`, по умолчанию 30 мин, настройка организации) | Экран блокировки с вводом PIN/пароля (`POST /auth/reauth`); данные под оверлеем размыты; на общих ПК ресепшна рекомендуется 10 мин |
| `token_reuse_detected` | Сервер отозвал сессию → все вкладки получают 401 → `/login` с сообщением «Сессия прервана из соображений безопасности» |

## 12. Календарь: `CalendarAdapter`

FullCalendar Premium спрятан за адаптером (ADR-004 в system-architecture.md §14): модули зависят от интерфейса, а не от API библиотеки, — это делает возможной замену (Schedule-X / собственная реализация) без переписывания `modules/calendar`.

```ts
// modules/calendar/adapter/CalendarAdapter.ts
export interface CalendarResource { id: string; kind: 'doctor' | 'chair'; title: string; color?: string; businessHours: BusinessHours[] }
export interface CalendarEventVM {
  id: string; resourceIds: string[]; start: Date; end: Date;           // Date в UTC; отображение — в TZ филиала
  status: AppointmentStatus; title: string; masked: boolean; pending?: boolean; version: number
}
export interface CalendarAdapterProps {
  view: 'resourceDay' | 'resourceWeek' | 'timeline'
  date: string; timezone: string; slotMinutes: 5 | 10 | 15 | 30
  resources: CalendarResource[]; events: CalendarEventVM[]; backgrounds: CalendarBackground[] // перерывы, закрытия, вне смены
  readOnly: boolean
}
export interface CalendarAdapterEmits {
  (e: 'select-slot', p: { start: Date; end: Date; resourceId: string }): void
  (e: 'move', p: { id: string; start: Date; end: Date; resourceId: string; revert: () => void }): void
  (e: 'resize', p: { id: string; end: Date; revert: () => void }): void
  (e: 'open', id: string): void
  (e: 'range-change', p: { from: string; to: string }): void
}
// Реализация: FullCalendarAdapter.vue — единственный файл, импортирующий @fullcalendar/*
```

Правила: (1) время в FullCalendar задаётся с `timeZone` филиала через собственный плагин на `@date-fns/tz` (без luxon); (2) `revert()` вызывается при откате оптимистики (§8.4); (3) имя пациента в событии — только если `masked=false` (§9, `hide_other_doctors_patients`); (4) печать дня — отдельный компонент `CalendarPrintView`, не печать DOM FullCalendar.

## 13. Маршрутизация и guards

### 13.1. Метаданные маршрута

```ts
// router/meta.d.ts
import 'vue-router'
declare module 'vue-router' {
  interface RouteMeta {
    layout?: 'auth' | 'app' | 'focus' | 'blank'
    public?: boolean                           // доступно без входа (login, register, invite)
    guestOnly?: boolean                        // только для неаутентифицированных (login)
    requiresOrganization?: boolean             // по умолчанию true для layout 'app' | 'focus'
    permission?: PermissionCode | PermissionCode[]   // любое из (OR)
    permissionAll?: PermissionCode[]           // все (AND)
    feature?: FeatureCode                      // функция тарифа (FEATURE_NOT_IN_PLAN → экран апгрейда)
    allowWhenSuspended?: boolean               // доступно при подписке suspended (чтение, экспорт, оплата подписки)
    titleKey: string                           // i18n-ключ заголовка вкладки
    unsavedGuard?: boolean                     // предупреждать при уходе с несохранёнными изменениями
    offline?: 'available' | 'readonly' | 'unavailable'   // поведение без сети (§16)
  }
}
```

```ts
// modules/finance/routes.ts
export const financeRoutes: RouteRecordRaw[] = [{
  path: '/finance', component: () => import('./pages/FinanceShell.vue'), meta: { layout: 'app', titleKey: 'finance.title' },
  children: [
    { path: 'cash', name: 'finance-cash', component: () => import('./pages/CashShiftPage.vue'),
      meta: { permission: 'finance.cash_shift.manage', titleKey: 'finance.cash.title', offline: 'unavailable' } },
    { path: 'invoices/:id', name: 'invoice-details', component: () => import('./pages/InvoicePage.vue'), props: true,
      meta: { permission: 'finance.invoice.read', titleKey: 'finance.invoice.title', unsavedGuard: true } },
  ],
}]
```

### 13.2. Цепочка guards

Порядок фиксирован (`router/index.ts`), каждый guard — отдельный файл с unit-тестом:

```mermaid
flowchart LR
  N[navigation] --> A["auth<br/>сессия восстановлена?<br/>public / guestOnly"]
  A --> O["organization<br/>есть активное членство?<br/>org в токене = org маршрута"]
  O --> S["subscription<br/>suspended → только allowWhenSuspended"]
  S --> P["permission<br/>meta.permission / permissionAll"]
  P --> F["feature<br/>meta.feature в тарифе"]
  F --> U["unsaved<br/>(beforeRouteLeave/глобально)"]
  U --> OK[переход]
  A -->|нет| L[/login?redirect=/]
  O -->|нет членств| SO[/select-organization или «Нет доступа к клиникам»/]
  S -->|нет| SUB[/settings/subscription или экран «Подписка приостановлена»/]
  P -->|нет| F403[/403 с кодом права/]
  F -->|нет| UP[/экран «Доступно на тарифе …»/]
```

```ts
// router/guards/auth.ts
export const authGuard: NavigationGuardWithThis<undefined> = async (to) => {
  const session = useSessionStore()
  if (session.status === 'unknown') await session.restore()            // один раз за загрузку (bootstrap)
  if (to.meta.public) return to.meta.guestOnly && session.status === 'authenticated' ? { name: 'dashboard' } : true
  if (session.status !== 'authenticated') return { name: 'login', query: { redirect: to.fullPath } }
  return true
}

// router/guards/permission.ts
export const permissionGuard: NavigationGuardWithThis<undefined> = (to) => {
  const perms = usePermissionsStore()
  const any = ([] as PermissionCode[]).concat(to.meta.permission ?? [])
  const okAny = any.length === 0 || any.some((p) => perms.can(p))
  const okAll = (to.meta.permissionAll ?? []).every((p) => perms.can(p))
  return okAny && okAll ? true : { name: 'forbidden', query: { need: any[0] ?? to.meta.permissionAll?.[0], from: to.fullPath } }
}

// router/guards/feature.ts
export const featureGuard: NavigationGuardWithThis<undefined> = (to) => {
  if (!to.meta.feature) return true
  const f = useFeaturesStore()
  return f.has(to.meta.feature) ? true : { name: 'upgrade', query: { feature: to.meta.feature, from: to.fullPath } }
}

// router/guards/subscription.ts
export const subscriptionGuard: NavigationGuardWithThis<undefined> = (to) => {
  const f = useFeaturesStore()
  if (f.subscriptionStatus !== 'suspended' || to.meta.allowWhenSuspended || to.meta.public) return true
  return { name: 'subscription-suspended' }
}

// router/guards/unsaved.ts — глобальный: формы регистрируют грязное состояние через useUnsavedChanges()
export const unsavedGuard: NavigationGuardWithThis<undefined> = async (to, from) => {
  if (!from.meta.unsavedGuard || !unsavedRegistry.isDirty()) return true
  return (await confirmDialog({ titleKey: 'common.unsaved.title', messageKey: 'common.unsaved.message', danger: true })) ? true : false
}
```

UI-уровень: директивы `v-can="'finance.refund.create'"` и `v-feature="'crm'"` скрывают элементы; `useCan()`/`useFeature()` — для условной логики. Это **только UX**: каждая операция всё равно проверяется сервером (user-roles §1 п. 8). Пункты меню (`AppSidebar`) строятся из маршрутов модулей по `meta.permission`/`meta.feature` — один источник правды с guards; матрица видимости — user-roles §4.

Прямой переход на чужой ресурс (`/patients/<id другой организации>`) → сервер отвечает `404` (api-specification §1.4) → страница «Не найдено», без утверждения «нет прав».

## 14. Обработка ошибок и состояния экрана

### 14.1. Слои обработки ошибок

| Слой | Что ловит | Что делает |
|---|---|---|
| 1. Поле формы | `422 VALIDATION_ERROR` (`errors[].field`) | `setErrors()` VeeValidate по `field` (пути в snake_case маппятся на поля формы), сообщение — по `errors[].code` из `locales/*/validation.json`, иначе `message` сервера |
| 2. Composable сценария | Ожидаемые доменные коды: `APPOINTMENT_CONFLICT`, `VERSION_CONFLICT`, `STATE_CONFLICT`, `BUSINESS_RULE_VIOLATION` (`details.rule`), `IDEMPOTENCY_KEY_REUSED` | Специализированный UX: диалог конфликтов (SCR-212), VersionConflictDialog (SCR-1506), объяснение правила (`LAST_OWNER`, `SOD_VIOLATION`, `REFUND_EXCEEDS_PAYMENT`, `RECORD_LOCKED`) |
| 3. Глобальный обработчик мутаций/запросов | Всё, что не обработано выше (`meta.suppressGlobalErrorFor` исключает ожидаемые коды) | Toast по `code` (`locales/*/errors.json`) + `request_id` с кнопкой «Скопировать для поддержки» |
| 4. Специальные статусы | `401 UNAUTHENTICATED` (после неудачного refresh), `403 FORBIDDEN`, `403 FEATURE_NOT_IN_PLAN`, `403 SUBSCRIPTION_INACTIVE`, `423 LOCKED`, `429 RATE_LIMITED`, `503 MAINTENANCE`, `426` (устаревший клиент) | Сессия истекла; «Нет права `details.required_permission`» (без перехода со страницы); экран апгрейда; баннер подписки; «Подождите N с» по `Retry-After`; страница обслуживания с автоповтором; «Доступна новая версия — обновить» |
| 5. Сеть | `NetworkError`, таймауты | Запросы: показываем кэш + баннер офлайн; мутации: «Нет соединения, изменения не сохранены» (кроме офлайн-очереди черновиков) |
| 6. Ошибки рендера | `app.config.errorHandler`, `onErrorCaptured` в `AsyncState`/границах страниц | Компонент `ErrorState` в пределах блока (страница не падает целиком); Sentry с `request_id` последнего запроса |
| 7. Необработанные | `unhandledrejection`, `error` | Sentry; toast «Что-то пошло не так» не чаще 1 раза в 10 с |

```ts
// composables/useApiError.ts — нормализация ошибки в UX-действие (используется слоями 2–4)
export type ErrorAction =
  | { kind: 'field'; errors: Record<string, string> }
  | { kind: 'dialog'; component: 'VersionConflict' | 'AppointmentConflict' | 'BusinessRule'; props: Record<string, unknown> }
  | { kind: 'toast'; severity: 'error' | 'warn'; messageKey: string; params?: Record<string, unknown>; requestId?: string }
  | { kind: 'redirect'; to: RouteLocationRaw }
  | { kind: 'banner'; id: 'subscription' | 'maintenance' | 'offline' | 'update' }

export function toErrorAction(e: unknown): ErrorAction {
  if (e instanceof NetworkError) return { kind: 'banner', id: 'offline' }
  if (!(e instanceof ApiError)) return { kind: 'toast', severity: 'error', messageKey: 'errors.INTERNAL' }
  switch (e.code) {
    case 'VALIDATION_ERROR':     return { kind: 'field', errors: mapFieldErrors(e.fieldErrors) }
    case 'VERSION_CONFLICT':     return { kind: 'dialog', component: 'VersionConflict', props: { current: e.details.current } }
    case 'APPOINTMENT_CONFLICT': return { kind: 'dialog', component: 'AppointmentConflict', props: { conflicts: e.details.conflicts } }
    case 'BUSINESS_RULE_VIOLATION': return { kind: 'dialog', component: 'BusinessRule', props: { rule: e.details.rule } }
    case 'FEATURE_NOT_IN_PLAN':  return { kind: 'redirect', to: { name: 'upgrade', query: { feature: e.details.feature } } }
    case 'SUBSCRIPTION_INACTIVE':return { kind: 'banner', id: 'subscription' }
    case 'MAINTENANCE':          return { kind: 'banner', id: 'maintenance' }
    case 'RATE_LIMITED':         return { kind: 'toast', severity: 'warn', messageKey: 'errors.RATE_LIMITED', params: { seconds: e.details.retry_after ?? 60 } }
    default:                     return { kind: 'toast', severity: 'error', messageKey: `errors.${e.code}`, requestId: e.requestId }
  }
}
```

Сообщения: сначала локализованный текст по `code` из словаря клиента (единый стиль), затем `detail` сервера (уже локализован по `Accept-Language`) как подробность. Стектрейсы и технические тексты пользователю не показываются никогда.

### 14.2. Загрузка, пустые состояния, ошибки блока

Каждый блок данных оборачивается компонентом `AsyncState` из `@tisi/ui`, который принимает состояние запроса и рендерит один из слотов. Это исключает «пустой экран без объяснения».

```vue
<!-- modules/patients/pages/PatientsListPage.vue (фрагмент) -->
<AsyncState :query="patientsQuery" :is-empty="(d) => d.pages[0].data.length === 0">
  <template #loading><PatientTableSkeleton :rows="10" /></template>
  <template #empty>
    <EmptyState v-if="filters.isActive" icon="search-x" :title="t('patients.empty.filtered')" :action="{ label: t('common.resetFilters'), onClick: filters.reset }" />
    <EmptyState v-else illustration="patients" :title="t('patients.empty.first')" :description="t('patients.empty.hint')"
                :actions="[{ label: t('patients.create'), to: { name: 'patient-create' }, can: 'patients.patient.create' },
                           { label: t('patients.import'), to: { name: 'settings-import' }, can: 'org.import.run' }]" />
  </template>
  <template #error="{ error, retry }"><ErrorState :error="error" @retry="retry" /></template>
  <template #default="{ data }"><PatientTable :pages="data.pages" @open="openPatient" /></template>
</AsyncState>
```

| Состояние | Правило |
|---|---|
| Первичная загрузка | Скелетон в форме будущего контента (не спиннер на весь экран); появляется через 150 мс (не мигает на быстрых ответах) |
| Фоновое обновление (`isFetching && data`) | Данные остаются на экране; тонкий индикатор в заголовке блока |
| Смена фильтров/страницы | `placeholderData: keepPreviousData` + полупрозрачность таблицы; без «прыжков» высоты |
| Пусто, фильтры не заданы | Объяснение + первое действие (с учётом прав: кнопка «Создать» не показывается без права) |
| Пусто из-за фильтров | «Ничего не найдено» + «Сбросить фильтры» |
| Пусто из-за прав/тарифа | Отдельный текст: «Нет доступа к …» / «Доступно на тарифе Standard» (не «нет данных») |
| Ошибка блока | `ErrorState`: человекочитаемо + «Повторить» + `request_id`; остальные блоки страницы работают |
| Офлайн с кэшем | Данные + плашка «Показаны данные на 10:42, нет соединения» (§16) |
| Длинные операции (экспорт, импорт, PDF) | Сразу toast «Готовим файл…», прогресс по WS (`export.ready`, `import.progress`), результат — в центре уведомлений; пользователь может уйти со страницы |

## 15. Загрузка файлов

Протокол — api-specification §1.11, серверный конвейер — backend-architecture §16, system-architecture §6.5.

```ts
// composables/useFileUpload.ts
export interface UploadItem { localId: string; file: File; progress: number; status: 'hashing' | 'uploading' | 'processing' | 'ready' | 'infected' | 'error'; fileId?: string; error?: string }

export function useFileUpload(opts: { kind: FileKind; patientId?: string; maxParallel?: number }) {
  const items = ref<UploadItem[]>([])
  const qc = useQueryClient()
  const { t } = useI18n()

  async function uploadOne(item: UploadItem) {
    try {
      validateLocally(item.file, opts.kind)                    // белый список MIME + лимиты: изображение ≤ 25 МБ, PDF ≤ 50 МБ
      const file = await maybeConvertHeic(item.file)           // HEIC → JPEG в Web Worker (backend OQ-4), если сервер не поддерживает
      item.status = 'hashing'
      const sha256 = await sha256InWorker(file)                // Web Worker, потоково — не блокируем UI на 25 МБ
      const { file_id, upload_url, headers } = await filesApi.uploadUrl({ mime: file.type, size: file.size, sha256, kind: opts.kind })
      item.fileId = file_id; item.status = 'uploading'
      await putWithProgress(upload_url, file, headers, (p) => (item.progress = p))   // XHR: fetch не даёт upload progress
      item.status = 'processing'
      await filesApi.complete(file_id)                         // → антивирус + превью асинхронно
      // финальный статус придёт по WS (file.ready / file.infected) в комнату пациента; fallback — опрос 3 с × 20
      await waitForFileStatus(file_id, ['ready', 'infected']).then((s) => (item.status = s))
      if (opts.patientId) qc.invalidateQueries({ queryKey: patientKeys.files(opts.patientId) })
    } catch (e) {
      item.status = 'error'; item.error = toErrorAction(e).kind === 'toast' ? t('files.uploadFailed') : String(e)
    }
  }

  function add(files: FileList | File[]) {
    const added = [...files].map((f) => reactive<UploadItem>({ localId: crypto.randomUUID(), file: f, progress: 0, status: 'hashing' }))
    items.value.push(...added)
    return runWithConcurrency(added, opts.maxParallel ?? 3, uploadOne)
  }
  return { items, add, retry: (id: string) => uploadOne(items.value.find((i) => i.localId === id)!) }
}
```

Правила:

1. **Источники.** Drag-and-drop, выбор файла, **камера телефона** (`<input type="file" accept="image/*" capture="environment">`), вставка из буфера (`paste` скриншота). Привязка к пациенту, визиту и зубу (`ToothPicker`) — до загрузки, чтобы не терять контекст.
2. **Перед загрузкой** — сжатие фото с телефона > 4 000 px по длинной стороне до 4 000 px (JPEG q=0.9) в Web Worker (`OffscreenCanvas`); рентгеновские снимки **не** сжимаются (диагностическое качество).
3. **EXIF/GPS** удаляются на сервере (backend §16.2); клиент дополнительно не читает и не показывает геоданные.
4. **Офлайн:** загрузка файлов офлайн не ставится в очередь (размер, квоты IndexedDB на iOS); пользователь видит «Загрузка доступна при подключении».
5. **Квота:** `403 FEATURE_NOT_IN_PLAN` с `details.feature='storage'` → диалог о превышении хранилища тарифа (D-011: 20/50/100 ГБ) с предупреждением заранее при 90 % (из `features.limits.storage`).
6. **Просмотр:** превью — `thumbnail` через presigned GET (5 мин); полноразмерный просмотр в `FilePreview` (зум, поворот, яркость/контраст для снимков — CSS-фильтры, без изменения оригинала); каждое получение ссылки пишется в аудит сервером (`file.downloaded`).
7. **DICOM** (этап C) — отдельный просмотрщик (§2 не включает его в базовый бандл), загрузка multipart до 2 ГБ.

## 16. Офлайн-режим

### 16.1. Что работает без сети

Цель — не «полноценная офлайн-клиника», а **непрерывность приёма** при кратковременных обрывах (мобильный интернет, сбой Wi-Fi в клинике) — DR-7, FE-G3.

| Функция | Без сети | Механизм |
|---|---|---|
| Оболочка приложения (меню, страницы) | ✓ | Service Worker (Workbox precache), стратегия `StaleWhileRevalidate` для бандлов |
| Расписание на сегодня и завтра (своё — для врача; филиала — для администратора) | ✓ только чтение | Снимок в IndexedDB (`scheduleCache`), обновляется при каждом успешном запросе календаря и раз в 5 мин в фоне |
| Карточки пациентов, записанных на сегодня (демография, предупреждения/аллергии, последний визит) | ✓ только чтение | Prefetch вместе с расписанием; без медзаписей прошлых визитов и снимков |
| Черновик медзаписи текущего приёма | ✓ чтение и запись | Автосохранение в IndexedDB каждые 5 с + очередь синхронизации (§16.3) |
| Создание/перенос записей, оплаты, счета, подпись, фискализация | ✗ | Кнопки неактивны с подсказкой «Нужно подключение»; деньги и расписание требуют серверной проверки конфликтов и идемпотентности |
| Загрузка файлов | ✗ | §15, п. 4 |

`networkMode: 'offlineFirst'` + persister TanStack Query **не используется** для всего кэша (риск ПДн на устройстве): сохраняются только явно выбранные запросы (расписание дня, список пациентов дня) в собственную схему Dexie с шифрованием (§16.2).

### 16.2. IndexedDB (Dexie) и безопасность данных на устройстве

```ts
// services/offline/db.ts
export interface ScheduleSnapshot { key: string /* `${org}:${mid}:${branch}:${date}` */; org: string; mid: string; branchId: string; date: string;
                                    fetchedAt: number; payload: EncryptedBlob /* CalendarRange + PatientSummary[] */ }
export interface DraftRecord {
  clientDraftId: string;            // uuid снимка (DMP-12 client_draft_id) — новый на каждое сохранение
  recordId: string;                 // medical_records.id (черновик создаётся на сервере при открытии приёма, пока есть сеть)
  org: string; mid: string;
  baseVersion: number;              // версия, на которой основан снимок (DMP-12 base_version)
  content: EncryptedBlob;           // содержимое по шаблону
  updatedAt: number;
  syncState: 'pending' | 'syncing' | 'synced' | 'conflict' | 'failed';
  attempts: number; lastError?: string
}

class TisiOfflineDb extends Dexie {
  schedule!: Table<ScheduleSnapshot, string>
  drafts!: Table<DraftRecord, string>
  constructor() {
    super('tisi-offline')
    this.version(1).stores({
      schedule: 'key, [org+mid], fetchedAt',
      drafts: 'clientDraftId, recordId, [org+mid], syncState, updatedAt',
    })
  }
}
export const offlineDb = new TisiOfflineDb()
```

Безопасность:

1. **Шифрование содержимого** — AES-GCM 256 через WebCrypto. Ключ устройства генерируется как **неэкспортируемый** `CryptoKey` (`extractable: false`) и хранится в IndexedDB (объект `CryptoKey` сериализуется браузером без раскрытия материала). Это защищает от чтения файлов профиля браузера вне браузера, но не от XSS в контексте приложения (против XSS — CSP, SEC-051). Отдельный ключ на `org:mid`; при выходе ключ удаляется (данные становятся нечитаемыми — crypto-shredding на клиенте).
2. **Срок жизни** снимков расписания — 48 ч; черновиков — до успешной синхронизации + 24 ч (затем удаление).
3. **Общие ПК ресепшна**: настройка организации `offline_cache_enabled` (по умолчанию `true` для ролей `doctor`/`assistant`, `false` для `admin` на устройствах, помеченных «общий компьютер» при входе — чекбокс «Это общий компьютер» отключает офлайн-кэш и сокращает idle-таймаут).
4. Квоты: запрашиваем `navigator.storage.persist()` для врачей (чтобы браузер не вытеснил черновики); при `QuotaExceededError` — удаление снимков расписания, черновики не трогаем.

### 16.3. Черновики медзаписей: автосохранение и синхронизация

```mermaid
stateDiagram-v2
  [*] --> editing
  editing --> pending: изменение формы (debounce 5 с) → put в Dexie
  pending --> syncing: online && очередь свободна
  syncing --> synced: 200 (версия сервера = N+1)
  syncing --> pending: сеть/5xx (backoff 2,4,8…60 с)
  syncing --> conflict: 409 VERSION_CONFLICT (base_version < current, другой автор)
  syncing --> failed: 4xx (кроме 409/429) — например, RECORD_LOCKED (запись подписана)
  conflict --> editing: пользователь выбрал «мою»/«серверную»/слил вручную → новый снимок с base_version = current
  synced --> editing
  failed --> [*]: показан баннер, черновик доступен для копирования
```

```ts
// services/offline/syncEngine.ts
export async function syncDraft(d: DraftRecord) {
  await offlineDb.drafts.update(d.clientDraftId, { syncState: 'syncing' })
  try {
    const content = await decrypt(d.content, d.org, d.mid)
    const saved = await medicalRecordsApi.saveDraft(d.recordId, {
      client_draft_id: d.clientDraftId,           // повтор той же отправки → сервер вернёт тот же результат (UNIQUE, DMP-12)
      base_version: d.baseVersion,
      content,
    })
    await offlineDb.drafts.update(d.clientDraftId, { syncState: 'synced' })
    queryClient.setQueryData(medicalRecordKeys.detail(d.recordId), saved)
    await pruneOlderDrafts(d.recordId, d.clientDraftId)   // старые снимки этой записи больше не нужны
  } catch (e) {
    if (isApiError(e, 'VERSION_CONFLICT')) return offlineDb.drafts.update(d.clientDraftId, { syncState: 'conflict', lastError: 'VERSION_CONFLICT' })
    if (e instanceof NetworkError || (e instanceof ApiError && (e.status >= 500 || e.status === 429)))
      return offlineDb.drafts.update(d.clientDraftId, { syncState: 'pending', attempts: d.attempts + 1 })
    return offlineDb.drafts.update(d.clientDraftId, { syncState: 'failed', lastError: e instanceof ApiError ? e.code : 'UNKNOWN' })
  }
}
// Триггеры синхронизации: событие 'online', интервал 15 с при наличии pending, visibilitychange → visible, перед выходом.
// Синхронизация сериализована по recordId (Web Locks 'tisi-draft:{recordId}') — несколько вкладок не шлют снимки параллельно.
```

Разрешение конфликтов: `DraftConflictDialog` показывает diff по полям шаблона (моя версия / версия на сервере с автором и временем); варианты — «Оставить мою» (новый снимок с `base_version = current`), «Взять серверную», «Объединить» (по полям). Подписанную за это время запись (`RECORD_LOCKED`) изменить нельзя — предлагается «Создать исправление (amendment)» с текстом черновика (D-007). Индикатор `DraftSyncIndicator` в шапке приёма: «Сохранено на сервере 10:42» / «Сохранено на устройстве, ждёт сети» / «Конфликт».

## 17. Бюджеты производительности

Проверяются в CI (`size-limit`, Lighthouse CI на `preview`) и в проде (RUM `web-vitals` → OTel, p75 по устройствам). Эталонное устройство: Android среднего класса (Moto G Power / аналог, 4× CPU slowdown), сеть «Fast 4G» (Lighthouse).

| Метрика | `apps/web` | `apps/booking` | Как проверяем |
|---|---|---|---|
| JS начальной загрузки (gzip) — entry + vendor, без ленивых модулей | ≤ 250 КБ | ≤ 120 КБ (system-architecture §3.1) | `size-limit`, блокирует merge |
| JS ленивого модуля (чанк маршрута) | ≤ 150 КБ; календарь (FullCalendar Premium) ≤ 220 КБ | — | `size-limit` по чанкам |
| CSS (gzip) | ≤ 50 КБ | ≤ 20 КБ | `size-limit` |
| LCP (p75, RUM) | ≤ 2,5 с | ≤ 2,0 с | web-vitals |
| INP (p75) | ≤ 200 мс | ≤ 200 мс | web-vitals |
| CLS (p75) | ≤ 0,1 | ≤ 0,1 | web-vitals |
| Lighthouse Performance (mobile) | ≥ 80 на `/login`, `/`, `/calendar` | ≥ 90 | `@lhci/cli` |
| Календарь: день, 10 ресурсов, 150 записей | первый рендер ≤ 500 мс, перетаскивание ≥ 50 fps | — | Vitest browser mode + Performance API, Playwright trace |
| Список пациентов 10 000 строк (виртуализация) | прокрутка ≥ 50 fps, память ≤ 150 МБ | — | Playwright + `performance.memory` (Chromium) |
| Время до интерактивности после входа (TTI-подобная метрика «календарь готов») | ≤ 3 с на эталонном устройстве | — | Пользовательская метрика `app_ready_ms` |

Тактики: маршрутные чанки (`() => import()`), `echarts/core` с выборочными графиками, FullCalendar — только в чанке `calendar`, `tiptap` — только в `medical-records`/`settings/templates`, шрифт Inter self-hosted с `unicode-range` (кириллица + казахские буквы) и `font-display: swap`, иконки по одной (`lucide-vue-next`), `shallowRef` для больших массивов, `v-memo` в строках таблиц, prefetch чанка при наведении на пункт меню, `modulepreload` критических чанков. Запрещено: moment, lodash целиком, полифилы для неподдерживаемых браузеров.

## 18. Локализация (ru / kk / en)

```ts
// app/plugins/i18n.ts
import { createI18n } from 'vue-i18n'
import { IntlMessageFormat } from 'intl-messageformat'

export const SUPPORTED = ['ru', 'kk', 'en'] as const
export type Locale = (typeof SUPPORTED)[number]

export const i18n = createI18n({
  legacy: false,
  locale: 'ru', fallbackLocale: 'ru',            // D-010: ru по умолчанию; kk обязателен для МЦС (ДСМ-80)
  missingWarn: import.meta.env.DEV, fallbackWarn: false,
  messageCompiler: icuCompiler,                  // ICU: {count, plural, one {# зуб} few {# зуба} many {# зубов} other {# зуба}}
  datetimeFormats: Object.fromEntries(SUPPORTED.map((l) => [l, DATETIME_FORMATS])),
  numberFormats:   Object.fromEntries(SUPPORTED.map((l) => [l, { money: { style: 'currency', currency: 'KZT', currencyDisplay: 'narrowSymbol' } }])),
  messages: { ru: commonRu },                    // остальное — лениво
})

function icuCompiler(message: string | unknown, { locale, key, onError }: MessageCompilerContext) {
  if (typeof message !== 'string') return () => message
  const fmt = new IntlMessageFormat(message, locale, undefined, { ignoreTag: true })
  return (ctx: MessageContext) => fmt.format(ctx.values as Record<string, unknown>)
}

/** Ленивая загрузка: общие словари + словари модулей маршрута */
export async function loadLocale(locale: Locale, modules: string[]) {
  const loaders = [import(`../../locales/${locale}/common.json`), import(`../../locales/${locale}/errors.json`),
                   import(`../../locales/${locale}/validation.json`), import(`../../locales/${locale}/enums.json`),
                   ...modules.map((m) => import(`../../modules/${m}/locales/${locale}.json`))]
  const parts = await Promise.all(loaders)
  i18n.global.mergeLocaleMessage(locale, Object.assign({}, ...parts.map((p) => p.default)))
  i18n.global.locale.value = locale
  document.documentElement.lang = locale
}
```

| Правило | Описание |
|---|---|
| Выбор языка | Профиль пользователя (`users.locale`) → `Accept-Language` браузера → `ru`. Смена — меню пользователя (SCR-1504), сохраняется на сервере |
| Язык документов и сообщений пациенту | По `patients.preferred_locale` (D-010), не по языку интерфейса сотрудника: при генерации документа диалог предлагает язык пациента по умолчанию |
| Данные с переводами | i18n-поля API (`name: {ru, kk, en}`) отображаются через `localized(field)`: текущий язык → `ru` → первый непустой; редакторы (услуги, шаблоны) показывают вкладки ru/kk/en с индикатором незаполненных |
| Enum-значения | Статусы и типы (`appointments.status`, `medical_records.record_type` и т.д.) — словарь `enums.json`, ключи генерируются из `@tisi/contracts` (CI падает, если для значения enum нет перевода в ru и kk) |
| Ошибки | `errors.json` по `code` из `ERROR_CODES` (полнота проверяется тестом) |
| Даты, время, числа | `Intl` через `d()`/`n()` vue-i18n с локалью `kk-KZ`/`ru-KZ`/`en-GB`; время — всегда в TZ филиала (`useBranchTime`), формат 24 ч; деньги — `MoneyText` (строка из API → форматирование без `Number`, через `Intl.NumberFormat` с BigInt-целой частью) |
| Казахский | Шрифт с полным набором (Ә Ғ Қ Ң Ө Ұ Ү Һ І); плюрализация ICU `kk` (`one`/`other`); тексты длиннее русских на 10–20 % — компоненты проверяются скриншот-тестами kk |
| Линтер | `@intlify/vue-i18n/no-raw-text` в шаблонах, `no-missing-keys`, `no-unused-keys`; ключи — `module.screen.element` |
| Процесс перевода | Исходник — ru; kk и en — через TMS (Crowdin/Tolgee self-hosted — выбрать) с ревью носителем языка; в CI — отчёт полноты (kk = 100 % обязательно для релиза, en ≥ 95 %) |

## 19. Тестирование

Стратегия и пирамида — [../07-development/testing-strategy.md](../07-development/testing-strategy.md). Здесь — техническая настройка фронтенда.

| Уровень | Инструменты | Что покрываем | Цель покрытия / критерий |
|---|---|---|---|
| Unit (`domain/`, `utils/`) | Vitest (node) | Деньги (half-up, итоги планов), свободные окна, локальные конфликты, FDI-утилиты, применение событий формулы, `toErrorAction`, guards | 100 % строк для `finance`, `treatment-plans`, `calendar/domain`, `utils/money.ts` |
| Компонентные | Vitest (happy-dom) + Testing Library + MSW | Презентационные компоненты, формы (валидация Zod, 422 → поля), `AsyncState` слоты, директивы `v-can` | Все компоненты `@tisi/ui` и формы модулей |
| Browser mode | Vitest browser (Playwright provider, Chromium) | Календарь (`CalendarAdapter`, DnD, revert), зубная формула (SVG, клики по поверхностям), виртуализация | Сценарии из §17 с замером |
| Интеграционные страниц | Vitest + MSW + реальный QueryClient и Router | Страница целиком: загрузка → пусто → ошибка → оптимистика и откат, WS-событие → обновление кэша (мок Socket.IO) | Ключевые страницы каждого модуля этапа A |
| Контрактные | `api:check` (схема из бэкенда той же ревизии) + `responseValidation` в E2E | Дрейф OpenAPI | Блокирует merge |
| E2E | Playwright (Chromium, WebKit, Firefox; мобильные Pixel 7 / iPhone 14) против `preview`-стенда с сидом | Сквозные сценарии: вход/MFA/смена организации, запись пациента ≤ 30 с, приём с медзаписью и подписью, оплата/частичная/возврат, онлайн-запись, офлайн-черновик, две вкладки + refresh, конфликт версий | Smoke на каждый PR, полный набор — ночью и перед релизом |
| Доступность | `@axe-core/playwright` | Ключевые экраны (WCAG 2.2 AA) | 0 нарушений `serious`/`critical` |
| Визуальная регрессия | Playwright-снимки Storybook (ru, kk, светлая/тёмная) | `@tisi/ui`, календарь, формула | Ручное одобрение изменений снимков |
| Изоляция на клиенте | E2E | После выхода/смены организации в IndexedDB, кэше Query, `localStorage` нет данных прежней организации | Обязательный тест FE-G2 |

```ts
// vitest.workspace.ts
export default defineWorkspace([
  { extends: './vite.config.ts', test: { name: 'unit', environment: 'node', include: ['src/**/domain/**/*.spec.ts', 'src/utils/**/*.spec.ts', 'src/router/**/*.spec.ts'] } },
  { extends: './vite.config.ts', test: { name: 'dom', environment: 'happy-dom', setupFiles: ['./test/setup-dom.ts'], include: ['src/**/*.spec.ts'], exclude: ['src/**/domain/**', 'src/**/*.browser.spec.ts'] } },
  { extends: './vite.config.ts', test: { name: 'browser', include: ['src/**/*.browser.spec.ts'], browser: { enabled: true, provider: 'playwright', instances: [{ browser: 'chromium' }] } } },
])

// test/setup-dom.ts — MSW с типизированными обработчиками из OpenAPI
export const server = setupServer(...defaultHandlers)
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))   // неописанный запрос = ошибка теста
afterEach(() => { server.resetHandlers(); queryClient.clear() })
afterAll(() => server.close())
```

```ts
// e2e/offline-draft.spec.ts
test('черновик медзаписи переживает потерю сети и синхронизируется', async ({ page, context }) => {
  await loginAs(page, 'doctor@clinic-a.test')
  await page.goto('/visit/' + seed.appointments.todayFirst)
  await page.getByLabel('Жалобы').fill('Боль при накусывании 3.6')
  await context.setOffline(true)
  await page.getByLabel('Объективно').fill('Перкуссия 3.6 болезненна')
  await expect(page.getByTestId('draft-sync')).toHaveText(/ждёт сети/)
  await page.reload()                                                   // офлайн-перезагрузка: SW + IndexedDB
  await expect(page.getByLabel('Объективно')).toHaveValue('Перкуссия 3.6 болезненна')
  await context.setOffline(false)
  await expect(page.getByTestId('draft-sync')).toHaveText(/Сохранено на сервере/, { timeout: 20_000 })
  const rec = await api.as('doctor@clinic-a.test').get(`/medical-records/${seed.records.todayFirst}`)
  expect(rec.content.objective_status).toContain('Перкуссия 3.6')
})
```

## 20. Эталонные примеры кода

Примеры задают стиль; `api`-клиент (§7.2), guards (§13.2), composables сценариев (§6, §15) уже приведены выше.

### 20.1. Страница модуля

```vue
<!-- modules/patients/pages/PatientDetailsPage.vue -->
<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { usePatientQuery } from '../api/patients.queries'
import { useUpdatePatient } from '../api/patients.mutations'
import { usePatientForm } from '../composables/usePatientForm'
import PatientHeader from '../components/PatientHeader.vue'
import PatientForm from '../components/PatientForm.vue'
import { PatientAlertBanner } from '@/components/patient'
import { AsyncState } from '@tisi/ui'
import { useCan } from '@/composables/useCan'
import { useRealtimeRoom } from '@/composables/useRealtimeRoom'
import { usePatientEditPresence } from '../composables/usePatientEditPresence'

const props = defineProps<{ id: string }>()
const { t } = useI18n()
const router = useRouter()
const can = useCan()

const patientQuery = usePatientQuery(() => props.id)
useRealtimeRoom(() => ({ room: 'patient', patient_id: props.id }))
const presence = usePatientEditPresence(() => props.id)                 // «Карточку редактирует …» (system-architecture §9.5)

const canEdit = computed(() => can('patients.patient.update', { ownerEmployeeId: patientQuery.data.value?.primary_doctor_id }))
const form = usePatientForm(patientQuery.data)                           // VeeValidate + Zod из @tisi/contracts, dirty-трекинг
const update = useUpdatePatient()

async function save() {
  const result = await form.submit((values, version) => update.mutateAsync({ id: props.id, version, body: values }))
  if (result === 'saved') router.replace({ query: {} })                  // выйти из режима редактирования
}
</script>

<template>
  <AsyncState :query="patientQuery">
    <template #default="{ data: patient }">
      <PatientHeader :patient="patient" :editing-by="presence.lockedBy.value" />
      <PatientAlertBanner :alerts="patient.alerts" />
      <PatientForm
        v-model:values="form.values"
        :errors="form.errors"
        :readonly="!canEdit || !form.isEditing.value"
        :pending="update.isPending.value"
        @edit="form.startEditing(); presence.lock()"
        @cancel="form.reset(); presence.unlock()"
        @submit="save"
      />
    </template>
  </AsyncState>
</template>
```

### 20.2. Composable формы с версией и обработкой ошибок

```ts
// modules/patients/composables/usePatientForm.ts
import { useForm } from 'vee-validate'
import { toTypedSchema } from '@vee-validate/zod'
import { PatientUpdateSchema, type PatientUpdate } from '@tisi/contracts/patients'

export function usePatientForm(source: Ref<PatientView | undefined>) {
  const isEditing = ref(false)
  const { values, errors, setValues, setErrors, resetForm, meta, handleSubmit } = useForm<PatientUpdate>({
    validationSchema: toTypedSchema(PatientUpdateSchema),               // та же схема валидирует сервер (nestjs-zod)
  })
  const baseline = shallowRef<PatientView>()
  watch(source, (p) => { if (p && !meta.value.dirty) { baseline.value = p; setValues(toFormValues(p)) } }, { immediate: true })
  useUnsavedChanges(() => isEditing.value && meta.value.dirty)          // регистрирует unsavedGuard (§13.2) и beforeunload

  async function submit(run: (v: PatientUpdate, version: number) => Promise<PatientView>): Promise<'saved' | 'invalid' | 'conflict'> {
    let outcome: 'saved' | 'invalid' | 'conflict' = 'invalid'
    await handleSubmit(async (v) => {
      try {
        const saved = await run(diffAgainst(baseline.value!, v), baseline.value!.version)   // PATCH только изменённых полей
        baseline.value = saved; resetForm({ values: toFormValues(saved) }); isEditing.value = false; outcome = 'saved'
      } catch (e) {
        const action = toErrorAction(e)
        if (action.kind === 'field') { setErrors(action.errors); outcome = 'invalid'; return }
        if (isApiError(e, 'VERSION_CONFLICT')) {
          const choice = await openVersionConflictDialog({ mine: v, base: baseline.value!, current: e.details.current })
          if (choice === 'take-server') { baseline.value = e.details.current; resetForm({ values: toFormValues(e.details.current) }) }
          if (choice === 'overwrite') return submit(() => run(diffAgainst(baseline.value!, v), e.details.current.version))
          outcome = 'conflict'; return
        }
        throw e                                                           // глобальный обработчик (§14.1, слой 3)
      }
    })()
    return outcome
  }

  return { values, errors, isEditing, startEditing: () => (isEditing.value = true),
           reset: () => { resetForm({ values: toFormValues(baseline.value!) }); isEditing.value = false }, submit }
}
```

### 20.3. Query и mutation модуля

```ts
// modules/patients/api/patients.queries.ts
export function usePatientQuery(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => patientKeys.detail(toValue(id))),
    queryFn: ({ signal }) => patientsApi.get(toValue(id), signal),
    staleTime: 30_000,
    meta: { offline: 'today-patients' },                                // сохраняется в офлайн-снимок, если пациент записан на сегодня
  })
}

// modules/patients/api/patients.mutations.ts
export function useUpdatePatient() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, version, body }: { id: string; version: number; body: Partial<PatientUpdate> }) => patientsApi.update(id, version, body),
    onSuccess: (saved) => {
      qc.setQueryData(patientKeys.detail(saved.id), saved)
      qc.invalidateQueries({ queryKey: patientKeys.lists(), refetchType: 'none' })     // списки обновятся при следующем показе
    },
    meta: { suppressGlobalErrorFor: ['VALIDATION_ERROR', 'VERSION_CONFLICT'] },
  })
}
```

## 21. `apps/booking` — публичная онлайн-запись

| Аспект | Решение |
|---|---|
| Назначение | Пациент выбирает филиал → услугу → врача (или «любой») → слот → вводит ФИО и телефон → OTP (если включено) → заявка (system-architecture §6.6) |
| Стек | Vue 3 + vue-router + `@tisi/ui` (только нужные компоненты) + `openapi-fetch` для `/public/v1`; **без** Pinia (состояние мастера — `reactive` в composable), без TanStack Query (3–4 запроса, простой кэш слотов на 30 с), без Socket.IO, без PrimeVue DataTable/FullCalendar |
| Бюджет | ≤ 120 КБ JS gzip (§17), LCP ≤ 2,0 с на 4G |
| URL и ячейка | `book.tisi.kz/<slug>`; на этапах A–B — сразу `api.tisi.kz`; с появлением второй ячейки — `GET id.tisi.app/v1/orgs/by-slug/<slug>` → `api_base` (multi-tenancy §7.4) |
| Встраивание | Виджет-кнопка для сайта клиники (`<script src="https://book.tisi.kz/embed.js" data-slug="…">`) открывает iframe-модал; `postMessage` только с allowlist origin клиники из `online_booking_settings`; UTM-метки и `source` передаются в заявку |
| Языки | ru/kk/en, по умолчанию — `branches.locale` филиала, переключатель в шапке |
| Время | Слоты отображаются в TZ филиала с явной подписью «время Алматы (UTC+5)» |
| Защита | Turnstile-подобная проверка (self-hosted — SEC OQ-6), OTP 6 цифр (лимиты api-specification §1.10), `Idempotency-Key` на заявку (генерируется при открытии шага подтверждения и переиспользуется при повторе), удержание слота `holds` на 10 мин с таймером на экране |
| Согласия | Чекбоксы: обработка ПДн (обязателен, текст клиники), коммуникации по каналам (отдельно сервисные / маркетинговые, не отмечены по умолчанию — D-015) |
| Ошибки | Слот заняли, пока пациент вводил данные (`409 APPOINTMENT_CONFLICT`) → «Это время только что заняли» + 3 ближайших свободных слота; `429` → понятный текст с таймером |
| Аналитика | Только агрегированная, без внешних трекеров по умолчанию; подключение счётчиков клиники (Яндекс Метрика/GA) — настройка клиники с предупреждением о трансграничной передаче |
| Доступность | Мастер управляется клавиатурой, крупные зоны нажатия (≥ 44 px), контраст AA |

## 22. Открытые вопросы

| # | Вопрос | Влияние | Решение / владелец |
|---|---|---|---|
| FE-OQ-1 | `openapi-fetch` переотправляет `Request` после refresh: подтвердить на целевой версии, что тело запроса (JSON) повторно читаемо; иначе — хранить сериализованное тело в middleware | §7.2 | Vue-архитектор, спайк в мес. 1 |
| FE-OQ-2 | Шифрование офлайн-данных неэкспортируемым ключом не защищает от вредоносного кода в том же origin; нужно ли вообще кэшировать ПДн пациентов дня для роли `admin` на общих ПК — согласовать с ответственным за ИБ и юристом (данные на устройстве клиники — зона ответственности клиники-оператора?) | §16.2 | ИБ + юрист |
| FE-OQ-3 | HEIC с iPhone: конвертация на клиенте (`heic2any` ~ 1 МБ WASM в отдельном чанке) или на сервере (backend OQ-4) | §15, бюджет чанка | Совместно с backend |
| FE-OQ-4 | Поддержка CSP nonce/`style-src` без `'unsafe-inline'` в FullCalendar 6 и PrimeVue unstyled (SEC OQ-8) | Безопасность, ADR-004 | Спайк в мес. 1 |
| FE-OQ-5 | Нужно ли нативное мобильное приложение (Capacitor) для врача на этапе B ради push и камеры, или достаточно PWA + WebPush (iOS ≥ 16.4 поддерживает WebPush только для установленных PWA) | Каналы уведомлений, офлайн | Продукт + CTO после пилотов |
| FE-OQ-6 | TMS для переводов: Crowdin (облако, вне РК — тексты интерфейса не ПДн, допустимо) или Tolgee self-hosted | §18 | Vue-архитектор |
| FE-OQ-7 | Сканер штрихкодов на складе: `BarcodeDetector` отсутствует в Safari/Firefox — нужен WASM-фолбэк (zxing-wasm) в чанке `inventory` | Этап B | Vue-архитектор |
| FE-OQ-8 | Порог «общий компьютер» и idle-таймауты по ролям — согласовать с UX (04-design) и SEC | §11.3, §16.2 | UX + ИБ |

## 23. Предложения к модели данных

Используемые предложения из [backend-architecture.md](backend-architecture.md) §20: DMP-11 (`push_subscriptions` — WebPush), DMP-12 (`medical_record_versions.client_draft_id`, `base_version` — офлайн-черновики, §16.3), DMP-16 (`usage_counters` — предупреждение о квоте хранилища, §15), DMP-25 (`limits.ws_connections`).

Дополнительно (рекомендуется перенести в общий список):

| ID | Предложение | Обоснование |
|---|---|---|
| FE-P1 | `users.ui_preferences jsonb NOT NULL DEFAULT '{}'` (тема, плотность, вид календаря по умолчанию, шаг сетки) — без ПДн | Синхронизация настроек между устройствами врача; сейчас только `localStorage` (§10) |
| FE-P2 | `auth_sessions.device_kind text NULL CHECK (device_kind IN ('personal','shared'))` + `auth_sessions.offline_cache_allowed bool` | Флаг «Это общий компьютер» при входе (§16.2): сервер учитывает его в idle-таймауте и в выдаче данных для офлайн-снимка |
| FE-P3 | Эндпоинт `GET /me/offline-snapshot?branch_id&date` (одна выборка: расписание + краткие карточки пациентов дня, без медзаписей), право — `appointments.appointment.read` со scope; аудит `offline_snapshot.downloaded` | Офлайн-кэш §16.1 одним запросом и с явным аудитом выгрузки ПДн на устройство |
| FE-P4 | `GET /me/entitlements` возвращает `limits` (`storage_bytes_quota`, `storage_bytes_used`, `doctors_included`) из `platform.plans` + `usage_counters` | Предупреждения о квотах до ошибки 403 (§15 п. 5) |
| FE-P5 | В `PATCH /medical-records/{id}/draft` — поля `client_draft_id`, `base_version` в контракте `@tisi/contracts` и ответ `409 VERSION_CONFLICT` с `details.current` и `details.server_author` | Разрешение конфликтов офлайн-черновиков (§16.3), согласовано с DMP-12 |
