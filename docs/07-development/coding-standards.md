# Coding Standards — стандарты кода Tisi

> Версия 1.0 · 2026-12-07 · Владелец: CTO. Обязательны для всего кода в монорепозитории `tisi/` (D-004).
> Канонические источники, которым этот документ не противоречит: [decision-log](../decision-log.md) (D-002 – D-015), [backend-architecture](../05-architecture/backend-architecture.md), [frontend-architecture](../05-architecture/frontend-architecture.md), [database-design](../05-architecture/database-design.md), [multi-tenancy](../05-architecture/multi-tenancy.md), [api-specification](../05-architecture/api-specification.md), [security-requirements](../06-security/security-requirements.md). Здесь — **правила написания кода** и способ их автоматической проверки; архитектурные решения не дублируются, а даются ссылкой.
> Связанные: [testing-strategy.md](testing-strategy.md), [devops.md](devops.md), [deployment-strategy.md](deployment-strategy.md).

## 0. Как пользоваться документом

- Каждое правило имеет ID `CS-<раздел>.<номер>` (например, `CS-5.3`) — на него ссылаются в ревью («нарушает CS-5.3») и в правилах линтеров.
- Уровни: **MUST** — нарушение блокирует слияние (обычно проверяется автоматически); **SHOULD** — отклонение допустимо с комментарием в PR; **MAY** — рекомендация.
- Колонка «Проверка» показывает, чем правило принуждается: `tsc`, `eslint`, `semgrep`, `squawk`, архитектурный тест, ревью. Правило без автоматической проверки — кандидат на автоматизацию (см. «Открытые вопросы»).
- Если правило мешает — его меняют через PR в этот документ с одобрением CTO, а не игнорируют локально. `eslint-disable` без комментария с причиной и ссылкой на задачу запрещён (`eslint-comments/require-description`).

---

## 1. Монорепозиторий

### 1.1. Инструменты (D-003, D-004)

| Инструмент | Версия | Назначение |
|---|---|---|
| Node.js | 24 LTS (фиксируется в `.nvmrc` и `engines`) | Рантайм FE-сборки и BE |
| pnpm | 10.x (фиксируется `packageManager` в корневом `package.json`, Corepack) | Workspaces, строгая изоляция `node_modules` |
| Turborepo | 2.x | Граф задач, кэш (локальный + удалённый self-hosted в РК), `--affected` в CI |
| TypeScript | 5.9+ (одна версия на весь репозиторий через `catalog:`) | |
| Changesets | — (не используется) | Пакеты не публикуются; версионируется продукт целиком (deployment-strategy §2) |

### 1.2. Структура

```
tisi/
  apps/
    web/                     — Vue 3 SPA кабинета (@tisi/web)
    booking/                 — публичная онлайн-запись (@tisi/booking)
    api/                     — NestJS: entrypoints api / worker / scheduler (@tisi/api)
  packages/
    contracts/               — Zod-схемы, enum статусов, ERROR_CODES, PERMISSIONS, FEATURES, имена очередей и событий (@tisi/contracts)
    ui/                      — дизайн-система: PT-пресет PrimeVue, токены Tailwind, базовые компоненты (@tisi/ui)
    config/                  — eslint, tsconfig, prettier, browserslist, semgrep-правила (@tisi/config)
    test-utils/              — фабрики тестовых данных, генератор синтетики, хелперы Testcontainers (@tisi/test-utils)
  infra/
    docker/                  — Dockerfile-ы (api, web, booking)
    compose/                 — compose.local.yml, compose.prod.yml (этап A)
    k8s/                     — Helm-чарт / Kustomize (этап B)
    terraform/               — модули ячейки (devops.md §4)
    ansible/                 — роли ВМ: PostgreSQL/Patroni, Redis, бастион, наблюдаемость
  docs/                      — документация (эта папка)
  .github/                   — workflows, CODEOWNERS, шаблоны PR/issue
  .semgrep/                  — собственные правила SAST (SEC-105, multi-tenancy §9.6)
  turbo.json  pnpm-workspace.yaml  package.json  .nvmrc  .editorconfig  .gitleaks.toml  renovate.json
```

Пакет `packages/test-utils` — дополнение к D-004 (не меняет его смысл: тестовая инфраструктура не должна жить в `apps/api`, потому что ею пользуются и FE-интеграционные тесты, и генератор данных staging). Внесено в «Открытые вопросы» для фиксации в decision-log.

### 1.3. Правила зависимостей между пакетами

| ID | Правило | Уровень | Проверка |
|---|---|---|---|
| CS-1.1 | `apps/*` могут зависеть от `packages/*`; `packages/*` никогда не зависят от `apps/*` | MUST | `eslint-plugin-boundaries` + `dependency-cruiser` |
| CS-1.2 | `packages/contracts` не зависит ни от Vue, ни от Nest, ни от Prisma — только `zod`, `libphonenumber-js`, `decimal.js` (тип) | MUST | `dependency-cruiser` (`forbidden` по имени пакета) |
| CS-1.3 | `apps/web` и `apps/booking` не импортируют друг друга; общий код — только через `packages/ui` / `packages/contracts` | MUST | boundaries |
| CS-1.4 | Внутренние пакеты подключаются как `"@tisi/contracts": "workspace:*"`; версии внешних зависимостей — через `catalog:` в `pnpm-workspace.yaml` (одна версия Vue, Zod, TypeScript на репозиторий) | MUST | `syncpack lint` в CI |
| CS-1.5 | Новая внешняя зависимость — с обоснованием в PR (размер для FE — `bundlephobia`/`size-limit`, лицензия, активность поддержки, альтернатива). Запрещены лицензии GPL/AGPL в рантайм-зависимостях (SaaS-распространение) | MUST | `license-checker` в CI + ревью |
| CS-1.6 | Запрещены: `moment`, `lodash` целиком (только `lodash-es/<fn>` при крайней необходимости), `axios` (используем `openapi-fetch`/`undici`), `class-validator`/`class-transformer` (используем Zod), `typeorm` | MUST | `eslint no-restricted-imports` |
| CS-1.7 | Lock-файл обязателен, установка — `pnpm install --frozen-lockfile` (SEC-104) | MUST | CI |

```yaml
# pnpm-workspace.yaml
packages:
  - apps/*
  - packages/*
catalog:
  typescript: 5.9.3
  zod: 4.1.12
  vue: 3.5.22
  vitest: 3.2.4
  '@nestjs/core': 11.1.6
  prisma: 7.0.0
  decimal.js: 10.6.0
onlyBuiltDependencies: [prisma, '@prisma/engines', esbuild]   # postinstall-скрипты разрешены только этим пакетам
```

```jsonc
// turbo.json
{
  "$schema": "https://turbo.build/schema.json",
  "globalDependencies": [".nvmrc", "pnpm-lock.yaml", "packages/config/**"],
  "tasks": {
    "build":      { "dependsOn": ["^build"], "outputs": ["dist/**"] },
    "typecheck":  { "dependsOn": ["^build"] },
    "lint":       { "dependsOn": ["^build"] },
    "test:unit":  { "dependsOn": ["^build"], "outputs": ["coverage/**"] },
    "test:int":   { "dependsOn": ["^build"], "cache": false },            // Testcontainers: не кэшируем
    "api:check":  { "dependsOn": ["@tisi/api#build"] },                   // frontend-architecture §3
    "openapi:emit": { "dependsOn": ["build"], "outputs": ["openapi.json"] },
    "dev":        { "cache": false, "persistent": true }
  }
}
```

### 1.4. Корневые скрипты

| Скрипт | Что делает |
|---|---|
| `pnpm dev` | `turbo dev --filter=@tisi/web --filter=@tisi/api` (инфраструктура — `pnpm infra:up` = `docker compose -f infra/compose/compose.local.yml up -d`) |
| `pnpm dev:api` / `dev:worker` / `dev:scheduler` | Процессы бэкенда на хосте (system-architecture §11.2) |
| `pnpm check` | `turbo lint typecheck test:unit --affected` — то, что обязан пройти коммит перед push |
| `pnpm db:migrate` / `db:new <name>` / `db:seed` | Миграции (§7) и синтетические сиды (SEC-113) |
| `pnpm api:generate` | Регенерация `apps/web/src/api/generated/schema.d.ts` |
| `pnpm i18n:check` | Полнота ключей ru/kk/en (NFR-070) |

---

## 2. Именование

| Объект | Правило | Пример | Проверка |
|---|---|---|---|
| Файлы TS/Vue (не компоненты) | `kebab-case`, суффикс роли через точку | `create-appointment.service.ts`, `appointments.repository.ts`, `money.spec.ts` | `eslint-plugin-unicorn/filename-case` |
| Vue-компоненты | `PascalCase.vue`, минимум два слова (кроме `App.vue`) | `PatientAlertBanner.vue` | `vue/multi-word-component-names` |
| Composables | `useXxx.ts`, экспорт одной функции с тем же именем | `useBranchTime.ts` | ревью |
| Pinia-хранилища | `useXxxStore`, файл `xxx.ts` в `stores/` | `useSessionStore` | ревью |
| Классы, типы, интерфейсы | `PascalCase`, без префикса `I` | `AppointmentRow`, `TenantTx` | `@typescript-eslint/naming-convention` |
| Переменные, функции | `camelCase`; булевы — `is/has/can/should` | `isActive`, `canSign` | naming-convention |
| Константы модуля | `SCREAMING_SNAKE_CASE` только для настоящих констант-литералов | `MAX_SLOT_MINUTES` | naming-convention |
| Enum-подобные значения | Не TS `enum`, а `as const`-объекты/массивы + производный тип; значения — `snake_case` строки, совпадающие с `CHECK` в БД (D-006) | `export const APPOINTMENT_STATUSES = ['scheduled', …] as const` | `no-restricted-syntax: TSEnumDeclaration` |
| Таблицы, колонки, индексы, ограничения | По database-design §1.4: таблицы `snake_case` во множественном числе, `ix_/ux_/ex_/ck_/fk_<table>__<cols>` | `ux_invoices__org_number` | squawk + ревью |
| JSON-поля API | `snake_case` (как в БД и api-specification) | `start_at`, `doctor_id` | Zod-схемы в contracts |
| URL | kebab-case, ресурсы во множественном числе, действия — `POST /{id}/<verb>` (api-specification §1.16) | `/treatment-plans/{id}/accept` | oasdiff-правило `x-path-style` |
| Доменные события | `<aggregate>.<past_tense_verb>` | `appointment.created`, `payment.reversed`, `medical_record.signed` | реестр в `@tisi/contracts/events` |
| Очереди BullMQ | kebab-case, только из реестра system-architecture §8.2 | `messages-whatsapp`, `pdf-render` | `queues.spec.ts` |
| Права | `module.resource.action[:scope]` (D-008) | `finance.payment.refund` | `@tisi/contracts/permissions` + архитектурный тест |
| Коды ошибок | `SCREAMING_SNAKE_CASE` (api-specification §1.7) | `APPOINTMENT_CONFLICT` | `ERROR_CODES` |
| Ключи i18n | `module.screen.element[.state]` (frontend-architecture §18) | `calendar.toolbar.today`, `patients.card.alerts.allergy` | `@intlify/vue-i18n/key-format-style` |
| Переменные окружения | `SCREAMING_SNAKE_CASE`, префикс по подсистеме | `DATABASE_URL`, `S3_BUCKET_FILES`, `OTEL_EXPORTER_OTLP_ENDPOINT` | `EnvSchema` (backend §14) |
| Ключи Redis | Только через `CacheKeys`: `tisi:{cell}:<kind>:{org_id}:…` (backend §12) | `tisi:kz1:slots:{org}:{branch}:{date}` | `no-restricted-syntax` на строковые литералы `tisi:` |
| Метрики | `snake_case`, суффикс единицы (`_seconds`, `_bytes`, `_total`) | `outbox_lag_seconds`, `bullmq_failed_total` | ревью |
| Ветки git | `<type>/<ticket>-<slug>` | `feat/CAL-123-drag-resize` | хук `validate-branch-name` |

**Язык.** Идентификаторы, комментарии к коду, сообщения коммитов — **на английском** (D-000); пользовательские тексты — только через i18n (§6.6); документация в `docs/` — на русском. Медицинские термины в коде — английские, принятые в домене (`caries`, `pulpitis`, `periodontal_pocket`), с FDI-нумерацией зубов (`11`…`48`, `51`…`85`).

---

## 3. TypeScript

### 3.1. Базовый `tsconfig`

```jsonc
// packages/config/tsconfig/base.json
{
  "compilerOptions": {
    "target": "ES2023",
    "lib": ["ES2023"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,                              // strictNullChecks, noImplicitAny, strictFunctionTypes …
    "noUncheckedIndexedAccess": true,            // arr[i] имеет тип T | undefined
    "exactOptionalPropertyTypes": true,          // { a?: string } ≠ { a: string | undefined }
    "noImplicitOverride": true,
    "noImplicitReturns": true,
    "noFallthroughCasesInSwitch": true,
    "noPropertyAccessFromIndexSignature": true,
    "useUnknownInCatchVariables": true,
    "verbatimModuleSyntax": true,                // import type обязателен для типов
    "isolatedModules": true,
    "forceConsistentCasingInFileNames": true,
    "skipLibCheck": true,
    "declaration": true,
    "sourceMap": true
  }
}
```

`apps/api/tsconfig.json` расширяет базовый с `"experimentalDecorators": true, "emitDecoratorMetadata": true` (требование Nest); `apps/web` — `"module": "ESNext", "moduleResolution": "Bundler", "lib": ["ES2023", "DOM", "DOM.Iterable"], "jsx": "preserve"` и проверяется `vue-tsc --noEmit`.

### 3.2. Правила

| ID | Правило | Уровень | Проверка |
|---|---|---|---|
| CS-3.1 | `any` запрещён (явный и неявный). Для внешних данных — `unknown` + Zod-парсинг | MUST | `@typescript-eslint/no-explicit-any`, `no-unsafe-*` |
| CS-3.2 | Не использовать non-null assertion `!` кроме тестов и мест с доказанной инвариантой + комментарий | MUST | `@typescript-eslint/no-non-null-assertion` (warn → error в `domain/`) |
| CS-3.3 | `as`-приведения только к `const` или через функции-гарды; двойное `as unknown as T` — только в адаптерах сторонних библиотек с комментарием | MUST | `@typescript-eslint/consistent-type-assertions` (`objectLiteralTypeAssertions: never`) |
| CS-3.4 | Исчерпывающие `switch` по union-типам с `assertNever(x)` в `default` | MUST | `@typescript-eslint/switch-exhaustiveness-check` |
| CS-3.5 | Идентификаторы сущностей — брендированные типы: `type PatientId = Brand<string, 'PatientId'>`; функции принимают `PatientId`, а не `string` | SHOULD (MUST в `domain/`) | ревью |
| CS-3.6 | Деньги — никогда `number`: на BE `Prisma.Decimal`/`Decimal`, на FE — `string` из API и `big.js` для арифметики (§8) | MUST | semgrep `money-as-number` |
| CS-3.7 | Даты — `Date` только как момент времени в UTC; локальные даты — `LocalDate` (строка `YYYY-MM-DD`); «сейчас» — только через `Clock` (§8) | MUST | `no-restricted-syntax: NewExpression[callee.name='Date'][arguments.length=0]` в `domain/` и `application/` |
| CS-3.8 | Функции, возвращающие Promise, всегда `await`-ятся или явно `void`-ятся | MUST | `@typescript-eslint/no-floating-promises`, `no-misused-promises` |
| CS-3.9 | Публичный API модуля (экспорт из `public/index.ts`, `modules/*/index.ts` на FE) — с явными типами возврата | MUST | `@typescript-eslint/explicit-module-boundary-types` для этих файлов |
| CS-3.10 | Типы ответа API на FE — только из сгенерированной схемы `Schema<'Patient'>`; ручное описание DTO на фронтенде запрещено | MUST | `api:check` + ревью |
| CS-3.11 | Мутация входных параметров запрещена; доменные объекты — `readonly`-поля, изменение через методы агрегата, возвращающие новые значения или события | SHOULD | `@typescript-eslint/prefer-readonly`, ревью |
| CS-3.12 | Исключения — только наследники `DomainError` (BE) / `ApiError` (FE) или ошибки инфраструктуры; бросать строки и голые объекты запрещено | MUST | `@typescript-eslint/only-throw-error` |
| CS-3.13 | Длина функции ≤ 60 строк, цикломатическая сложность ≤ 12, вложенность ≤ 4 | SHOULD | `complexity`, `max-depth`, `max-lines-per-function` (warn) |

```ts
// packages/contracts/src/common/brand.ts
declare const brand: unique symbol;
export type Brand<T, B extends string> = T & { readonly [brand]: B };
export const asId = <B extends string>(s: string) => s as Brand<string, B>;   // только после Uuid.parse()

// packages/contracts/src/common/assert-never.ts
export function assertNever(x: never, msg = 'unexpected value'): never {
  throw new Error(`${msg}: ${JSON.stringify(x)}`);
}
```

---

## 4. Линтеры и форматирование

### 4.1. ESLint (flat config)

```js
// packages/config/eslint/base.js
import tseslint from 'typescript-eslint';
import importX from 'eslint-plugin-import-x';
import unicorn from 'eslint-plugin-unicorn';
import boundaries from 'eslint-plugin-boundaries';
import eslintComments from '@eslint-community/eslint-plugin-eslint-comments';

export default tseslint.config(
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: { parserOptions: { projectService: true } },
    plugins: { 'import-x': importX, unicorn, boundaries, 'eslint-comments': eslintComments },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/naming-convention': ['error',
        { selector: 'typeLike', format: ['PascalCase'] },
        { selector: 'interface', format: ['PascalCase'], custom: { regex: '^I[A-Z]', match: false } },
        { selector: 'variable', types: ['boolean'], format: ['camelCase', 'UPPER_CASE'], prefix: ['is', 'has', 'can', 'should', 'was', 'IS_', 'HAS_'] }],
      'no-restricted-syntax': ['error',
        { selector: 'TSEnumDeclaration', message: 'Use `as const` arrays from @tisi/contracts (D-006)' },
        { selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']", message: 'Use crypto.randomUUID/randomBytes (SEC-105)' },
        { selector: "Literal[value=/^tisi:/]", message: 'Redis keys only via CacheKeys (backend §12)' }],
      'no-restricted-imports': ['error', { paths: [
        { name: 'moment', message: 'Use date-fns (D-003)' },
        { name: 'lodash', message: 'Import single function from lodash-es or write it' },
        { name: 'axios', message: 'Use openapi-fetch (web) / undici (api)' },
        { name: 'class-validator', message: 'Use Zod schemas from @tisi/contracts' },
      ] }],
      'import-x/no-cycle': ['error', { maxDepth: 5 }],
      'import-x/order': ['error', { 'newlines-between': 'always', alphabetize: { order: 'asc' },
        groups: ['builtin', 'external', 'internal', ['parent', 'sibling', 'index'], 'type'] }],
      'unicorn/filename-case': ['error', { cases: { kebabCase: true, pascalCase: true } }],
      'eslint-comments/require-description': 'error',
      'eslint-comments/no-unlimited-disable': 'error',
      complexity: ['warn', 12],
      'max-depth': ['warn', 4],
      'no-console': 'error',                                   // только logger (§11)
    },
  },
);
```

```js
// apps/api/eslint.config.js (дополнения)
import base from '@tisi/config/eslint/base';
import apiBoundaries from '@tisi/config/eslint/boundaries';      // backend-architecture §3.3
export default [...base, apiBoundaries, {
  files: ['src/modules/*/domain/**/*.ts'],
  rules: {
    'no-restricted-imports': ['error', { patterns: [
      { group: ['@nestjs/*', '@prisma/*', 'ioredis', 'bullmq', 'undici'], message: 'Domain layer is pure TS (backend §4)' }] }],
    'no-restricted-syntax': ['error',
      { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: 'Inject Clock' },
      { selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']", message: 'Inject Clock' }],
  },
}, {
  files: ['src/modules/**/*.ts'],
  ignores: ['src/modules/*/infrastructure/**', 'src/core/database/**'],
  rules: {
    'no-restricted-imports': ['error', { paths: [{ name: '@prisma/client', message: 'Prisma only in infrastructure/ (backend §4)' }] }],
  },
}];
```

```js
// apps/web/eslint.config.js (дополнения)
import vue from 'eslint-plugin-vue';
import vueI18n from '@intlify/eslint-plugin-vue-i18n';
import vuejsA11y from 'eslint-plugin-vuejs-accessibility';
export default [...base, ...vue.configs['flat/recommended'], ...vuejsA11y.configs['flat/recommended'], {
  plugins: { '@intlify/vue-i18n': vueI18n },
  rules: {
    'vue/component-api-style': ['error', ['script-setup']],
    'vue/block-lang': ['error', { script: { lang: 'ts' } }],
    'vue/define-macros-order': ['error', { order: ['defineOptions', 'defineProps', 'defineEmits', 'defineModel', 'defineSlots'] }],
    'vue/no-v-html': 'error',                                  // SEC: XSS (security-requirements §5)
    'vue/require-typed-ref': 'error',
    'vue/no-unused-refs': 'error',
    'vue/prefer-use-template-ref': 'error',
    '@intlify/vue-i18n/no-raw-text': ['error', { ignorePattern: '^[-#:()&+×/°′″%.,\\s\\d]+$' }],
    '@intlify/vue-i18n/no-missing-keys': 'error',
    '@intlify/vue-i18n/no-unused-keys': ['warn', { extensions: ['.ts', '.vue'] }],
    '@intlify/vue-i18n/key-format-style': ['error', 'camelCase', { splitByDots: true }],
  },
}];
```

### 4.2. Prettier, EditorConfig, хуки

```jsonc
// packages/config/prettier/index.json
{ "printWidth": 120, "singleQuote": true, "semi": true, "trailingComma": "all", "arrowParens": "always",
  "endOfLine": "lf", "plugins": ["prettier-plugin-tailwindcss"], "tailwindFunctions": ["cva", "cn"] }
```

- Prettier отвечает только за форматирование; стилистические правила ESLint, конфликтующие с Prettier, отключены (`eslint-config-prettier`).
- SQL-миграции форматируются `sql-formatter` (диалект `postgresql`, ключевые слова — UPPER) через lint-staged; ручная выравнивающая вёрстка (как в примерах database-design) допускается — форматтер запускается только на новых файлах.
- `lefthook.yml`: `pre-commit` — `prettier --check` и `eslint --cache` по изменённым файлам, `gitleaks protect --staged` (SEC-077); `commit-msg` — `commitlint` (§13.3); `pre-push` — `pnpm check`. Хуки — удобство; CI повторяет все проверки, обойти хук `--no-verify` можно, обойти CI — нет.

---

## 5. Backend: NestJS (`apps/api`)

Архитектура — [backend-architecture.md](../05-architecture/backend-architecture.md) (модульный монолит D-002, ADR-001). Ниже — правила, которые проверяются на ревью и линтерами.

### 5.1. Модули и слои

| ID | Правило | Уровень | Проверка |
|---|---|---|---|
| CS-5.1 | Структура бизнес-модуля — строго `api/ application/ domain/ infrastructure/ events/ public/` (backend §2.1). Новая папка верхнего уровня в модуле — через ревью архитектора | MUST | архитектурный тест `module-layout.spec.ts` |
| CS-5.2 | Модуль экспортирует наружу только `public/index.ts` (`*PublicService`, типы, события). Импорт `modules/<other>/(api|application|domain|infrastructure)` запрещён | MUST | `eslint-plugin-boundaries` (backend §3.3) |
| CS-5.3 | Модуль пишет только в свои таблицы (`owned-tables.json`); чтение чужих — через `PublicService`, read-модель или `@CrossModuleRead` (backend §3.4) | MUST | dependency-cruiser + архитектурный тест |
| CS-5.4 | Controller: валидация DTO, `If-Match`, вызов **одного** application-сервиса, маппинг ответа. Никакой бизнес-логики, Prisma и нескольких сервисов | MUST | semgrep `controller-calls-many-services`, ревью |
| CS-5.5 | Application-сервис = один сценарий (use case) = один публичный метод `execute(cmd)`; имя — глагол + сущность (`CreateAppointmentService`) | SHOULD | ревью |
| CS-5.6 | Domain — чистый TS: без `@nestjs/*`, `@prisma/*`, сетевых клиентов, `Date.now()`; бизнес-инварианты и машины состояний живут только здесь | MUST | eslint (§4.1) |
| CS-5.7 | Repository: Prisma/SQL, маппинг row ↔ domain, перевод ошибок PG в доменные (`PgErrorMapper`). Решений бизнес-логики в репозитории нет | MUST | ревью |
| CS-5.8 | Циклы между модулями запрещены; связь «в обратную сторону» — только доменным событием | MUST | `import-x/no-cycle`, dependency-cruiser |

### 5.2. DTO и валидация

| ID | Правило | Уровень |
|---|---|---|
| CS-5.9 | Источник схемы — **только** `@tisi/contracts` (Zod 4). В Nest DTO создаётся `createZodDto(Schema)`; дублировать схему классом запрещено | MUST |
| CS-5.10 | Каждый маршрут объявляет схему ответа `@ZodResponse(Schema)`; в ответ попадает только описанное в контракте (защита от утечки `iin` и т.п., backend §9) | MUST |
| CS-5.11 | `organization_id` никогда не принимается от клиента: пайп удаляет поле и логирует попытку (api-specification §1.4). Организация — только из CLS-контекста | MUST |
| CS-5.12 | Общие примитивы — `Uuid`, `IsoDateTime`, `LocalDate`, `Money`, `PhoneE164`, `Iin`, `I18nText` из `contracts/common`; свой regex для телефона/денег в модуле — запрещён | MUST |
| CS-5.13 | Ошибки валидации отдаются `422 VALIDATION_ERROR` с `errors[].field/code`; коды ошибок полей (`invalid_phone`, `required`, `too_long`) — из `contracts/validation-codes.ts`, у каждого есть перевод ru/kk/en | MUST |
| CS-5.14 | Схемы, меняющие публичный контракт, проходят oasdiff (NFR-082): удаление/переименование поля, сужение типа, новое обязательное поле запроса = breaking → `/v2` или expand-подход (новое поле + deprecated старое) | MUST |

```ts
// packages/contracts/src/appointments/create-appointment.ts
export const CreateAppointmentBody = z.object({
  branch_id: Uuid,
  patient_id: Uuid.nullable(),
  doctor_id: Uuid,
  chair_id: Uuid.nullable(),
  start_at: IsoDateTime,                 // обязательна зона (+05:00 / Z)
  end_at: IsoDateTime,
  service_ids: z.array(Uuid).max(20).default([]),
  comment: z.string().trim().max(2000).optional(),
}).refine((b) => new Date(b.end_at) > new Date(b.start_at), { path: ['end_at'], message: 'end_before_start' });
export type CreateAppointmentBody = z.infer<typeof CreateAppointmentBody>;

// apps/api/src/modules/appointments/api/dto.ts
export class CreateAppointmentDto extends createZodDto(CreateAppointmentBody) {}
```

### 5.3. Контекст арендатора и RLS (D-005, SEC-032 – SEC-043)

| ID | Правило | Уровень | Проверка |
|---|---|---|---|
| CS-5.15 | Любой доступ к арендным таблицам — **только** внутри `TenantTx.run(orgId, fn)` (backend §7.4); `TenantTx.db` вне транзакции бросает исключение (fail-closed) | MUST | Prisma-расширение падает в dev/test (backend §7.5) |
| CS-5.16 | Контекст устанавливается только `set_config(..., true)` / `SET LOCAL` (transaction-local) — обязательное условие PgBouncer transaction mode. `SET` без `LOCAL` запрещён | MUST | semgrep `pg-session-set` |
| CS-5.17 | **Никогда не обходить RLS.** Запрещено: подключение приложения под `tisi_owner`, роли с `BYPASSRLS`, `SECURITY DEFINER`-функции без ревью `@security`, `SET row_security = off`, импорт базового `PrismaClient` в модулях. Кросс-арендная работа (cron) — только через утверждённые функции `app_private.*` (DMP-38), которые **находят** работу, а обработка — снова в арендной транзакции (backend §11.3) | MUST | semgrep `.semgrep/tenancy.yml` (multi-tenancy §9.6), CODEOWNERS |
| CS-5.18 | Смена организации внутри транзакции запрещена (`tenant switch inside transaction`); одна задача BullMQ = одна организация (`JobEnvelope.organizationId`) | MUST | runtime-проверка + тест |
| CS-5.19 | Объект чужой организации → `404 NOT_FOUND`, не `403` (api-specification §1.4). Сообщение не раскрывает id и признаки существования | MUST | tenancy-suite (SEC-041) |
| CS-5.20 | Новая арендная таблица — в одной миграции с `organization_id NOT NULL`, `UNIQUE (organization_id, id)`, составными FK, `ENABLE`+`FORCE RLS`, политикой `tenant_isolation`, `GRANT` без `DELETE` для журналов (SEC-114, §7) | MUST | pgTAP-каталог (multi-tenancy §9.2) |
| CS-5.21 | Каждый ключ Redis, путь S3, комната WebSocket, `jobId` с арендными данными содержит `org_id` (multi-tenancy §2.6–2.9) | MUST | `CacheKeys`, ревью |
| CS-5.22 | Новый endpoint без фабрики в tenancy-suite валит сборку — добавить фабрику ресурса в `@tisi/test-utils` в том же PR (backend §17.2) | MUST | тест `каждый маршрут покрыт фабрикой` |

### 5.4. Права, тарифы, аудит

- CS-5.23 (MUST): каждый маршрут имеет ровно один из декораторов `@RequirePermission('module.resource.action', { scope })`, `@Public()`, `@AuthenticatedOnly()`; без него приложение не стартует (backend §17.4).
- CS-5.24 (MUST): объектные проверки scope `own`/`branch` — в application-сервисе через `ScopeResolver` (multi-tenancy §4), не в контроллере и не «фильтром на фронте».
- CS-5.25 (MUST): функции тарифа — `@RequireFeature('inventory')` (→ `403 FEATURE_NOT_IN_PLAN`) и `EntitlementsService.limit('doctors')`; проверка `plan.code === 'professional'` в коде запрещена — тарифы меняются данными `platform.plan_features` (product-strategy, deployment-strategy §6).
- CS-5.26 (MUST): действия, влияющие на медицинские, финансовые данные, права, доступы и экспорт, пишут аудит в той же транзакции (`AuditService.record` через `beforeCommit`), с `x-audit` в OpenAPI; чтение медзаписи и скачивание файла — тоже аудит (SEC-090+).

### 5.5. Транзакции, конкурентность, идемпотентность

| ID | Правило | Уровень |
|---|---|---|
| CS-5.27 | Граница транзакции — application-сервис (или `TransactionInterceptor` для мутирующих HTTP-маршрутов). Репозиторий транзакцию не открывает | MUST |
| CS-5.28 | Внутри транзакции запрещены внешние вызовы (HTTP к провайдерам, S3, Gotenberg, ClamAV, отправка в очередь напрямую). Побочный эффект = запись в `outbox_events` (§5.6) | MUST (semgrep `external-call-in-tx`) |
| CS-5.29 | Длительность транзакции ≤ 10 с (timeout `TenantTx`), `statement_timeout` 15 с; массовые операции — порциями в задачах `imports`/`maintenance` | MUST |
| CS-5.30 | Изменяемые ресурсы — оптимистичная блокировка: `UPDATE … WHERE id AND version` → `VERSION_CONFLICT` с текущим объектом (backend §7.8, api-specification §1.8) | MUST |
| CS-5.31 | Конкурентные инварианты (пересечения записей, единственная открытая смена, остаток) обеспечиваются **ограничением БД** (`EXCLUDE`, partial `UNIQUE`, `CHECK`) + маппингом ошибки, а не «проверкой SELECT-ом перед INSERT» | MUST |
| CS-5.32 | Ошибка внутри транзакции после неудачного SQL требует `SAVEPOINT` (иначе транзакция «отравлена») — использовать хелпер `tx.savepoint(name, fn)` | MUST |
| CS-5.33 | Маршруты из списка api-specification §1.9 требуют `Idempotency-Key`; обработчик помечается `@Idempotent()`; повтор возвращает сохранённый ответ | MUST |
| CS-5.34 | Сессионные advisory locks, `LISTEN`, именованные `PREPARE` — только на прямом соединении в инфраструктурном коде (`core/`), в модулях запрещены (backend §7.6) | MUST |

### 5.6. Доменные события и outbox (ADR-006)

```ts
// modules/payments/application/register-payment.service.ts (фрагмент)
@Injectable()
export class RegisterPaymentService {
  constructor(private readonly tx: TenantTx, private readonly repo: PaymentsRepository,
              private readonly outbox: OutboxService, private readonly audit: AuditService, private readonly clock: Clock) {}

  async execute(cmd: RegisterPaymentCommand): Promise<PaymentDto> {
    return this.tx.run(cmd.organizationId, async () => {
      const payment = Payment.register(cmd, this.clock.now());        // домен: инварианты, суммы half-up
      const row = await this.repo.insert(payment);
      await this.outbox.append(PaymentEvents.completed(row));         // та же транзакция; фискализация, баланс, WS — подписчики
      this.audit.record({ action: 'payment.created', entity: 'payment', entityId: row.id });
      return PaymentMapper.toApi(row);
    });
  }
}
```

| ID | Правило | Уровень |
|---|---|---|
| CS-5.35 | Событие пишется `OutboxService.append` **в той же транзакции**, что и изменение состояния. Публикация в BullMQ, WS, вызов провайдера — только из `worker` после COMMIT (backend §10) | MUST |
| CS-5.36 | Payload события — идентификаторы, версии и минимально необходимые нечувствительные поля; ПДн и медтекст в payload запрещены (они уходят в Redis) | MUST |
| CS-5.37 | Схема события версионируется (`type`, `schema_version`); изменение — только добавлением полей; удаление — через новый `schema_version` и период поддержки обоих | MUST |
| CS-5.38 | Обработчики идемпотентны: проверка `processed_events` (DMP-01) и текущего состояния перед действием; `jobId` детерминирован (system-architecture §8.1) | MUST |
| CS-5.39 | Внешний вызов в обработчике — «захват → вызов → фиксация» двумя короткими транзакциями; таймауты по backend §11.3; повторы — по `RetryPolicies` | MUST |

### 5.7. Прочее

- CS-5.40 (MUST): «сейчас» — только `Clock.now()`; генерация id — БД (`uuidv7()`) или `uuidv7()` из `contracts` для клиентских ключей идемпотентности.
- CS-5.41 (MUST): конфигурация читается только через `AppConfig` (Zod-схема ENV, backend §14); `process.env` в модулях запрещён (`no-process-env`).
- CS-5.42 (MUST): HTTP-клиенты к внешним провайдерам — только через адаптеры `IntegrationsModule` (`ProviderRegistry`), с `AbortSignal.timeout`, метриками и запретом реальной отправки вне prod (system-architecture §11.1).
- CS-5.43 (SHOULD): `@CrossModuleRead`-запросы и raw SQL (`$queryRaw`) — только параметризованные шаблонные литералы; `$queryRawUnsafe`/`Prisma.raw` — только с белым списком идентификаторов и ревью `@security` (SEC-067).

---

## 6. Frontend: Vue 3 (`apps/web`, `apps/booking`)

Архитектура — [frontend-architecture.md](../05-architecture/frontend-architecture.md).

### 6.1. Компоненты

| ID | Правило | Уровень | Проверка |
|---|---|---|---|
| CS-6.1 | Только Composition API с `<script setup lang="ts">`; Options API запрещён | MUST | `vue/component-api-style` |
| CS-6.2 | Props и emits типизируются дженериками `defineProps<Props>()`, `defineEmits<{ … }>()`; двустороннее связывание — `defineModel` | MUST | `vue/define-props-declaration: type-based` |
| CS-6.3 | Компонент ≤ 250 строк шаблона+скрипта; больше — выделять подкомпоненты или composable | SHOULD | `vue/max-lines-per-block` (warn) |
| CS-6.4 | Разделение: **страница** (`pages/`, маршрут, загрузка данных через query-composables) → **контейнер** модуля → **презентационные** компоненты (только props/emits, без запросов, без stores). Презентационные компоненты тестируются без MSW | MUST | ревью, boundaries |
| CS-6.5 | Компоненты дизайн-системы — только из `@tisi/ui` (PrimeVue в unstyled/PT-режиме, D-003); прямой импорт `primevue/*` в модулях запрещён, кроме сложных компонентов из allowlist (`DataTable`, `DatePicker`, `TreeSelect`, `VirtualScroller`) | MUST | `no-restricted-imports` |
| CS-6.6 | Стили — Tailwind-классы с токенами `@theme`; произвольные значения (`w-[317px]`), инлайн-цвета и `!important` — только с комментарием. `<style scoped>` — для сложной геометрии (зубная формула, печать) | SHOULD | `eslint-plugin-tailwindcss` |
| CS-6.7 | `v-html` запрещён; форматированный текст медзаписей (Tiptap) рендерится через санитайзер `@tisi/ui/RichTextView` (DOMPurify, allowlist тегов) | MUST | `vue/no-v-html` |
| CS-6.8 | Доступность: интерактивные элементы — нативные `button/a/input` или роли ARIA; у иконочных кнопок `aria-label` через i18n; фокус-ловушка в модалках; цели касания ≥ 44 px в режиме планшета (NFR-060, NFR-061) | MUST | `eslint-plugin-vuejs-accessibility`, axe в E2E |
| CS-6.9 | Права и тариф в шаблоне — `v-can="'finance.payment.refund'"` / `v-feature="'inventory'"` или `useCan()`; это UX, а не защита — сервер проверяет всё повторно | MUST | ревью |

### 6.2. Состояние: TanStack Query vs Pinia

| ID | Правило | Уровень |
|---|---|---|
| CS-6.10 | Серверные данные — **только** TanStack Query (кэш, инвалидация, оптимистичные обновления); копировать ответы API в Pinia запрещено | MUST |
| CS-6.11 | Pinia — клиентское состояние: сессия, активные организация/филиал, права/фичи, UI-настройки, статус real-time и офлайна (frontend §10). Только setup-stores (`defineStore('x', () => {…})`) | MUST |
| CS-6.12 | Ключи кэша — через фабрики модуля, начинающиеся с `[orgId, branchId?]` (frontend §8.1); строковые ключи вручную запрещены | MUST |
| CS-6.13 | При выходе/смене организации — `queryClient.clear()`, сброс stores, очистка IndexedDB прежней организации (тест FE-G2) | MUST |
| CS-6.14 | Мутации с `Idempotency-Key` создают ключ один раз на намерение пользователя (`useIdempotencyKey`), а не на каждую попытку | MUST |
| CS-6.15 | Оптимистичное обновление обязано иметь откат (`onError` → restore snapshot) и обработку `VERSION_CONFLICT` диалогом (frontend §8.5) | MUST |

### 6.3. Composables

- CS-6.16 (MUST): composable возвращает объект именованных `ref`/`computed`/функций (не reactive-объект целиком — деструктуризация не должна терять реактивность).
- CS-6.17 (MUST): побочные эффекты (подписки на сокет, таймеры, слушатели) очищаются в `onScopeDispose`; composable, создающий подписку, называется `useXxxSubscription`/`useRealtimeRoom`.
- CS-6.18 (SHOULD): доменная логика (расчёт итогов плана, свободных окон, применение событий формулы) — в `modules/*/domain/*.ts` как чистые функции, composable лишь связывает их с реактивностью; это то, что покрывается unit-тестами на 100 % (frontend §19).
- CS-6.19 (MUST): `watch` с `immediate`/`deep` — только с комментарием о причине; для производных значений — `computed`.

```ts
// modules/treatment-plans/composables/usePlanTotals.ts
export function usePlanTotals(items: MaybeRefOrGetter<readonly PlanItem[]>) {
  const totals = computed(() => calcPlanTotals(toValue(items)))   // domain/plan-totals.ts — чистая функция, big.js, half-up
  const hasDiscount = computed(() => totals.value.discount !== '0.00')
  return { totals, hasDiscount }
}
```

### 6.4. API-клиент и ошибки

- CS-6.20 (MUST): HTTP — только через типизированный `apiClient` (`openapi-fetch`, frontend §7) в `modules/*/api/*.ts`; `fetch` в компонентах запрещён.
- CS-6.21 (MUST): ветвление по ошибкам — по `code` из `ERROR_CODES`, не по HTTP-статусу и не по тексту; маппинг кода → UX-действие — `useApiError()` (frontend §14).
- CS-6.22 (MUST): ответ `422 VALIDATION_ERROR` раскладывается по полям формы (`setErrors` VeeValidate); формы используют те же Zod-схемы из `@tisi/contracts`.

### 6.5. Даты и деньги на фронтенде

- CS-6.23 (MUST): время отображается в зоне филиала (`useBranchTime`, `@date-fns/tz`), не в зоне браузера; ввод даты-времени отправляется с явным смещением (NFR-073).
- CS-6.24 (MUST): деньги — строка из API → `MoneyText`/`MoneyInput`; арифметика — `utils/money.ts` (big.js, half-up); `Number(amount)`, `parseFloat` для денег запрещены (semgrep `money-as-number`).

### 6.6. Локализация (NFR-070 – NFR-073)

| ID | Правило | Уровень |
|---|---|---|
| CS-6.25 | Никакого пользовательского текста в шаблоне и коде — только `t('module.screen.element')`; включая `aria-label`, `placeholder`, `title`, тосты | MUST (`no-raw-text`) |
| CS-6.26 | Ключи — `camelCase` сегменты через точку, первый сегмент — модуль; общие — `common.*`, ошибки — `errors.<CODE>`, enum — `enums.<entity>.<field>.<value>` | MUST |
| CS-6.27 | Плюрализация и падежи — ICU (`{count, plural, one {…} few {…} many {…} other {…}}`); склейка строк конкатенацией запрещена | MUST |
| CS-6.28 | Новая строка добавляется сразу в `ru` и `kk` (перевод kk — через TMS до релиза; в PR допустим маркер `[[kk:TODO]]`, CI release-gate требует kk = 100 %) | MUST |
| CS-6.29 | Тексты для пациента (документы, сообщения) — на `patients.preferred_locale`, не на языке интерфейса сотрудника (D-010) | MUST |

```jsonc
// modules/calendar/locales/ru.json
{
  "calendar": {
    "toolbar": { "today": "Сегодня", "week": "Неделя", "day": "День" },
    "conflict": {
      "title": "Время занято",
      "body": "{resource, select, doctor {У врача} chair {Кресло занято:} other {Пересечение:}} {count, plural, one {# запись} few {# записи} many {# записей} other {# записи}}"
    }
  }
}
```

### 6.7. Офлайн и данные на устройстве

- CS-6.30 (MUST): в IndexedDB/`localStorage` — только то, что перечислено в frontend-architecture §16 (расписание на сегодня, черновики медзаписей), с шифрованием и ключом сессии; токены — только в памяти (ADR-009).
- CS-6.31 (MUST): Sentry/OTel на фронтенде — `beforeSend` удаляет тела запросов, query-строки с `q=`, значения полей форм (NFR-050).

---

## 7. SQL и миграции

Канон схемы — [database-design.md](../05-architecture/database-design.md); миграции — Prisma Migrate с **ручным SQL** (ADR-003): Prisma генерирует черновик, разработчик дописывает RLS, `EXCLUDE`, триггеры, гранты.

### 7.1. Файлы и именование

- Каталог: `apps/api/prisma/migrations/<YYYYMMDD>_<NNNN>_<snake_case_purpose>/migration.sql`, например `20270115_0042_add_patients_preferred_channel`. Номер `NNNN` — сквозной; конфликт номеров при слиянии решается перенумерацией в своей ветке перед merge.
- Одна миграция — одна логическая цель. Миграция «expand» и миграция «contract» — **разные** файлы в **разных** релизах (§7.3).
- Заголовок миграции — обязательный комментарий:

```sql
-- migration: 20270115_0042_add_patients_preferred_channel
-- phase: expand            -- expand | backfill | contract | ddl-safe
-- ticket: PAT-118
-- compatible-with: app >= 1.14.0 (old code ignores new column)
-- lock-risk: low           -- low | medium (needs window) | high (forbidden without CTO)
-- rollback: code rollback only; column stays (nullable)
SET lock_timeout = '3s';
SET statement_timeout = '60s';
```

### 7.2. Обязательные правила

| ID | Правило | Уровень | Проверка |
|---|---|---|---|
| CS-7.1 | `lock_timeout = '3s'` в начале каждой миграции (system-architecture §11.4) — миграция падает, а не вешает прод | MUST | squawk `require-lock-timeout` (своё правило) |
| CS-7.2 | Новые колонки — `NULL` или с константным `DEFAULT` (в PG 18 не переписывает таблицу); `NOT NULL` без `DEFAULT` на существующей таблице — только через `ADD CONSTRAINT … CHECK (col IS NOT NULL) NOT VALID` → `VALIDATE CONSTRAINT` → `SET NOT NULL` | MUST | squawk `adding-required-field` |
| CS-7.3 | Индексы на существующих таблицах — `CREATE INDEX CONCURRENTLY` в отдельной миграции без транзакции (`-- prisma-migrate: no-transaction`) | MUST | squawk `require-concurrent-index-creation` |
| CS-7.4 | FK и CHECK на существующих таблицах — `NOT VALID` + `VALIDATE CONSTRAINT` отдельным шагом | MUST | squawk `adding-foreign-key-constraint` |
| CS-7.5 | Запрещено в одном релизе с кодом, который это использует: `DROP COLUMN/TABLE`, `RENAME`, смена типа колонки, сужение `CHECK`, удаление значения статуса | MUST | squawk `ban-drop-column`, `renaming-column`, `changing-column-type` + ревью `@security` |
| CS-7.6 | Бэкфилл данных — не в миграции, а задачей `maintenance` порциями по 1 000–5 000 строк по `organization_id` с паузами (system-architecture §11.4 п. 4) | MUST | ревью |
| CS-7.7 | Новая арендная таблица — полный шаблон backend §7.7 / database-design §1.5 (RLS ENABLE+FORCE, политика, составные FK, `UNIQUE (organization_id, id)`) в **той же** миграции (SEC-114) | MUST | pgTAP |
| CS-7.8 | Журнальные таблицы (`*_history`, `*_events`, `*_entries`, `audit_logs`) — триггер `forbid_mutation()` и `REVOKE UPDATE, DELETE, TRUNCATE` (database-design §1.6) | MUST | pgTAP |
| CS-7.9 | Статусы — `text` + `CHECK (status IN (...))`, не `ENUM` (D-006). Добавление значения — expand (расширить CHECK); удаление — contract после миграции данных | MUST | squawk `prefer-text-field` + ревью |
| CS-7.10 | Деструктивные DML (`UPDATE`/`DELETE` без `WHERE organization_id`) в миграции — запрещены без ревью `@security` и точки восстановления `pg_create_restore_point` (backup-recovery §7.4) | MUST | semgrep по `*.sql`, CODEOWNERS |
| CS-7.11 | Миграции выполняются под `tisi_owner` по `DATABASE_MIGRATION_URL` (прямое соединение, не PgBouncer), отдельной задачей **до** выкатки кода (deployment-strategy §5) | MUST | пайплайн |
| CS-7.12 | `SECURITY DEFINER`-функции: `SET search_path = pg_catalog, public`, проверка `current_setting('app.organization_id')` внутри, `REVOKE EXECUTE FROM PUBLIC`, ревью `@security` | MUST | pgTAP + CODEOWNERS |
| CS-7.13 | Партиционированные таблицы (NFR-022) — новые партиции создаёт cron `partitions.ensure`, миграция не создаёт помесячные партиции вручную, кроме начального набора | SHOULD | ревью |
| CS-7.14 | Каждая миграция проверяется в CI: применение на чистую БД, применение на «снимок staging-схемы с объёмом» (testing-strategy §9), `prisma migrate diff` = пусто после применения | MUST | CI job `migrations` |

### 7.3. Expand / contract — шаблон

```mermaid
flowchart LR
  R1["Релиз N<br/>expand: новая колонка/таблица (nullable),<br/>код пишет в старое и новое"] --> B["Задача backfill<br/>порциями по организациям"]
  B --> R2["Релиз N+1<br/>код читает новое,<br/>пишет в оба (страховка)"]
  R2 --> W{"≥ 7 дней и<br/>сверка 0 расхождений"}
  W --> R3["Релиз N+2<br/>contract: код перестаёт писать старое,<br/>DROP старого"]
```

Пример переименования `patients.phone` → `patients.phone_primary` (переименовывать колонку напрямую нельзя — CS-7.5):

```sql
-- 20270201_0050_patients_phone_primary_expand  (phase: expand, релиз N)
SET lock_timeout = '3s';
ALTER TABLE patients ADD COLUMN phone_primary text NULL;
CREATE OR REPLACE FUNCTION patients_sync_phone() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.phone_primary IS NULL THEN NEW.phone_primary := NEW.phone; END IF;   -- старый код пишет phone
  IF NEW.phone IS NULL THEN NEW.phone := NEW.phone_primary; END IF;           -- новый код пишет phone_primary
  RETURN NEW;
END $$;
CREATE TRIGGER trg_patients_sync_phone BEFORE INSERT OR UPDATE ON patients FOR EACH ROW EXECUTE FUNCTION patients_sync_phone();
-- backfill: job maintenance 'backfill.patients-phone-primary' (UPDATE ... WHERE organization_id = $1 AND phone_primary IS NULL LIMIT 2000)

-- 20270301_0061_patients_phone_primary_contract  (phase: contract, релиз N+2, не ранее чем через 7 дней)
SET lock_timeout = '3s';
DROP TRIGGER trg_patients_sync_phone ON patients;
DROP FUNCTION patients_sync_phone();
ALTER TABLE patients DROP COLUMN phone;
```

### 7.4. Запросы

- CS-7.15 (MUST): запросы к арендным таблицам всегда содержат предикат, который может использовать индекс с ведущим `organization_id` (RLS добавляет предикат, но планировщику нужен индекс `(organization_id, …)`).
- CS-7.16 (MUST): пагинация — keyset по `(sort_key, id)` (api-specification §1.6); `OFFSET` — только на эндпоинтах, где он явно разрешён, и не глубже 10 000 строк.
- CS-7.17 (SHOULD): новый тяжёлый запрос (отчёт, поиск) — с `EXPLAIN (ANALYZE, BUFFERS)` на эталонных данных в описании PR; `auto_explain` в staging ловит > 500 мс.
- CS-7.18 (MUST): `SELECT *` в коде приложения запрещён, кроме `RETURNING *` в репозитории с последующим маппингом.

---

## 8. Деньги, время, идентификаторы (D-006, D-010, ADR-015)

### 8.1. Деньги

| ID | Правило | Уровень |
|---|---|---|
| CS-8.1 | В БД — `numeric(14,2)`; валюта — `currency char(3)` на уровне организации (KZT по умолчанию). `float`, `double precision`, `money` (тип PG) — запрещены | MUST |
| CS-8.2 | В API — строка `"15000.00"` (схема `Money`), всегда 2 знака; отрицательные — только там, где это сторно/корректировка и описано в контракте | MUST |
| CS-8.3 | Арифметика BE — `Decimal` (Prisma/decimal.js), FE — `big.js`; округление **half-up** до 2 знаков (`ROUND_HALF_UP`), банковское округление запрещено (D-006) | MUST |
| CS-8.4 | Итог документа = сумма **округлённых** строк; скидка распределяется по строкам с остатком на последнюю строку (функция `allocateDiscount` в `contracts/money`) — одинаково на FE и BE (тест-паритет: одни и те же property-based векторы) | MUST |
| CS-8.5 | Сравнение денег — `Decimal.eq/gt`, не `===` строк (`"10.0"` vs `"10.00"`) | MUST |
| CS-8.6 | Конвертация валют в MVP отсутствует; смешение валют в одном документе — `BUSINESS_RULE_VIOLATION` | MUST |

```ts
// packages/contracts/src/money/allocate.ts — пропорциональное распределение с half-up и остатком на последнюю строку
export function allocate(total: Decimal, weights: readonly Decimal[]): Decimal[] {
  const sum = weights.reduce((a, w) => a.plus(w), new Decimal(0));
  if (sum.isZero()) return weights.map(() => new Decimal(0));
  const parts = weights.map((w) => total.times(w).div(sum).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
  const diff = total.minus(parts.reduce((a, p) => a.plus(p), new Decimal(0)));
  parts[parts.length - 1] = parts.at(-1)!.plus(diff);       // копейки округления — на последнюю строку
  return parts;
}
```

### 8.2. Время

| ID | Правило | Уровень |
|---|---|---|
| CS-8.7 | Моменты — `timestamptz` (UTC в БД), в API — ISO 8601 с зоной; сервер отвечает в `Z` + `timezone` филиала (api-specification §1.5) | MUST |
| CS-8.8 | Даты без времени (дата рождения, дата отчёта) — `date` / `LocalDate`; не хранить их как полночь UTC | MUST |
| CS-8.9 | Границы «дня», «недели», «месяца» считаются в `branches.timezone` (IANA) через `@date-fns/tz`; хранить смещение (`+05:00`) вместо IANA-зоны запрещено (D-010) | MUST |
| CS-8.10 | Интервалы занятости — `tstzrange` с полуоткрытой границей `'[)'`; конец не входит | MUST |
| CS-8.11 | Расписания cron — в UTC (system-architecture §8.3); «ночное» окно указывается комментарием в Алматы | MUST |
| CS-8.12 | Тесты, зависящие от времени, используют фиксированный `Clock` и обязательно покрывают: переход месяца, 29 февраля, филиалы в разных зонах (`Asia/Almaty`, `Asia/Oral` — исторические данные до 01.03.2024 имели разные смещения) | MUST |

### 8.3. Идентификаторы и номера

- CS-8.13 (MUST): PK — `uuid DEFAULT uuidv7()`; генерировать PK в приложении можно только `uuidv7()` (для оффлайн-черновиков и ключей идемпотентности), `uuidv4` для PK — запрещён (ломает локальность индексов).
- CS-8.14 (MUST): человекочитаемые номера (карта, счёт, чек, акт) — только `NumberingService.next(tx, key)` в транзакции документа (`number_sequences`, `UPDATE … RETURNING`); `MAX(number)+1` и последовательности PG — запрещены (D-006, DMP-35).
- CS-8.15 (MUST): id в URL и логах — допустимы (не ПДн); номер карты пациента в логах — недопустим (связывает с ПДн в клинике).

---

## 9. Неизменяемость медицинских и финансовых данных (D-007, ADR-016)

| Объект | Как меняется | Запрещено в коде | Последний рубеж в БД |
|---|---|---|---|
| Медзапись `medical_records` | `draft` редактируется с `version`; `sign` → `signed`; дальше только `amend(reason)` → новая версия в `medical_record_versions` | `UPDATE` содержимого подписанной записи; удаление подписанной | Триггер: `UPDATE` при `status='signed'` разрешён только для служебных полей; `forbid_mutation()` на версиях |
| Зубная формула | Только `append` в `dental_chart_events`; `tooth_states` — проекция (`ToothStateProjector`) | Прямая запись в `tooth_states` вне проектора; изменение/удаление события (ошибочное — компенсируется событием `*.voided` со ссылкой) | `forbid_mutation()`; `tooth_states` — `GRANT` только роли проектора через функцию |
| Финансовые документы (счёт `issued`, оплата, возврат, кассовые операции) | Отмена — сторно (`reverse(reason)`) с `reversal_of_id`; возврат — отдельный документ | `UPDATE` суммы/строк проведённого документа, `DELETE` | `forbid_delete_if_posted()`, `forbid_mutation()` на `patient_ledger_entries` |
| Статусы записи на приём | Переход через машину состояний; журнал `appointment_status_history` пишет триггер | Запись истории из приложения вручную | `forbid_mutation()` на истории |
| Аудит `audit_logs` | Только `INSERT` | Любые `UPDATE/DELETE` | `REVOKE`, `forbid_mutation()`, хэш-цепочка (DMP-39) |

Правила:

- CS-9.1 (MUST): доменные методы для изменения проведённых сущностей называются `amend`, `reverse`, `void`, `cancel` и **всегда** требуют `reason` (строка ≥ 5 символов) и пишут аудит; методов `update*`/`delete*` у таких агрегатов нет.
- CS-9.2 (MUST): Prisma-модели журнальных таблиц генерируются с ограниченным клиентом: расширение `immutableModels` бросает исключение на `update/updateMany/delete/deleteMany/upsert` (второй контур помимо триггера).
- CS-9.3 (MUST): проекции (баланс, остатки, состояние зубов) пересчитываются в той же транзакции, что и событие; ночная сверка `projections-verify` (NFR-037) — не повод писать «исправляющий UPDATE» руками: расхождение = инцидент и пересборка проекции из журнала.
- CS-9.4 (MUST): тесты неизменяемости обязательны для каждой новой журнальной таблицы и каждого нового метода `amend/reverse` (testing-strategy §14).
- CS-9.5 (MUST): физическое удаление ПДн — только движок сроков хранения (SEC-128) и процедура удаления организации (SEC-131); в бизнес-коде `DELETE` по пациентам запрещён (архивирование `archived_at`).

```ts
// modules/finance/domain/invoice.ts (фрагмент)
export class Invoice {
  private constructor(private readonly s: InvoiceState) {}
  reverse(reason: string, at: Instant, by: MembershipId): InvoiceReversal {
    if (this.s.status !== 'issued' && this.s.status !== 'partially_paid' && this.s.status !== 'paid')
      throw new StateConflictError('invoice', this.s.status, 'reversed', ['issued', 'partially_paid', 'paid']);
    if (reason.trim().length < 5) throw new BusinessRuleError('REASON_REQUIRED');
    if (this.s.paidAmount.gt(0)) throw new BusinessRuleError('REFUND_PAYMENTS_FIRST', { paid: this.s.paidAmount.toFixed(2) });
    return InvoiceReversal.of(this.s, reason, at, by);      // новый документ-сторно; исходный счёт не изменяется, кроме статуса через переход
  }
}
```

---

## 10. Ошибки и коды ошибок

- CS-10.1 (MUST): единый каталог кодов — `packages/contracts/src/errors/codes.ts` (`ERROR_CODES` = общие коды api-specification §1.7 + доменные правила `BusinessRule`). Новый код добавляется в каталог, в `errors.json` ru/kk/en (тест полноты) и в документацию `https://docs.tisi.kz/errors/<CODE>`.
- CS-10.2 (MUST): на бэкенде бросаются только классы `DomainError` (backend §8.1); фильтр RFC 9457 формирует ответ; `500 INTERNAL` содержит только `request_id`, без стека/SQL/путей.
- CS-10.3 (MUST): ошибки PG маппятся `PgErrorMapper`: `23505` → `CONFLICT`/`DUPLICATE_*`, `23P01` → `APPOINTMENT_CONFLICT`, `23503` → `REFERENCED_ENTITY_MISSING (422)`, `40001`/`40P01` → повтор транзакции (до 3 раз) затем `503`, `42501` (RLS) → `404` + алерт безопасности SEC-101, `55P03` (lock timeout) → `503 TRY_AGAIN`.
- CS-10.4 (MUST): `BusinessRuleError` содержит машинно-читаемый `details.rule` (`LAST_OWNER`, `SOD_VIOLATION`, `REFUND_EXCEEDS_PAYMENT`, `RECORD_LOCKED`, `IIN_REQUIRED_FOR_FISCAL` …) — фронтенд показывает локализованный текст по коду правила.
- CS-10.5 (MUST): `catch` без обработки или с проглатыванием (`catch {}`) запрещён; повторный `throw` — с `cause`.
- CS-10.6 (SHOULD): ожидаемые исходы (нет свободных слотов, пациент-дубль найден) — не исключения, а значения результата (`{ kind: 'duplicate_found', candidates }`).

---

## 11. Логирование и телеметрия (NFR-050 – NFR-053)

| ID | Правило | Уровень | Проверка |
|---|---|---|---|
| CS-11.1 | Логи — только через `Logger` (pino, backend §13); `console.*` запрещён | MUST | `no-console` |
| CS-11.2 | **Никаких ПДн пациентов** в логах, трейсах, метриках, Sentry: ФИО, телефон, ИИН, e-mail, адрес, дата рождения, медтекст, суммы долга с услугой. Только идентификаторы (`patient_id`, `organization_id`) | MUST | redact-пути pino + тест «редактор логов» + semgrep `log-request-body` |
| CS-11.3 | Не логировать объекты целиком (`logger.info({ dto })`, `{ req }`, `{ body }`, `{ patient }`) — только перечисленные поля | MUST | semgrep `log-whole-object` |
| CS-11.4 | Уровни: `error` — требует реакции (алерт по частоте); `warn` — аномалия, обработанная системой; `info` — бизнес-факт (одна строка на запрос — access-лог pino-http, плюс значимые события); `debug` — только локально/по флагу на время расследования | MUST | ревью |
| CS-11.5 | Сообщение — стабильная константная строка на английском, переменные — в полях: `logger.warn({ event: 'fiscal.retry', receiptId, attempt }, 'fiscal receipt retry')` | MUST | ревью |
| CS-11.6 | Метки метрик — ограниченной кардинальности: `organization_id` в метках запрещён (только в логах/трейсах в виде хэша); маршрут — шаблон (`/patients/:id`), не фактический URL | MUST | ревью + лимит серий в Mimir |
| CS-11.7 | Каждый новый внешний вызов и очередь — метрики `*_duration_seconds`, `*_errors_total{provider,code}` и span OTel | MUST | архитектурный тест очередей |
| CS-11.8 | Аудит (`audit_logs`) ≠ лог: юридически значимые действия пишутся в аудит в транзакции (CS-5.26), а не «в лог на всякий случай» | MUST | ревью |

---

## 12. API-конвенции (кратко; канон — api-specification часть 1)

| Тема | Правило |
|---|---|
| Версия | `/api/v1`; breaking — только `/v2`, старая версия ≥ 12 мес. с `Deprecation`/`Sunset` (§1.2) |
| Формат | JSON `snake_case`; ресурс без обёртки; список — `{ data, page, meta }`; деньги — строки; даты — ISO с зоной |
| Пагинация | Курсорная по умолчанию, `limit` 1–200 (по умолчанию 50) |
| Ошибки | RFC 9457 + `code`, `request_id`, `errors[]`, `details` |
| Конкурентность | `ETag: "v<version>"`, `If-Match` обязателен для `PATCH`/переходов → `409 VERSION_CONFLICT` |
| Идемпотентность | `Idempotency-Key` обязателен для денежных операций, записи, заявок онлайн-записи, сообщений, кассовых смен |
| Действия | `POST /{id}/<verb>` (`/sign`, `/cancel`, `/issue`, `/reverse`); `DELETE` — только для объектов без юридического значения |
| Права | `x-permission`, `x-feature`, `x-audit` в OpenAPI у каждой операции |
| Контракт | OpenAPI генерируется из кода; ручная правка `openapi.json` запрещена; `oasdiff breaking` блокирует PR (NFR-082) |
| Документация операции | `summary` (англ.), `description` с правами и побочными эффектами, примеры запроса/ответа в `@ApiExtraModels`/`examples` |

---

## 13. Git-процесс

### 13.1. Trunk-based development

```mermaid
gitGraph
  commit id: "main"
  branch feat/CAL-123-drag-resize
  commit id: "feat(calendar): resize"
  commit id: "test(calendar): resize"
  checkout main
  merge feat/CAL-123-drag-resize id: "squash #412"
  commit id: "fix(finance): …"
  branch release/1.14
  commit id: "chore(release): 1.14.0" tag: "v1.14.0"
  checkout main
  commit id: "feat(...) behind flag"
  checkout release/1.14
  commit id: "fix: cherry-pick hotfix" tag: "v1.14.1"
```

| ID | Правило | Уровень |
|---|---|---|
| CS-13.1 | Одна долгоживущая ветка — `main`, всегда готова к релизу. Ветки задач живут ≤ 3 рабочих дней; дольше — разбить задачу или спрятать незавершённое за флагом (deployment-strategy §6) | MUST |
| CS-13.2 | Слияние — только PR со squash-merge, линейная история, без force-push в `main` (SEC-111) | MUST |
| CS-13.3 | Размер PR ≤ 400 изменённых строк без учёта сгенерированных файлов и снапшотов; больше — с обоснованием или разбиением (стек PR) | SHOULD |
| CS-13.4 | Ветки `release/<major>.<minor>` создаются только для хотфиксов уже выпущенной версии (deployment-strategy §12); фичи в них не попадают | MUST |
| CS-13.5 | Незавершённая функциональность сливается в `main` выключенной флагом; «мёртвый» флаг удаляется ≤ 30 дней после 100 % раскатки | MUST |

### 13.2. Именование веток

`<type>/<TICKET>-<short-slug>`: `feat/CAL-123-drag-resize`, `fix/FIN-88-refund-rounding`, `chore/deps-prisma-7-1`, `hotfix/1.14-fiscal-timeout`. Тикет — из трекера, префиксы совпадают с D-009 там, где задача относится к требованию.

### 13.3. Conventional Commits

Формат заголовка PR и squash-коммита: `<type>(<scope>): <summary>` (англ., повелительное наклонение, ≤ 72 символа). Типы: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`, `revert`, `security`. Scope — модуль (`calendar`, `finance`, `auth`, `contracts`, `infra`, `db`). Breaking change — `!` и блок `BREAKING CHANGE:` (для API — только вместе с `/v2`). Футер — ссылки на требования: `Refs: CAL-014, SEC-041`.

```js
// commitlint.config.js
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'type-enum': [2, 'always', ['feat', 'fix', 'perf', 'refactor', 'test', 'docs', 'build', 'ci', 'chore', 'revert', 'security']],
    'scope-empty': [2, 'never'],
    'header-max-length': [2, 'always', 72],
    'subject-case': [2, 'never', ['upper-case', 'pascal-case', 'start-case']],
  },
};
```

Changelog релиза формируется из заголовков squash-коммитов (`feat`, `fix`, `perf`, `security`) — deployment-strategy §2.

### 13.4. CODEOWNERS и одобрения (SEC-111)

```
# .github/CODEOWNERS
*                                   @tisi/engineers
/apps/api/src/modules/auth/         @tisi/security @tisi/backend-leads
/apps/api/src/modules/roles/        @tisi/security
/apps/api/src/modules/permissions/  @tisi/security
/apps/api/src/modules/tenants/      @tisi/security @tisi/architects
/apps/api/src/core/security/        @tisi/security
/apps/api/src/core/database/        @tisi/architects @tisi/security
/apps/api/prisma/migrations/        @tisi/architects @tisi/security
/apps/api/test/tenancy/             @tisi/security
/infra/                             @tisi/devops @tisi/security
/.github/workflows/                 @tisi/devops @tisi/security
/.semgrep/                          @tisi/security
/packages/contracts/src/permissions/ @tisi/security @tisi/product
/docs/decision-log.md               @tisi/cto
```

Пути `@tisi/security` требуют ≥ 2 одобрений (SEC-111); самоодобрение запрещено.

---

## 14. Чек-лист ревью кода

Шаблон `.github/pull_request_template.md` содержит этот чек-лист; автор отмечает применимые пункты, ревьюер проверяет. «Н/П» — допустимый ответ.

**Общее**
- [ ] PR решает одну задачу; заголовок — conventional commit; есть ссылка на тикет и ID требований (CAL-xxx, FIN-xxx…).
- [ ] Описание: что и зачем, как проверено, скриншоты/видео для UI (ru и kk), влияние на производительность.
- [ ] Нет закомментированного кода, отладочных выводов, `TODO` без тикета.

**Корректность и домен**
- [ ] Бизнес-правила соответствуют PRD; критерии приёмки Given/When/Then покрыты тестами.
- [ ] Граничные случаи: пустые списки, часовые пояса филиала, переход суток/месяца, частичные оплаты, копейки округления.
- [ ] Медицинские/финансовые данные не изменяются задним числом (§9); есть `reason` и аудит.

**Мультиарендность и безопасность (SEC-110)**
- [ ] Доступ к данным — только через `TenantTx`; нет обхода RLS; `organization_id` не берётся из запроса.
- [ ] Каждый новый маршрут: `@RequirePermission` (+ scope), `@RequireFeature` при тарифной функции, фабрика в tenancy-suite.
- [ ] Негативные тесты: чужая организация (404), чужой филиал, недостаточная роль.
- [ ] Нет ПДн в логах/событиях/payload задач/Sentry; секреты не в коде.
- [ ] Новые сырые SQL — параметризованы; `$queryRawUnsafe` — только с ревью `@security`.
- [ ] Для эпиков из SEC-110 — обновлён threat-model.

**Данные и миграции**
- [ ] Миграция с заголовком (phase, compatible-with, rollback); `lock_timeout`; CONCURRENTLY; нет деструктивных изменений в одном релизе с кодом.
- [ ] Новая арендная таблица — полный шаблон RLS; журнальная — `forbid_mutation`.
- [ ] Бэкфилл — задачей, а не миграцией.

**Контракт и совместимость**
- [ ] Схемы — в `@tisi/contracts`; `oasdiff` зелёный или изменение оформлено как `/v2`/expand.
- [ ] Старая версия SPA (кэш у пользователя до 24 ч) не ломается от нового API (deployment-strategy §8).
- [ ] События outbox — только добавление полей.

**Асинхронность и надёжность**
- [ ] Внешние вызовы — вне транзакции, через outbox/очередь, с таймаутом, идемпотентны, с метриками.
- [ ] Повторная доставка события/задачи не создаёт дубль (тест).

**Frontend**
- [ ] Серверное состояние — TanStack Query; ключи через фабрику; инвалидация по WS-событиям.
- [ ] Все строки — i18n (ru + kk), ICU для чисел; доступность (клавиатура, `aria-label`, контраст).
- [ ] Бюджет `size-limit` не превышен; тяжёлые библиотеки — в ленивых чанках.

**Тесты**
- [ ] Unit для доменной логики; интеграционные на реальном PostgreSQL для репозиториев/RLS/ограничений; E2E — если меняется ключевой сценарий (testing-strategy §6).
- [ ] Покрытие изменённых строк ≥ порогов (testing-strategy §11).

---

## 15. Definition of Done

Задача (история) считается выполненной, когда выполнены **все** применимые пункты:

| # | Критерий | Кто подтверждает |
|---|---|---|
| 1 | Код в `main` через PR с одобрениями по CODEOWNERS; все обязательные проверки CI зелёные (lint, typecheck, unit, integration, tenancy-suite SEC-041, contract/oasdiff, SAST/SCA/gitleaks, size-limit, i18n) | CI + ревьюер |
| 2 | Критерии приёмки из PRD (Given/When/Then) автоматизированы тестами соответствующего уровня; для ключевых сценариев — E2E (testing-strategy §6) | Автор + QA |
| 3 | Негативные сценарии безопасности (чужая организация/филиал, недостаточная роль, функция не в тарифе) покрыты тестами (SEC-110) | Автор + ревьюер |
| 4 | Миграции применимы и откатываемы по expand/contract; проверены на объёме staging (testing-strategy §9) | CI + DevOps при `lock-risk ≥ medium` |
| 5 | Тексты переведены на kk (100 %) и en (≥ 95 %) или задача перевода создана и блокирует релиз | Автор |
| 6 | Аудит-события, метрики, алерты (если новый процесс/очередь/интеграция) добавлены; дашборд обновлён | Автор + DevOps |
| 7 | Функция за флагом/тарифом: флаг описан в реестре флагов с владельцем и датой удаления (deployment-strategy §6) | Автор |
| 8 | Документация обновлена: OpenAPI-описания, `docs/` (если меняется поведение или модель данных), runbook для новых операций эксплуатации | Автор |
| 9 | Развёрнуто на `staging`, проверено QA по сценариям истории, нет открытых дефектов S1/S2 (testing-strategy §12) | QA |
| 10 | Для UI — проверено на десктопе, планшете и телефоне (NFR-064), в ru и kk, axe без `serious/critical` (NFR-060) | QA |
| 11 | Производительность: затронутые эндпоинты в пределах NFR-001…NFR-013 (k6 nightly без регрессии > 10 %) | QA/DevOps |

**Definition of Done релиза** — deployment-strategy §11 (чек-лист релиза).

---

## 16. Открытые вопросы

1. **Пакет `packages/test-utils`** не перечислен в D-004. Предлагается дополнить decision-log (фабрики и генератор синтетики нужны и `apps/api`, и `apps/web`, и staging-сидеру). Решение — CTO.
2. **Prisma vs raw SQL.** При доле `$queryRaw` > 30 % в модуле (backend OQ-1) — пересмотр в пользу Drizzle для модуля; стандарты §5.7 и §7.4 тогда дополняются правилами Drizzle. Метрику считает скрипт `scripts/raw-sql-share.ts` (нужно написать).
3. **Линтер миграций.** squawk не знает наших правил (заголовок миграции, `lock_timeout`, шаблон RLS) — нужны собственные правила или скрипт-проверка `scripts/lint-migrations.ts`. Объём работ ≈ 2–3 дня, до первой миграции после MVP.
4. **TMS для переводов** (Crowdin vs Tolgee self-hosted, frontend §18): от выбора зависит, допустим ли маркер `[[kk:TODO]]` в `main` или перевод должен приходить в том же PR. Tolgee self-hosted в РК предпочтительнее, если в строках встречаются примеры с ПДн (не должны, но риск).
5. **Размер PR ≤ 400 строк** — эмпирический порог; пересмотреть через 2 месяца по метрикам времени ревью (DORA lead time).
6. **Правило `exactOptionalPropertyTypes`** конфликтует с частью типов Prisma 7 и PrimeVue; если число `// @ts-expect-error` превысит 20 — отключить для `apps/web` и оставить для `apps/api` и `packages/contracts`.
7. **Английские комментарии в коде** (D-000) — команда может быть частично русскоязычной; подтвердить правило или разрешить русские комментарии в `domain/` для медицинской специфики (термины приказов МЗ РК).
