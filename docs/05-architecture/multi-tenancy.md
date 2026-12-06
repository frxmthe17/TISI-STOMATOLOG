# Multi-tenancy — модель арендатора, изоляция, жизненный цикл, ячейки

> Статус: v1.0 (2026-12-06). Владелец: CTO / архитектор решения.
> Канонические источники: [../decision-log.md](../decision-log.md) (D-002, D-005, D-006, D-007, D-013), [database-design.md](database-design.md) (§1.3, §1.5, §1.7, §2, §3, §17), [api-specification.md](api-specification.md) (§1.3, §1.4, §1.10, §1.14), [../03-product/user-roles.md](../03-product/user-roles.md).
> Связанные: [system-architecture.md](system-architecture.md) (процессы, очереди, ячейки, ADR), [backend-architecture.md](backend-architecture.md) (модули, жизненный цикл запроса, «Предложения к модели данных» DMP-01…), [frontend-architecture.md](frontend-architecture.md) (переключение организации/филиала), [integrations.md](integrations.md), [../06-security/data-protection.md](../06-security/data-protection.md), [../06-security/threat-model.md](../06-security/threat-model.md), [../07-development/testing-strategy.md](../07-development/testing-strategy.md).

Документ отвечает на вопросы: кто такой арендатор; как физически гарантируется, что клиника A никогда не увидит данные клиники B (даже при ошибке в коде); что внутри одной организации общее для сети, а что изолировано по филиалу или складу; как арендатор создаётся, приостанавливается, выгружается и удаляется; как защищаемся от «шумного соседа»; как работают ячейки резидентности данных; как поддержка платформы получает доступ и как всё это проверяется автоматически.

---

## 1. Модель арендатора

### 1.1. Сущности

| Понятие | Таблица | Арендная? | Описание |
|---|---|---|---|
| Пользователь | `users` | Нет (глобальная в ячейке) | Учётная запись человека: email, пароль, MFA. Один логин на все клиники ячейки (D-005) |
| Организация (арендатор) | `organizations` | Корень арендатора | Юрлицо/ИП или сеть. Граница изоляции данных, подписки, ролей, нумерации |
| Членство | `memberships` | Да | Доступ пользователя к организации: статус, связь с карточкой сотрудника, `branch_scope` |
| Доступ к филиалам | `membership_branches` | Да | Список филиалов при `branch_scope='selected'` |
| Роли членства | `membership_roles` → `roles` → `role_permissions` | Да | Права `module.resource.action` + scope (`own`/`branch`/`org`) |
| Филиал | `branches` | Да | Локация: часовой пояс, часы работы, кресла, кассы, склады. Единица тарификации (D-011) |
| Сотрудник | `employees` | Да | Кадровая карточка (врач, ассистент…); может существовать без пользователя (врач без доступа в систему) |
| Работа в филиалах | `employee_branches` | Да | Где сотрудник принимает (колонки календаря, графики) |
| Приглашение | `invitations` | Да | Ожидающее членство по email с заранее назначенными ролями и филиалами |

Ключевое различие: **`membership_branches` определяет, что пользователь может видеть и делать (доступ)**, а **`employee_branches` — где сотрудник работает (операционная принадлежность)**. Врач может работать в двух филиалах (`employee_branches`), а иметь доступ ко всем (`branch_scope='all'`) или только к своим.

### 1.2. Диаграмма

```mermaid
erDiagram
    users ||--o{ memberships : "имеет членства"
    organizations ||--o{ memberships : "включает"
    organizations ||--o{ branches : "состоит из"
    memberships ||--o{ membership_branches : "доступ к филиалам (selected)"
    branches ||--o{ membership_branches : ""
    memberships ||--o{ membership_roles : ""
    roles ||--o{ membership_roles : ""
    roles ||--o{ role_permissions : ""
    memberships |o--o| employees : "связан с карточкой"
    employees ||--o{ employee_branches : "работает в"
    branches ||--o{ employee_branches : ""
    organizations ||--o| subscriptions : "одна живая подписка"
    organizations ||--o{ invitations : ""

    users {
        uuid id PK
        citext email UK
        bool is_platform_admin
        text status
    }
    organizations {
        uuid id PK
        citext slug UK
        text status
        char country_code
        timestamptz support_access_until
        timestamptz deleted_at
    }
    memberships {
        uuid id PK
        uuid organization_id FK
        uuid user_id FK
        uuid employee_id FK
        text status
        text branch_scope
        uuid last_branch_id
    }
    branches {
        uuid id PK
        uuid organization_id FK
        text timezone
        jsonb working_hours
    }
```

### 1.3. Сценарии, которые модель обязана поддерживать

1. **Один врач — несколько клиник.** Пользователь `users.id = U` имеет `memberships` в организациях O1 и O2. После входа SPA показывает выбор организации; `POST /auth/switch-organization` выдаёт новый access token с другими `org`/`mid` (api-specification §1.3). Данные O1 и O2 никогда не смешиваются в одном запросе: контекст БД всегда одна организация.
2. **Сеть клиник.** Одна организация, N филиалов; управляющий видит всё (`branch_scope='all'`), администратор — только свой филиал (`selected`).
3. **Врач без доступа в систему.** `employees` без `memberships` — колонка в календаре, исполнитель услуг, но без логина.
4. **Сотрудник уволился.** `memberships.status='left'`, `employees.fired_at`; сессии с этим `mid` инвалидируются (событие `membership.changed` → отзыв в Redis); исторические записи с его `created_by` сохраняются.
5. **Владелец-врач.** Членство с ролями `owner` + `doctor`; права суммируются (user-roles.md §1).

### 1.4. Границы арендатора в одной фразе

> Всё, что имеет `organization_id`, принадлежит ровно одной организации и **физически не может** ссылаться на строку другой организации (составные FK) или быть прочитано в контексте другой организации (RLS). Глобальными в ячейке являются только `users`, auth-таблицы пользователя и справочники схемы `platform` без ПДн.

---

## 2. Слои изоляции (defense in depth)

Принцип: **каждый слой должен самостоятельно предотвращать утечку**, даже если все слои выше него содержат ошибку.

```mermaid
flowchart TB
    subgraph L1["L1. Аутентификация"]
        JWT["JWT claim org/mid<br/>(организация только из токена)"]
    end
    subgraph L2["L2. Контекст запроса"]
        CLS["nestjs-cls TenantContext<br/>orgId, membershipId, branchIds, scope"]
    end
    subgraph L3["L3. Авторизация"]
        PG["PermissionGuard + ScopeResolver<br/>own / branch / org"]
    end
    subgraph L4["L4. Репозитории"]
        REPO["TenantRepository: обязательный where organization_id<br/>+ scope-предикаты"]
    end
    subgraph L5["L5. БД"]
        RLS["RLS ENABLE + FORCE<br/>set_config('app.organization_id', …, true)"]
        FK["Составные FK (organization_id, id)"]
        ROLE["Роли БД без BYPASSRLS"]
    end
    subgraph L6["L6. Периферия"]
        REDIS["Redis: префикс tisi:{cell}:org:{org}:"]
        S3["S3: org/{org_id}/… ключ только из БД"]
        Q["BullMQ: organization_id в конверте задачи"]
        WS["Socket.IO: комнаты org:{org}:…"]
        LOG["Логи/трейсы: org_id в каждой записи"]
    end
    L1 --> L2 --> L3 --> L4 --> L5
    L4 -.-> L6
```

| Угроза | Какой слой останавливает | Что, если слой сломан |
|---|---|---|
| Клиент подставил чужой `organization_id` в тело/query | L1 (организация только из токена, поле в теле игнорируется — api-spec §1.4) | L4 перезаписывает `organization_id` из контекста; L5 `WITH CHECK` отклоняет вставку |
| Разработчик забыл `where organization_id` в запросе | L5 RLS: строки других организаций не видны | Тест «каталог RLS» (§9.2) не даёт смержить таблицу без политики |
| Подставили id чужой записи (IDOR) | L4 + L5: запись не найдена → `404 NOT_FOUND` | Кросс-арендный API-набор (§9.3) ловит в CI |
| Ссылка на чужой объект в FK (например, `patient_id` другой клиники при создании записи) | L5 составной FK | — (БД физически не принимает) |
| Ошибка в фоновой задаче (контекст не установлен) | L5 fail-closed: без `app.organization_id` не видно ни одной строки | Базовый класс `TenantJobProcessor` (§2.8) требует конверт |
| Кэш вернул данные другой организации | L6 префикс ключа с `org_id`, обёртка `TenantCache` | ESLint-правило запрещает прямой доступ к Redis |
| WebSocket-подписка на чужую комнату | L6: имя комнаты строит сервер из токена | Тест подписки (§9.5) |
| Утечка через логи/Sentry | L6: редактирование PII, `org_id` как атрибут, без ПДн | — |

### 2.1. L1 — JWT и контекст организации

Access token (api-specification §1.3) содержит `sub` (user_id), `sid` (session_id), `org` (organization_id), `mid` (membership_id), `amr`. Права в токен не кладутся. При каждом запросе:

1. `AuthGuard` проверяет подпись (Ed25519), `exp`, отзыв сессии (`tisi:{cell}:sess:revoked:{sid}` в Redis).
2. `TenantContextGuard` загружает (из кэша, TTL 60 с) членство `mid` и проверяет: `memberships.organization_id = org`, `memberships.status = 'active'`, `organizations.status` допускает операцию (§5.3), `users.status = 'active'`.
3. Организация **никогда** не берётся из тела, query, заголовка или поддомена. Заголовок `X-Branch-Id` — только филиал внутри уже установленной организации и проверяется на доступность членству.

```ts
// packages/contracts/src/auth/jwt.ts
export const AccessTokenClaims = z.object({
  sub: z.uuid(),            // users.id
  sid: z.uuid(),            // auth_sessions.id
  org: z.uuid(),            // organizations.id — единственный источник арендатора
  mid: z.uuid(),            // memberships.id
  amr: z.array(z.enum(['pwd', 'mfa', 'support'])),
  act: z.object({ sub: z.uuid(), grant: z.uuid() }).optional(), // поддержка (§8)
  iat: z.number(), exp: z.number(),
});
```

### 2.2. L2 — TenantContext на `nestjs-cls`

Контекст живёт в AsyncLocalStorage на всё время запроса/задачи и доступен репозиториям, аудиту, логгеру и Prisma без проброса параметров.

```ts
// apps/api/src/core/tenancy/tenant-context.ts
export interface TenantContext {
  organizationId: string;
  membershipId: string | null;      // null — системная задача
  userId: string | null;
  employeeId: string | null;
  actorType: 'user' | 'system' | 'support' | 'api_key' | 'patient';
  impersonatedBy: string | null;    // users.id сотрудника поддержки
  supportGrantId: string | null;    // DMP-07
  allowedBranchIds: string[] | 'all';
  currentBranchId: string | null;   // из X-Branch-Id после проверки
  cell: string;                     // 'kz1'
  requestId: string;
}

export interface TenantStore extends ClsStore {
  tenant?: TenantContext;
  tx?: Prisma.TransactionClient;    // текущая RLS-транзакция
}

@Injectable()
export class TenantContextService {
  constructor(private readonly cls: ClsService<TenantStore>) {}

  get(): TenantContext {
    const ctx = this.cls.get('tenant');
    if (!ctx) throw new MissingTenantContextError(); // 500 + алерт: это баг, а не ошибка клиента
    return ctx;
  }

  /** Явный запуск кода в контексте организации (worker, scheduler, тесты). */
  runAs<T>(ctx: TenantContext, fn: () => Promise<T>): Promise<T> {
    return this.cls.run(async () => {
      this.cls.set('tenant', ctx);
      return fn();
    });
  }
}
```

```ts
// apps/api/src/core/tenancy/tenant-context.guard.ts
@Injectable()
export class TenantContextGuard implements CanActivate {
  constructor(
    private readonly cls: ClsService<TenantStore>,
    private readonly memberships: MembershipCache,
    private readonly orgs: OrganizationStatusCache,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AuthedRequest>();
    if (isPublicRoute(ctx)) return true;                  // /public/v1/booking — контекст ставит BookingTenantResolver по slug
    const { org, mid, sub, act } = req.auth;              // проверенные claims

    const m = await this.memberships.get(mid);            // tisi:{cell}:org:{org}:membership:{mid}
    if (!m || m.organizationId !== org || m.status !== 'active') throw new UnauthenticatedException();

    const orgState = await this.orgs.get(org);            // tisi:{cell}:org:{org}:status
    assertOrgAllows(orgState, req.method, routeMeta(ctx)); // §5.3: suspended → только чтение/экспорт

    const branchHeader = req.header('x-branch-id') ?? null;
    if (branchHeader && m.branchScope === 'selected' && !m.branchIds.includes(branchHeader)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', details: { scope: 'branch' } });
    }

    this.cls.set('tenant', {
      organizationId: org, membershipId: mid, userId: sub, employeeId: m.employeeId,
      actorType: act ? 'support' : 'user', impersonatedBy: act?.sub ?? null, supportGrantId: act?.grant ?? null,
      allowedBranchIds: m.branchScope === 'all' ? 'all' : m.branchIds,
      currentBranchId: branchHeader, cell: env.CELL_CODE, requestId: req.id,
    });
    return true;
  }
}
```

### 2.3. L3 — права и scope

`PermissionGuard` по метаданным `@RequirePermission('patients.patient.read')` вычисляет эффективный scope (максимальный из ролей: `org > branch > own`, database-design §3.4) и кладёт в CLS `ResolvedScope`. Политика в сервисе применяет scope к конкретным объектам (§4). Нет права → `403 FORBIDDEN`; объект вне scope → `404 NOT_FOUND` (не раскрываем существование, RBAC-T01).

### 2.4. L4 — репозитории с обязательным tenant-scope

Правила:

1. Все запросы к арендным таблицам идут через `TenantPrisma.client` — клиент транзакции, в которой уже выполнен `set_config` (см. §2.5). Глобальный `PrismaService` недоступен модулям (не экспортируется из `DatabaseModule`); Semgrep-правило (§9.6) запрещает импорт.
2. Репозиторий **всегда** добавляет `organization_id` из контекста в `where` и в `data` (даже при наличии RLS) — это делает планы запросов предсказуемыми (индексы начинаются с `organization_id`) и даёт второй контур.
3. Поиск по id — только `findFirst({ where: { id, organization_id } })`, никогда `findUnique({ where: { id } })` без организации.

```ts
// apps/api/src/core/tenancy/tenant-repository.ts
export abstract class TenantRepository {
  constructor(protected readonly db: TenantPrisma, protected readonly ctx: TenantContextService) {}

  protected get tx() { return this.db.client; }
  protected get orgId() { return this.ctx.get().organizationId; }

  /** where c обязательной организацией: невозможно забыть. */
  protected scoped<W extends object>(where: W): W & { organization_id: string } {
    return { ...where, organization_id: this.orgId };
  }

  /** data для create: organization_id из контекста перезаписывает любое входящее значение. */
  protected withOrg<D extends object>(data: D): Omit<D, 'organization_id'> & { organization_id: string } {
    const { organization_id: _ignored, ...rest } = data as D & { organization_id?: string };
    return { ...rest, organization_id: this.orgId };
  }
}

// пример
@Injectable()
export class PatientRepository extends TenantRepository {
  findById(id: string, scope: ResolvedScope) {
    return this.tx.patient.findFirst({
      where: this.scoped({ id, merged_into_patient_id: null, ...patientScopeWhere(scope) }),
    });
  }
}
```

### 2.5. L5 — PostgreSQL: RLS, контекст транзакции, составные FK, роли

#### 2.5.1. Функция текущего арендатора и шаблон политики

Шаблон database-design §1.5 сохраняется, с уточнением: после первого `set_config(..., true)` в сессии (а соединения переиспользуются PgBouncer) параметр `app.organization_id` вне транзакции возвращает **пустую строку**, а не NULL, и `''::uuid` бросает ошибку. Это тоже fail-closed, но шумно. Поэтому политики используют функцию:

```sql
CREATE FUNCTION current_org_id() RETURNS uuid
LANGUAGE sql STABLE PARALLEL SAFE AS
$$ SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid $$;

-- шаблон для КАЖДОЙ арендной таблицы (генерируется миграцией-хелпером)
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments FORCE ROW LEVEL SECURITY;      -- действует и на владельца таблицы
CREATE POLICY tenant_isolation ON appointments
  AS PERMISSIVE FOR ALL TO tisi_app, tisi_worker
  USING (organization_id = current_org_id())
  WITH CHECK (organization_id = current_org_id());
```

`STABLE`-функция вычисляется один раз на запрос, предикат `organization_id = const` использует индексы, у которых `organization_id` — первая колонка (все индексы database-design построены так).

Для представлений схемы `reporting` (`receivables_aging`, `treatment_plan_funnel`) обязательно `WITH (security_invoker = true)` (PG15+), иначе view выполняется с правами владельца и обходит RLS. Материализованные представления RLS не поддерживают, поэтому агрегаты `reporting.daily_*` — обычные таблицы с RLS (как и указано в database-design §18).

#### 2.5.2. Установка контекста в транзакции

`SET LOCAL` не принимает bind-параметры, поэтому используется эквивалент `set_config(name, value, is_local => true)`. Значение живёт до конца транзакции и **совместимо с PgBouncer в transaction mode**: следующий клиент того же серверного соединения контекста не унаследует.

```ts
// apps/api/src/core/database/tenant-prisma.ts
@Injectable()
export class TenantPrisma {
  constructor(private readonly prisma: PrismaService, private readonly cls: ClsService<TenantStore>) {}

  get client(): Prisma.TransactionClient {
    const tx = this.cls.get('tx');
    if (!tx) throw new MissingTenantTransactionError(); // запрос к арендной таблице вне run() — баг
    return tx;
  }

  async run<T>(fn: () => Promise<T>, opts: { readOnly?: boolean; timeoutMs?: number } = {}): Promise<T> {
    const ctx = this.cls.get('tenant');
    if (!ctx) throw new MissingTenantContextError();
    if (this.cls.get('tx')) return fn();                  // вложенный вызов — та же транзакция

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        SELECT set_config('app.organization_id', ${ctx.organizationId}, true),
               set_config('app.user_id',         ${ctx.userId ?? ''}, true),
               set_config('app.membership_id',   ${ctx.membershipId ?? ''}, true),
               set_config('app.actor_type',      ${ctx.actorType}, true),
               set_config('app.request_id',      ${ctx.requestId}, true)`;
      if (opts.readOnly) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return this.cls.runWith({ ...this.cls.get(), tx }, fn);
    }, { maxWait: 2_000, timeout: opts.timeoutMs ?? 10_000, isolationLevel: 'ReadCommitted' });
  }
}
```

`app.user_id`, `app.actor_type`, `app.request_id` читаются триггерами (`set_updated_at()`, `appointment_status_history`, журналы) для заполнения `created_by`/`updated_by` и корреляции с аудитом. `TransactionInterceptor` (см. [backend-architecture.md](backend-architecture.md)) оборачивает каждый HTTP-обработчик в `TenantPrisma.run()`; для `GET` — `readOnly: true`.

#### 2.5.3. Составные внешние ключи

Каждая арендная таблица имеет `UNIQUE (organization_id, id)`, каждый FK между арендными таблицами — составной (database-design §1.3):

```sql
ALTER TABLE patients     ADD CONSTRAINT ux_patients__org_id     UNIQUE (organization_id, id);
ALTER TABLE employees    ADD CONSTRAINT ux_employees__org_id    UNIQUE (organization_id, id);
ALTER TABLE appointments
  ADD CONSTRAINT fk_appointments__patient
      FOREIGN KEY (organization_id, patient_id) REFERENCES patients (organization_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_appointments__doctor
      FOREIGN KEY (organization_id, doctor_id)  REFERENCES employees (organization_id, id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_appointments__branch
      FOREIGN KEY (organization_id, branch_id)  REFERENCES branches (organization_id, id) ON DELETE RESTRICT;
```

`MATCH SIMPLE` (по умолчанию): при `patient_id IS NULL` (блокировка времени) FK не проверяется — корректно. Ссылки на глобальные объекты (`users.id` в `created_by`, `platform.tooth_conditions.code`) — обычные FK.

Prisma не умеет объявлять составной FK, если один из столбцов участвует в нескольких отношениях, «красиво»; поэтому в `schema.prisma` связи описываются через `@relation(fields: [organization_id, patient_id], references: [organization_id, id])` там, где это поддерживается, а остальные FK создаются в SQL-части той же миграции (D-003: «то, чего Prisma не умеет, — в SQL той же миграции»).

#### 2.5.4. Роли БД

Роли из database-design §1.7, с уточнением политик:

| Роль | Используется | RLS | Ключевые права |
|---|---|---|---|
| `tisi_owner` | только CI-миграции | владелец (FORCE RLS действует и на него при DML) | DDL; не используется приложением, пароль только в CI-секрете |
| `tisi_app` | процесс `api` | `NOBYPASSRLS`, политика `tenant_isolation` | DML на арендные таблицы; `SELECT` на справочники `platform.*`; без `UPDATE/DELETE/TRUNCATE` на журналы |
| `tisi_worker` | процессы `worker`, `scheduler` | как `tisi_app`; контекст на каждую задачу | + `EXECUTE` на функции-сканеры схемы `ops` (§2.5.5) |
| `tisi_platform` | `PlatformAdminModule`, биллинг | своя политика `platform_billing` только на `organizations`, `subscriptions`, `subscription_invoices`, `subscription_payments` | **нет GRANT** на медицинские, пациентские, финансовые таблицы клиник |
| `tisi_readonly_reporting` | BI (этап C) | политика по организации-клиенту BI-ключа | `SELECT` на `reporting` |
| `tisi_audit_reader` | расследования | — | `SELECT` на `audit.audit_logs` |

```sql
CREATE ROLE tisi_app      LOGIN NOBYPASSRLS NOSUPERUSER NOCREATEDB NOCREATEROLE;
CREATE ROLE tisi_worker   LOGIN NOBYPASSRLS NOSUPERUSER;
CREATE ROLE tisi_platform LOGIN NOBYPASSRLS NOSUPERUSER;

ALTER ROLE tisi_app    SET statement_timeout = '15s';
ALTER ROLE tisi_app    SET idle_in_transaction_session_timeout = '20s';
ALTER ROLE tisi_worker SET statement_timeout = '120s';
ALTER ROLE tisi_app    SET lock_timeout = '5s';

-- биллинг платформы видит все организации, но только эти таблицы
GRANT SELECT, UPDATE (status, trial_ends_at) ON organizations TO tisi_platform;
GRANT SELECT, INSERT, UPDATE ON subscriptions, subscription_invoices, subscription_payments TO tisi_platform;
CREATE POLICY platform_billing ON subscriptions TO tisi_platform USING (true) WITH CHECK (true);
CREATE POLICY platform_billing ON organizations TO tisi_platform USING (true);
-- на patients, medical_records, invoices и т.д. у tisi_platform нет ни GRANT, ни политики → permission denied
```

#### 2.5.5. Межарендные сканы фоновых задач

Часть cron-задач по природе межарендная: `messages.dispatch-due` ищет созревшие `outbound_messages` во **всех** организациях. Давать `tisi_worker` `BYPASSRLS` нельзя. Решение — узкие функции-сканеры `SECURITY DEFINER` в отдельной схеме `ops`, которые возвращают **только пары `(organization_id, id)`**, а обработка идёт по одной организации с установленным контекстом:

```sql
CREATE SCHEMA ops AUTHORIZATION tisi_owner;

CREATE FUNCTION ops.claim_due_messages(p_limit int, p_per_org int)
RETURNS TABLE (organization_id uuid, id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH ranked AS (
    SELECT m.organization_id, m.id,
           row_number() OVER (PARTITION BY m.organization_id ORDER BY m.scheduled_at) AS rn
    FROM outbound_messages m
    JOIN organizations o ON o.id = m.organization_id AND o.status IN ('trial','active','past_due')
    WHERE m.status = 'scheduled' AND m.scheduled_at <= now()
  )
  SELECT organization_id, id FROM ranked WHERE rn <= p_per_org   -- справедливость между арендаторами (§6.3)
  ORDER BY rn LIMIT p_limit
$$;
REVOKE ALL ON FUNCTION ops.claim_due_messages(int,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.claim_due_messages(int,int) TO tisi_worker;
```

Правила для схемы `ops`: функции возвращают только идентификаторы; любая новая функция проходит обязательное ревью архитектора (CODEOWNERS на `apps/api/prisma/sql/ops/**`); каждая покрыта тестом «не возвращает контентных колонок».

### 2.6. L6a — Redis

Все ключи — с префиксом ячейки; арендные — с префиксом организации. Прямой доступ к `ioredis` разрешён только в `core/cache`; модули используют `TenantCache`, который сам строит ключ.

| Назначение | Ключ | TTL |
|---|---|---|
| Эффективные права (`perm:{membership_id}` из database-design §3.4) | `tisi:{cell}:org:{org}:perm:{membership_id}` | 10 мин, инвалидация по `rbac.changed` |
| Членство | `tisi:{cell}:org:{org}:membership:{mid}` | 60 с, инвалидация по `membership.changed` |
| Статус организации и фичи тарифа | `tisi:{cell}:org:{org}:status`, `…:features` | 60 с, инвалидация по `subscription.changed`, `organization.suspended` |
| Блокировка редактирования карточки | `tisi:{cell}:org:{org}:lock:patient:{patient_id}` | 90 с, продлевается heartbeat |
| Rate limit организации | `tisi:{cell}:rl:org:{org}:{bucket}` | окно |
| Rate limit пользователя | `tisi:{cell}:rl:user:{user_id}:{bucket}` | окно |
| Семафоры тяжёлых очередей | `tisi:{cell}:org:{org}:sem:{queue}` | 15 мин (страховка) |
| Отозванные сессии (уровень пользователя, не арендатора) | `tisi:{cell}:sess:revoked:{sid}` | до `exp` refresh |
| Глобальные справочники (`platform.plans`, `tooth_conditions`) | `tisi:{cell}:global:{name}` | 1 ч |
| BullMQ | `tisi:{cell}:bull:{queue}:…` | — |

```ts
// apps/api/src/core/cache/tenant-cache.ts
@Injectable()
export class TenantCache {
  constructor(@InjectRedis() private readonly redis: Redis, private readonly ctx: TenantContextService) {}
  private key(k: string) { const { cell, organizationId } = this.ctx.get(); return `tisi:${cell}:org:${organizationId}:${k}`; }
  async getJson<T>(k: string, schema: z.ZodType<T>) { const v = await this.redis.get(this.key(k)); return v ? schema.parse(JSON.parse(v)) : null; }
  setJson(k: string, v: unknown, ttlSec: number) { return this.redis.set(this.key(k), JSON.stringify(v), 'EX', ttlSec); }
  /** Удаление всех ключей арендатора — при удалении организации и смене ячейки. */
  async purgeTenant(orgId: string) { /* SCAN MATCH tisi:{cell}:org:{orgId}:* COUNT 1000 + UNLINK пачками */ }
}
```

Redis Cluster в MVP не используется. Если понадобится, хэш-теги `{org:…}` **не** применяем: они сажают всю организацию в один слот и создают горячий шард у крупного арендатора.

### 2.7. L6b — S3-хранилище

- Ключ объекта: `org/{org_id}/{yyyy}/{mm}/{uuid}` (`files.storage_key`, database-design §15); превью: `org/{org_id}/thumbs/{uuid}.webp`; экспорт: бакет `tisi-{cell}-exports`, ключ `org/{org_id}/exports/{data_export_id}.zip`.
- **Ключ никогда не приходит от клиента.** Клиент оперирует `file_id`; `FilesService` читает строку `files` под RLS (чужой `file_id` → 404), проверяет, что `storage_key` начинается с `org/{ctx.organizationId}/` (assert, второй контур), и только тогда подписывает URL (presigned PUT 15 мин / GET 5 мин, api-spec §1.11).
- Бакеты на ячейку: `tisi-kz1-files` (версионирование, object lock не используется — удаление ПДн по запросу должно быть возможно), `tisi-kz1-exports` (lifecycle: удаление через 7 дней), `tisi-kz1-backups` (отдельная учётная запись провайдера, иммутабельность/WORM, если провайдер поддерживает).

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Sid": "DenyInsecureTransport", "Effect": "Deny", "Principal": "*", "Action": "s3:*",
      "Resource": ["arn:aws:s3:::tisi-kz1-files", "arn:aws:s3:::tisi-kz1-files/*"],
      "Condition": { "Bool": { "aws:SecureTransport": "false" } } },
    { "Sid": "AppOnlyOrgPrefix", "Effect": "Allow",
      "Principal": { "AWS": "arn:aws:iam::kz1:user/tisi-app" },
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::tisi-kz1-files/org/*" },
    { "Sid": "DenyPublicAcl", "Effect": "Deny", "Principal": "*", "Action": "s3:PutObjectAcl",
      "Resource": "arn:aws:s3:::tisi-kz1-files/*" }
  ]
}
```

Насколько полно казахстанские S3-совместимые провайдеры поддерживают IAM-политики уровня AWS — **[гипотеза, проверить при выборе провайдера]**. Если поддержка неполная, изоляция по префиксу обеспечивается только приложением (presign только через `FilesService`). Это приемлемо, потому что учётные данные S3 есть только у `api`/`worker`, а клиент получает лишь подписанные URL на один объект.

### 2.8. L6c — очереди BullMQ

Каждая задача несёт конверт с организацией. Обработчик сам в контекст не «проваливается»: базовый класс восстанавливает `TenantContext` и открывает RLS-транзакцию.

```ts
// packages/contracts/src/jobs/envelope.ts
export const JobEnvelope = z.object({
  organizationId: z.uuid(),
  actor: z.object({
    type: z.enum(['user', 'system', 'support', 'api_key', 'patient']),
    userId: z.uuid().nullable(), membershipId: z.uuid().nullable(),
  }),
  requestId: z.string(),        // корреляция с исходным HTTP-запросом
  traceparent: z.string().optional(),
  eventId: z.uuid().optional(), // outbox_events.id для идемпотентности (DMP-01 processed_events)
});
export type JobEnvelope = z.infer<typeof JobEnvelope>;

// apps/api/src/core/queue/tenant-job.processor.ts
export abstract class TenantJobProcessor<P> extends WorkerHost {
  constructor(private readonly tenant: TenantContextService, private readonly db: TenantPrisma,
              private readonly payloadSchema: z.ZodType<P>) { super(); }

  async process(job: Job<JobEnvelope & { payload: unknown }>) {
    const env = JobEnvelope.parse(job.data);                    // нет organizationId → задача падает, не выполняется
    const payload = this.payloadSchema.parse(job.data.payload);
    await assertOrgActiveForJobs(env.organizationId, job.queueName); // приостановленным — не шлём сообщения и т.п.
    return this.tenant.runAs(systemContext(env), () => this.db.run(() => this.handle(payload, job)));
  }
  protected abstract handle(payload: P, job: Job): Promise<unknown>;
}
```

- `jobId` всегда содержит организацию и бизнес-ключ: `${orgId}:${outboundMessageId}` — дедупликация не может склеить задачи разных арендаторов.
- В payload — только идентификаторы, без ПДн (Redis не шифрован на уровне данных; ПДн читаются из БД в обработчике). Исключение — нет.
- Повторы и DLQ — см. [system-architecture.md](system-architecture.md) §«Очереди»; провалившиеся задачи видны в админке платформы **без payload** (только `jobId`, очередь, ошибка).

### 2.9. L6d — WebSocket

- Handshake: `auth.token` — тот же access token; сервер извлекает `org`, `mid`, проверяет членство (как `TenantContextGuard`). Соединение автоматически вступает в `org:{org}:user:{mid}` и `org:{org}:broadcast`.
- `emit('subscribe', { room: 'calendar', branch_id, date_from, date_to })` — клиент передаёт **тип** комнаты и параметры, а не её имя. Сервер проверяет `appointments.appointment.read` и доступность `branch_id` членству, ограничивает диапазон (≤ 31 день) и сам строит имена `org:{org}:branch:{branch_id}:calendar:{date}`.
- `org:{org}:patient:{patient_id}` — только если `patients.patient.read` в scope проходит для этого пациента (тот же `patientScopeWhere`).
- OutboxRelay публикует событие в комнату, имя которой строится из `outbox_events.organization_id` и `branch_id` (DMP-02), а не из payload.
- При `rbac.changed`/`membership.changed` сервер принудительно выводит сокеты членства из всех комнат и шлёт `rbac.changed`; клиент переподписывается с новыми правами.

```ts
@SubscribeMessage('subscribe')
async onSubscribe(@ConnectedSocket() s: TenantSocket, @MessageBody() body: unknown) {
  const req = SubscribeRequest.parse(body);                    // { room: 'calendar' | 'patient' | 'ops', ... }
  const { org, mid } = s.data.auth;
  const scope = await this.permissions.resolve(mid, 'appointments.appointment.read');
  if (req.room === 'calendar') {
    if (!scope || !branchAllowed(scope, req.branch_id)) return { ok: false, code: 'FORBIDDEN' };
    for (const d of eachDate(req.date_from, req.date_to, { maxDays: 31 })) {
      await s.join(`org:${org}:branch:${req.branch_id}:calendar:${d}`);
    }
  }
  return { ok: true };
}
```

### 2.10. L6e — логи, трейсы, метрики, ошибки

| Канал | Что пишем об арендаторе | Чего не пишем |
|---|---|---|
| Логи (pino → Loki) | `org_id`, `mid`, `branch_id`, `request_id`, `actor_type`, `cell` — полями JSON. В Loki `org_id` — **structured metadata**, не label (кардинальность) | ФИО, телефоны, ИИН, тексты медзаписей, тела сообщений — редактируются (`redact` pino) |
| Трейсы (OTel → Tempo) | атрибуты span `tisi.organization_id`, `tisi.membership_id`, `tisi.cell` | SQL с параметрами (только шаблон запроса) |
| Метрики (Prometheus) | агрегаты по очередям/эндпоинтам; по организации — только top-N в отдельной метрике с ограниченной кардинальностью (`tisi_tenant_requests_total{org_bucket}`) или через логи | `org_id` как label у высокочастотных метрик |
| Sentry | тег `org_id`, `request_id`; `beforeSend` вырезает тело запроса и query | ПДн (Sentry может быть вне РК — D-003) |
| Аудит (`audit.audit_logs`) | полный контекст (actor, `impersonated_by`, `patient_id`) — это не лог, а юридический журнал в РК | — |

```ts
// apps/api/src/core/logging/logger.module.ts
LoggerModule.forRootAsync({
  inject: [ClsService],
  useFactory: (cls: ClsService<TenantStore>) => ({
    pinoHttp: {
      mixin: () => {
        const t = cls.get('tenant');
        return t ? { org_id: t.organizationId, mid: t.membershipId, branch_id: t.currentBranchId,
                     actor_type: t.actorType, cell: t.cell } : { cell: env.CELL_CODE };
      },
      redact: { paths: ['req.headers.authorization', 'req.headers.cookie', '*.iin', '*.phone',
                        '*.first_name', '*.last_name', '*.body', '*.content'], censor: '[redacted]' },
    },
  }),
});
```

---

## 3. Что общее для сети, что — для филиала, что — для склада

Ответ на требование ТЗ 6.13 («что общее для сети, что изолировано в филиале»). «Уровень» — граница, по которой объект принадлежит и фильтруется; изоляция между организациями действует всегда.

| Объект | Уровень | Таблицы | Правило |
|---|---|---|---|
| Пациент, контакты, предупреждения, анамнез, согласия | **Организация (сеть)** | `patients`, `patient_*` | Один пациент — одна карточка на сеть; `home_branch_id` — только для отчётов и значений по умолчанию. Номер карты — `number_sequences('patient_card')` на организацию (или на филиал по настройке) |
| Зубная формула, медзаписи, планы лечения | Организация (следует за пациентом) | `dental_chart_events`, `tooth_states`, `medical_records`, `treatment_plans` | Пациент, лечившийся в двух филиалах, имеет одну формулу и одну историю. `branch_id` записи — место оказания; видимость — по scope (врач `own`, ассистент `branch`) |
| Записи на приём, лист ожидания | **Филиал** | `appointments`, `waitlist_entries` | Календарь строится по филиалу; exclusion-ограничения — по врачу/креслу/пациенту в рамках организации (пациент не может быть одновременно в двух филиалах) |
| Кабинеты, кресла, нерабочие дни | Филиал | `rooms`, `chairs`, `branch_closures` | — |
| Сотрудник (кадровая карточка) | Организация | `employees`, `employee_specializations` | Один врач — одна карточка в сети |
| Где сотрудник работает | Сотрудник × филиал | `employee_branches`, `work_schedules`, `work_shifts` | График — на пару (сотрудник, филиал); `work_shifts` EXCLUDE по сотруднику во всей организации (нельзя стоять в двух филиалах одновременно) |
| Доступ пользователя | Членство × филиал | `memberships.branch_scope`, `membership_branches` | `all` или перечень филиалов |
| Роли и права | Организация | `roles`, `role_permissions` | — |
| Услуги и категории | Организация | `services`, `service_categories` | Единый каталог сети |
| Прайс-листы | Организация **или** филиал | `price_lists.branch_id NULL` | `NULL` — для всех филиалов; филиальный прайс перекрывает общий по `is_default` в филиале |
| Счета, оплаты, возвраты | **Филиал** | `invoices`, `payments`, `refunds` | Документ принадлежит филиалу, где оказана услуга/принята оплата; номера — по организации или по филиалу (настройка `number_sequences.branch_id`) |
| Лицевой счёт пациента (долг/депозит) | Организация, с разрезом по филиалу | `patient_ledger_entries.branch_id`, `patient_balances` | Баланс пациента сетевой (долг виден в любом филиале); отчёты по дебиторке — по `branch_id` записей журнала |
| Кассы, смены, кассовые операции, расходы | Филиал | `cash_registers`, `cash_shifts`, `cash_transactions`, `expenses` | Касса принадлежит филиалу; фискальное устройство — кассе (DMP-08) |
| Способы оплаты | Организация, с привязкой к кассе | `payment_methods.cash_register_id` | — |
| Номенклатура склада, поставщики | Организация | `inventory_items`, `inventory_categories`, `suppliers` | Единый каталог |
| Остатки, партии, движения | **Склад** | `warehouses.branch_id`, `stock_balances`, `stock_movements` | Остаток — на складе (основной склад филиала, склады кабинетов); перемещение между филиалами — `stock_transfers` |
| Закупки | Склад | `purchase_orders.warehouse_id` | — |
| Каналы сообщений | Организация **или** филиал | `message_channels.branch_id NULL` | Свой WhatsApp-номер у филиала или общий |
| Шаблоны сообщений, правила автоматизации | Организация (+ фильтр по филиалу в `conditions`) | `message_templates`, `automation_rules` | — |
| Онлайн-запись | Организация **или** филиал | `online_booking_settings.branch_id NULL` | URL `book.tisi.kz/<org slug>`, выбор филиала на странице |
| Лиды, воронки | Организация (`leads.branch_id NULL`) | `leads`, `pipelines` | Лид может быть не привязан к филиалу до записи |
| Задачи, recall | Организация (исполнитель — членство) | `tasks`, `recalls` | — |
| Шаблоны документов | Организация | `document_templates` | Реквизиты — из `branches.legal_entity`, если у филиала своё юрлицо |
| Настройки | Организация + филиал | `organizations.settings`; `branches.timezone`, `working_hours`, `locale`, `legal_entity` | Часовой пояс — всегда у филиала (D-006) |
| Подписка | Организация, тарификация по филиалам | `subscriptions.branches_count` | — |
| Зарплата | Организация, период — опционально по филиалу | `payroll_periods.branch_id NULL` | — |
| Отчёты | Филиал + свод сети | `reporting.daily_branch_metrics` | Сетевая аналитика — Professional+ (`multi_branch_analytics`) |
| Аудит | Организация | `audit.audit_logs.branch_id` | — |

**Межфилиальные расчёты.** Пациент может оплатить в филиале B долг по счёту филиала A: платёж принадлежит филиалу B (деньги в его кассе), распределение (`payment_allocations`) закрывает счёт A. Отчёт «межфилиальные расчёты» строится по парам `payments.branch_id ≠ invoices.branch_id`. Разрешение такого распределения — настройка организации (см. «Открытые вопросы»).

---

## 4. Применение scope (`own` / `branch` / `org`) в запросах

RLS отвечает только за организацию. Филиалы и «свои» объекты фильтруются в приложении: права динамичны (кастомные роли), правила `own` зависят от сущности, а RLS-политика с подзапросами по `appointments` для каждой строки пациента была бы дорогой и плохо отлаживаемой. Ограничительные (`RESTRICTIVE`) RLS-политики по филиалу для финансовых таблиц — кандидат этапа C (Could), через GUC `app.branch_ids`.

### 4.1. Разрешение scope

```ts
export type ResolvedScope =
  | { kind: 'org' }
  | { kind: 'branch'; branchIds: string[] }                      // доступные членству филиалы
  | { kind: 'own'; employeeId: string; branchIds: string[] };

export function resolveScope(perm: EffectivePermission, m: MembershipCtx): ResolvedScope {
  const branchIds = m.branchScope === 'all' ? m.allOrgBranchIds : m.branchIds;
  switch (perm.scope) {
    case 'org':    return { kind: 'org' };
    case 'branch': return { kind: 'branch', branchIds };
    case 'own':
      if (!m.employeeId) throw new ForbiddenException({ code: 'FORBIDDEN', details: { reason: 'NO_EMPLOYEE_CARD' } });
      return { kind: 'own', employeeId: m.employeeId, branchIds };
  }
}
```

### 4.2. Предикаты по типам ресурсов

**Ресурсы филиала** (`appointments`, `invoices`, `payments`, `cash_shifts`, `expenses`, `warehouses`…):

| Scope | SQL-предикат |
|---|---|
| `org` | — (только RLS) |
| `branch` | `branch_id = ANY($branch_ids)` |
| `own` | `branch_id = ANY($branch_ids) AND doctor_id = $employee_id` (для записей; для счетов — `doctor_id`, для лидов/задач — `assignee_membership_id = $mid`) |

**Пациент и всё, что «висит» на пациенте** (формула, медзаписи, планы, файлы):

```sql
-- scope = own (врач): пациенты, у которых была/есть запись к врачу, план от врача, или он лечащий
SELECT p.* FROM patients p
WHERE p.organization_id = current_org_id()
  AND p.merged_into_patient_id IS NULL
  AND (
        p.primary_doctor_id = $1
     OR EXISTS (SELECT 1 FROM appointments a
                WHERE a.organization_id = p.organization_id AND a.patient_id = p.id AND a.doctor_id = $1)
     OR EXISTS (SELECT 1 FROM treatment_plans tp
                WHERE tp.organization_id = p.organization_id AND tp.patient_id = p.id AND tp.doctor_id = $1)
  );

-- scope = branch (ассистент): пациенты филиалов членства
  AND ( p.home_branch_id = ANY($2)
     OR EXISTS (SELECT 1 FROM appointments a
                WHERE a.organization_id = p.organization_id AND a.patient_id = p.id AND a.branch_id = ANY($2)) );
```

Для экрана «Мои пациенты» и поиска врача с тысячами записей EXISTS-подзапросы дороги. Предлагается проекция `patient_care_links (organization_id, patient_id, employee_id, branch_id, last_seen_at)`, которую поддерживают обработчики `appointment.created`, `treatment_plan.presented` (см. MT-P1 в конце документа).

**Настройки, влияющие на scope** (user-roles.md): `doctors_see_all_patients=true` расширяет `patients.patient.read` врача до `org`; `hide_other_doctors_patients` маскирует ФИО в чужих записях календаря на уровне сериализатора (запись видна как «Занято»), а не фильтром.

```ts
export function patientScopeWhere(s: ResolvedScope): Prisma.PatientWhereInput {
  switch (s.kind) {
    case 'org': return {};
    case 'branch': return { OR: [
      { home_branch_id: { in: s.branchIds } },
      { appointments: { some: { branch_id: { in: s.branchIds } } } },
    ] };
    case 'own': return { OR: [
      { primary_doctor_id: s.employeeId },
      { appointments: { some: { doctor_id: s.employeeId } } },
      { treatment_plans: { some: { doctor_id: s.employeeId } } },
    ] };
  }
}
```

### 4.3. Создание объектов в филиале

`branch_id` передаётся в теле явно и проверяется: `scope.kind === 'org' || scope.branchIds.includes(body.branch_id)`, иначе `403 FORBIDDEN` с `details.scope = 'branch'` (RBAC-T02). Составной FK `(organization_id, branch_id)` гарантирует, что филиал принадлежит организации.

---

## 5. Жизненный цикл арендатора

### 5.1. Состояния `organizations.status`

Значения — из database-design §2.1: `trial`, `active`, `past_due`, `suspended`, `cancelled`, `deleted`. Статус подписки (`subscriptions.status`) — отдельная сущность биллинга; статус организации — производная для доступа.

```mermaid
stateDiagram-v2
    [*] --> trial: регистрация (trial_ends_at = +14 дней)
    trial --> active: оплата подписки
    trial --> suspended: trial_ends_at прошёл без оплаты
    active --> past_due: период закончился, платёж не прошёл
    past_due --> active: оплата
    past_due --> suspended: прошёл grace-период (7 дней, настраивается платформой)
    suspended --> active: оплата (reactivate)
    active --> cancelled: владелец отменил, cancel_at_period_end, период истёк
    suspended --> cancelled: 60 дней без оплаты
    cancelled --> active: повторная подписка (данные сохранены)
    trial --> deleted: владелец удалил аккаунт
    active --> deleted: владелец удалил аккаунт
    suspended --> deleted
    cancelled --> deleted: владелец удалил / истёк срок хранения неактивного аккаунта
    deleted --> active: восстановление в течение 30 дней (только через поддержку)
    deleted --> [*]: purge через 30 дней (tenants.purge-deleted)
```

### 5.2. Что разрешено в каждом статусе

| Статус | Вход | Чтение | Запись | Сообщения пациентам и автоматизации | Онлайн-запись | Экспорт | Ответ API на запись |
|---|---|---|---|---|---|---|---|
| `trial`, `active` | да | да | да | да | да | да | — |
| `past_due` | да + баннер | да | да | да | да | да | — |
| `suspended` | да + блокирующий баннер | да | **нет**, кроме оплаты подписки, экспорта, управления пользователями владельцем | **стоп** (запланированные → `cancelled` с `last_error='ORG_SUSPENDED'` при наступлении времени) | страница «временно недоступна» | да | `403 SUBSCRIPTION_INACTIVE` |
| `cancelled` | только владелец | да (только владелец) | нет | стоп | выключена | да | `403 SUBSCRIPTION_INACTIVE` |
| `deleted` | нет (владелец — только экран «аккаунт удаляется», скачать экспорт, отменить через поддержку) | нет | нет | стоп | выключена | готовый экспорт — по ссылке | `403 SUBSCRIPTION_INACTIVE` / `401` |

Приостановленная организация продолжает **принимать** входящие вебхуки провайдеров (статусы доставки, оплаты Kaspi по уже выставленным счетам): деньги пациента нельзя потерять. Обработка — в штатном режиме.

```ts
// apps/api/src/core/tenancy/org-status.policy.ts
const WRITE_ALLOWED_WHEN_SUSPENDED = new Set([
  'org.subscription.manage', 'org.export.full', 'staff.invitation.manage', 'rbac.membership.assign',
]);
export function assertOrgAllows(o: OrgState, method: string, meta: RouteMeta) {
  if (o.status === 'deleted') throw new SubscriptionInactiveException();
  const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  if ((o.status === 'suspended' || o.status === 'cancelled') && isWrite
      && !(meta.permission && WRITE_ALLOWED_WHEN_SUSPENDED.has(meta.permission))) {
    throw new SubscriptionInactiveException(); // 403 SUBSCRIPTION_INACTIVE
  }
}
```

### 5.3. Создание организации (регистрация клиники)

Организация создаётся в одной транзакции. Хитрость с RLS: `id` новой организации генерируется приложением (uuidv7), **до вставки** устанавливается `app.organization_id = new_id`, поэтому `WITH CHECK` всех вставок проходит без обхода RLS.

```mermaid
sequenceDiagram
    autonumber
    participant SPA as SPA (app.tisi.kz)
    participant API as api: AuthController / TenantLifecycleService
    participant DIR as directory (id.tisi.app)
    participant DB as PostgreSQL kz1
    participant OB as OutboxRelay (worker)
    participant Q as BullMQ

    SPA->>API: POST /auth/register {email, password, clinic_name, slug?, country=KZ}
    API->>DIR: POST /v1/slugs/reserve {slug, cell=kz1} (TTL 10 мин)
    DIR-->>API: 201 reservation_id (или 409 SLUG_TAKEN → предложить вариант)
    API->>DB: BEGIN
    API->>DB: INSERT users (email, password_hash argon2id, status=active)
    API->>DB: set_config('app.organization_id', :new_org_id, true)
    API->>DB: INSERT organizations (id=:new_org_id, status='trial', trial_ends_at=now()+14d)
    API->>DB: INSERT roles ×7 (копии системных) + role_permissions
    API->>DB: INSERT branches (первый филиал, timezone Asia/Almaty)
    API->>DB: INSERT memberships (owner, branch_scope='all') + membership_roles(owner)
    API->>DB: INSERT number_sequences (patient_card, invoice, payment, …)
    API->>DB: INSERT payment_methods, cash_registers, message_templates, document_templates (системные)
    API->>DB: INSERT subscriptions (status='trialing', plan=standard-trial)
    API->>DB: INSERT outbox_events (organization.created)
    API->>DB: COMMIT
    API->>DIR: POST /v1/slugs/{reservation_id}/confirm {organization_id}
    API-->>SPA: 201 + access token (org, mid) + refresh cookie
    OB->>Q: domain-events: organization.created
    Q->>API: mail-system (подтверждение email), reports-aggregate (инициализация), schedules-generate
```

- Подтверждение слага в каталоге после коммита идемпотентно; если оно не прошло (сеть), задача `domain-events` по `organization.created` повторяет `confirm`. Неподтверждённые резервации истекают через 10 минут. Пока каталог не введён (этап A, единственная ячейка), уникальность слага обеспечивает `ux_organizations__slug` в БД ячейки.
- Онбординг (мастер настройки: филиалы, кресла, сотрудники, прайс, импорт) хранит прогресс в `organizations.onboarding_state`.
- Приглашённый сотрудник проходит другой сценарий: `invitations.token_hash` → создание/привязка `users` → `memberships` с ролями и филиалами из приглашения (требование ТЗ 6.1 о разных сценариях).

### 5.4. Приостановка и реактивация

1. `scheduler: subscriptions.billing` (роль `tisi_platform`) переводит `subscriptions` в `past_due`/`expired` и `organizations.status` в `past_due`/`suspended`, пишет `outbox_events (organization.suspended)` и аудит (`actor_type='system'`).
2. Обработчик события: сброс кэша `tisi:{cell}:org:{org}:status`; broadcast `subscription.changed` в `org:{org}:broadcast` (SPA переходит в read-only режим без перезагрузки); `automation`/`messages-*` перестают отправлять (проверка `assertOrgActiveForJobs` в `TenantJobProcessor`); онлайн-запись отдаёт заглушку.
3. Реактивация: успешный платёж → `active`, событие `organization.reactivated`; запланированные напоминания на будущие записи **пересчитываются** обработчиком (не «досылаются» пропущенные).

### 5.5. Экспорт данных организации

Право `org.export.full` (только владелец), лимит 1 полный экспорт в сутки (api-spec §1.10), доступен во всех статусах кроме purged.

1. `POST /data-exports {scope:'full', format:'zip_json_csv', password_protected:true}` → строка `data_exports (status='pending')`, аудит `export.requested` (чувствительное действие).
2. Очередь `exports` (конкурентность на организацию = 1, семафор §6.3): потоковая выгрузка каждой арендной таблицы `COPY (SELECT … WHERE organization_id = current_org_id()) TO STDOUT` в CSV + JSON-манифест схемы (версия миграции, словарь статусов), файлы из `org/{org_id}/` — в папку `files/` архива с сохранением `files.id`.
3. Архив — AES-256 ZIP с паролем, который показывается владельцу один раз; бакет `tisi-{cell}-exports`, `expires_at = +7 дней`; `file.downloaded` пишется в аудит при каждой выдаче ссылки.
4. Формат экспорта документируется публично (переносимость данных — аргумент продаж против конкурентов с «жёсткой офертой», см. ../../research/raw-dentist-plus.md, слабые стороны Dentist Plus).

### 5.6. Удаление организации

```mermaid
sequenceDiagram
    autonumber
    participant O as Владелец
    participant API as api
    participant DB as PostgreSQL
    participant W as worker (maintenance)
    participant S3 as S3 kz1
    participant DIR as directory

    O->>API: POST /organization/delete {confirm_name} + повторная аутентификация (пароль + MFA)
    API->>DB: organizations: status='deleted', deleted_at=now(); outbox organization.deletion_requested
    API->>DB: memberships остаются, сессии всех членов для org отзываются (Redis sess:revoked)
    API-->>O: 202 + предложение скачать полный экспорт (создаётся автоматически)
    Note over API,DB: 30 дней: вход только на экран удаления; восстановление — через поддержку
    W->>DB: scheduler tenants.purge-deleted: deleted_at < now() - 30d
    W->>DB: ops.purge_organization(org_id) — пакетами по 10 000 строк, в порядке зависимостей
    W->>S3: удаление префиксов org/{org_id}/ во всех бакетах (batch delete)
    W->>W: TenantCache.purgeTenant(org_id), удаление задач BullMQ с jobId org_id:*
    W->>DB: уничтожение DEK организации (DMP-10) — crypto-shredding зашифрованных полей в бэкапах
    W->>DB: organizations → tombstone (name='deleted', slug освобождён, legal_name/bin_iin сохраняются для счетов платформы)
    W->>DB: INSERT platform.tenant_deletions (DMP-20: org_id, даты, счётчики строк, кто инициировал) — без ПДн
    W->>DIR: DELETE /v1/orgs/{org_id}
```

Подробности:

- **Сохраняемое платформой:** `subscription_invoices`, `subscription_payments` и tombstone-строка `organizations` (реквизиты для бухгалтерии платформы) — database-design §19.
- **Журналы append-only.** Триггер `forbid_mutation()` и `REVOKE` блокируют `DELETE` для `tisi_app`. Purge выполняет функция `ops.purge_organization` (`SECURITY DEFINER`, владелец `tisi_owner`), которая устанавливает `app.purge_mode = 'on'`; триггер пропускает удаление только при `current_user = 'tisi_owner' AND current_setting('app.purge_mode', true) = 'on'`. Функция может быть вызвана только задачей `tenants.purge-deleted` для организации со `status='deleted' AND deleted_at < now() - interval '30 days'` (проверка внутри функции, а не в вызывающем коде).
- **Бэкапы.** Строки удалённой организации остаются в бэкапах до истечения их срока хранения (PITR-окно и ежедневные снимки — см. [../07-development/devops.md](../07-development/devops.md)). Поля с прикладным шифрованием (ИИН, ключи каналов) становятся нечитаемыми после уничтожения DEK. Медицинский контент на уровне приложения не шифруется (database-design §15), поэтому он исчезает из бэкапов только по истечении их срока; это отражается в договоре и политике конфиденциальности.
- **Сроки хранения медицинской документации.** Клиника — оператор ПДн и держатель медицинской документации; обязанность хранить её установленный срок лежит на клинике. Перед удалением мы обязательно формируем полный экспорт и требуем подтверждения, что клиника его получила. Юридическая допустимость удаления по запросу клиники до истечения сроков хранения медкарт **требует подтверждения юристом (research/raw-legal.md ещё не готов)**.

---

## 6. Защита от «шумного соседа»

Все арендаторы ячейки делят одну БД, Redis и пул воркеров. Защиты — многоуровневые.

### 6.1. API

| Механизм | Значение | Источник |
|---|---|---|
| Rate limit на пользователя | 600 запросов/мин | api-spec §1.10 |
| Rate limit на организацию | 3 000 запросов/мин | api-spec §1.10 |
| Тяжёлые эндпоинты (отчёты, экспорт) | 30/мин на пользователя; полный экспорт 1/сутки на организацию | api-spec §1.10 |
| Публичная онлайн-запись | 60/мин на IP для слотов; 5 заявок/час на IP, 3/сутки на телефон | api-spec §1.10 |
| Индивидуальные лимиты Enterprise | `organizations.limits` / `rate_limit_overrides` | DMP-25 |
| Ограничение формы запроса | `limit ≤ 200`; календарь — диапазон ≤ 31 дня; отчёты — период ≤ 366 дней; `include_total` только по запросу | api-spec §1.5–1.6 |
| Размер тела | JSON ≤ 1 МБ; файлы — только напрямую в S3 | api-spec §1.11 |

### 6.2. База данных

- **Таймауты по ролям** (§2.5.4): `tisi_app` — `statement_timeout 15s`, `lock_timeout 5s`, `idle_in_transaction_session_timeout 20s`; `tisi_worker` — 120 s; отчётные запросы — отдельный пул с 60 s.
- **Раздельные пулы PgBouncer** (transaction mode): `api` (default_pool_size 40), `worker` (20), `reporting` (10), `platform` (5). Тяжёлый отчёт одной клиники исчерпывает только пул `reporting` и не блокирует запись на приём в других клиниках.
- **Индексы всегда начинаются с `organization_id`**: запрос одного арендатора не сканирует данные других.
- **Отчёты — по агрегатам** `reporting.daily_*`, а не по OLTP (database-design §18); на этапе масштабирования — на read-реплике ([system-architecture.md](system-architecture.md) §«Масштабирование»).
- **Мониторинг «тяжёлых» арендаторов:** `pg_stat_statements` + `request_id` → top-10 организаций по суммарному времени БД за час (по логам, где у каждого запроса есть `org_id`), алерт при доле одной организации > 30% нагрузки.

### 6.3. Очереди: справедливость между арендаторами

BullMQ OSS не имеет групп с round-robin (это функция BullMQ Pro). Поэтому:

1. **Справедливые выборки в источнике.** Межарендные сканы (`ops.claim_due_messages` и подобные) ограничивают число элементов на организацию за тик (`row_number() OVER (PARTITION BY organization_id) <= p_per_org`), а не берут «первые 500 по времени»: массовая рассылка одной клиники не задерживает напоминания другой.
2. **Семафор на организацию для тяжёлых очередей** (`imports`, `exports`, `pdf-render`, `ai-analysis`, `files-process`): Redis-семафор `tisi:{cell}:org:{org}:sem:{queue}` с лимитом 1–2. Если занят — задача откладывается `job.moveToDelayed(now + 5..15 s)` и `DelayedError`, слот воркера освобождается.
3. **Раздельные очереди по классам** (сервисные напоминания vs маркетинг): маркетинговые кампании (`comms.campaign.send`) ставятся с `priority` ниже сервисных напоминаний в тех же `messages-*` очередях, и их суммарная скорость на организацию ограничена (например, 5 сообщений/с).
4. **Лимиты провайдеров** — limiter очереди на канал (см. conventions/system-architecture), плюс собственные каналы клиники не делят квоту платформенного аккаунта.

```ts
export async function withTenantSemaphore<T>(redis: Redis, job: Job, orgId: string, limit: number, fn: () => Promise<T>) {
  const key = `tisi:${env.CELL_CODE}:org:${orgId}:sem:${job.queueName}`;
  const acquired = await redis.eval(ACQUIRE_LUA, 1, key, job.id!, limit, 900) as number; // ZSET с TTL-страховкой
  if (!acquired) {
    await job.moveToDelayed(Date.now() + 5_000 + Math.random() * 10_000, job.token);
    throw new DelayedError();
  }
  try { return await fn(); } finally { await redis.zrem(key, job.id!); }
}
```

### 6.4. Квоты и учёт потребления

`usage_counters` (DMP-16) хранит по организации и периоду: `storage_bytes` (сверяется с `platform.plans.storage_gb`: 20/50/100 ГБ, D-011), `messages_sent` (баланс пакета сообщений), `active_doctors` (тарифный лимит врачей), `api_calls` (этап C). Превышение хранилища → новые загрузки `403 FEATURE_NOT_IN_PLAN` с `details.feature='storage'` после мягкого предупреждения на 90%; превышение пакета сообщений → сообщения в `skipped`, уведомление `integration.error` владельцу.

### 6.5. Последний рубеж — вынос арендатора

Если крупная сеть системно потребляет непропорциональные ресурсы, её переносят в **выделенную ячейку** (Enterprise: «dedicated cell» в той же стране) процедурой миграции §7.5 — без изменений в коде.

---

## 7. Ячейки (cells) и резидентность данных

### 7.1. Принцип

Ячейка — полный независимый стек (api, worker, scheduler, PostgreSQL, Redis, S3, наблюдаемость) в стране с требованием локализации данных (D-005). Ячейки не обмениваются ПДн, нет межъячеечных запросов и JOIN. Глобальным является только каталог маршрутизации **без медицинских данных и без открытых ПДн**.

| Ячейка | Размещение | Этап | Основание |
|---|---|---|---|
| `kz1` | ДЦ в РК (Алматы), DR-копия бэкапов во втором ДЦ РК (Астана) | A | Требование хранения ПДн граждан РК в базе на территории РК (Закон РК «О персональных данных и их защите», ст. 12) — **требует подтверждения юристом (research/raw-legal.md ещё не готов)** |
| `uz1` | ДЦ в Узбекистане | C | Требование локализации ПДн граждан Узбекистана (Закон РУз «О персональных данных», ст. 27-1) — **требует подтверждения юристом (research/raw-legal.md ещё не готов)** |
| `kg1` | своя ячейка или обслуживание из `kz1` | C | Наличие требования локализации в КР — **требует подтверждения юристом (research/raw-legal.md ещё не готов)** |

Организация навсегда (до процедуры миграции) привязана к одной ячейке: `organizations.cell_code`, `organizations.data_residency_country` (DMP-23).

### 7.2. Архитектура маршрутизации

```mermaid
flowchart LR
    subgraph Global["Глобально (без ПДн)"]
        DIR["directory<br/>id.tisi.app"]
        DIRDB[("tisi_directory<br/>platform.cell_directory<br/>platform.user_directory")]
        DIR --- DIRDB
    end
    subgraph KZ1["Ячейка kz1 (РК)"]
        APIKZ["api.tisi.kz"] --- DBKZ[("PostgreSQL kz1")]
        APIKZ --- S3KZ[("S3 kz1")]
    end
    subgraph UZ1["Ячейка uz1 (РУз), этап C"]
        APIUZ["api.uz1.tisi.app"] --- DBUZ[("PostgreSQL uz1")]
    end
    U["Браузер"] -->|"1. lookup HMAC(email)"| DIR
    U -->|"2. логин / API"| APIKZ
    U -.->|"или"| APIUZ
    P["Пациент: book.tisi.kz/slug"] -->|"slug → cell"| DIR
    APIKZ -->|"регистрация слагов/пользователей (без ПДн)"| DIR
    APIUZ --> DIR
```

**Таблицы каталога (DMP-06)**, отдельная БД `tisi_directory`:

```sql
CREATE TABLE platform.cell_directory (
  organization_id uuid PRIMARY KEY,
  slug            citext NOT NULL UNIQUE,      -- публичен (URL онлайн-записи)
  cell_code       text   NOT NULL,             -- 'kz1'
  status          text   NOT NULL CHECK (status IN ('reserved','active','migrating','deleted')),
  reserved_until  timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE platform.user_directory (
  email_hmac  bytea NOT NULL,                  -- HMAC-SHA256(lower(email), directory_key)
  cell_code   text  NOT NULL,
  PRIMARY KEY (email_hmac, cell_code)
);
```

- Ключ HMAC хранится только в сервисе `directory` (KMS/секрет); ячейки отправляют уже вычисленный HMAC через тот же сервис (`POST /v1/users/register {email}` — email не сохраняется, только HMAC). Является ли HMAC email персональными данными с точки зрения законов РК/РУз и где можно размещать каталог — **требует подтверждения юристом (research/raw-legal.md ещё не готов)**. Безопасный вариант по умолчанию: каталог размещается в `kz1` (страна основного рынка).
- Название клиники в каталоге **не** хранится — только слаг.

### 7.3. Вход пользователя

```mermaid
sequenceDiagram
    autonumber
    participant B as Браузер (app.tisi.app / app.tisi.kz)
    participant D as directory
    participant C as api ячейки
    B->>D: POST /v1/lookup {email}
    D-->>B: {cells:["kz1"]} — всегда 200; если не найдено → ячейка по умолчанию для домена (без перечисления аккаунтов)
    alt одна ячейка
        B->>C: POST /api/v1/auth/login {email, password}
    else несколько ячеек (врач работает в KZ и UZ)
        B->>B: выбор страны → вход в выбранную ячейку (отдельные учётные записи)
    end
    C-->>B: access token (org, mid) + refresh cookie (__Host- на домене ячейки)
```

- На этапах A–B (одна ячейка `kz1`) шаг lookup отсутствует: `app.tisi.kz` работает напрямую с `api.tisi.kz`. Каталог вводится вместе со второй ячейкой; SPA поддерживает конфигурацию «список ячеек» с первого дня, чтобы не переписывать вход.
- Rate limit lookup: 10/мин на IP; ответ одинаковой формы и по одинаковому времени для найденного и ненайденного email.
- Пользователь в двух ячейках — две независимые учётные записи `users` (пароль, MFA, сессии); объединения учётных записей между ячейками нет.

### 7.4. Маршрутизация по слагу (онлайн-запись)

`book.tisi.kz/<slug>` — лёгкий фронтенд `apps/booking` запрашивает `GET id.tisi.app/v1/orgs/by-slug/<slug>` → `{cell_code, api_base}` (кэш CDN 5 минут), затем работает с `https://api.<cell>/public/v1/booking/<slug>/…`. До ввода каталога — напрямую `api.tisi.kz`. `BookingTenantResolver` в ячейке находит организацию по слагу (`organizations.slug`, без RLS — функция `ops.resolve_org_by_slug(slug)` возвращает только `id` и `status`) и устанавливает `TenantContext` с `actorType='patient'`.

### 7.5. Миграция арендатора между ячейками

Применяется: переезд клиники в другую страну, вынос крупного арендатора в выделенную ячейку, смена ДЦ.

| Шаг | Действие | Проверка |
|---|---|---|
| 1 | Согласование с владельцем, окно 2–4 ч ночью по `branches.timezone` | письменное подтверждение; юридическая оценка трансграничной передачи — **требует подтверждения юристом** |
| 2 | `organizations.maintenance_mode='cell_migration'` (MT-P4): API — `503 MAINTENANCE` для арендатора, очереди его задач приостановлены (семафор = 0), онлайн-запись — заглушка | нет активных транзакций по организации |
| 3 | `tisi-tenant-mover export --org <id>`: `COPY … WHERE organization_id = :id` по всем арендным таблицам в порядке зависимостей; связанные `users` (по `memberships.user_id`) — отдельно | контрольные суммы и счётчики строк по таблицам |
| 4 | Копирование `org/{org_id}/` S3→S3 (серверное или потоковое) | sha256 каждого объекта = `files.sha256` |
| 5 | Импорт в целевую ячейку **с теми же uuid** (uuidv7 глобально уникальны); `users` — слияние по email (если пользователь уже есть в целевой ячейке) | счётчики, хэш-цепочка `audit_logs` пересчитывается и сравнивается |
| 6 | Перешифрование DEK организации (DMP-10) ключом KMS целевой ячейки | расшифровка контрольной выборки |
| 7 | Каталог: `cell_directory.cell_code = target`, `status='active'` | smoke-тесты владельцем |
| 8 | Источник: `status='deleted'`, purge через 30 дней штатной процедурой §5.6 | `platform.tenant_deletions` с пометкой `reason='cell_migration'` |

Вебхуки провайдеров (WhatsApp, Kaspi) ведут на `api.<cell>/hooks/{provider}/{connection_id}`; после миграции владелец (или мы через API провайдера, где возможно) обновляет URL; старая ячейка 30 дней проксирует хуки по `connection_id` в новую.

---

## 8. Доступ платформы и поддержки

### 8.1. Принципы

1. Сотрудник платформы (`users.is_platform_admin = true`) **не имеет доступа к данным клиники по умолчанию**. Платформенная админка (`PlatformAdminModule`, роль БД `tisi_platform`) видит только организации, подписки, счета платформы, метрики использования — без пациентов и медданных (GRANT отсутствует, §2.5.4).
2. Доступ к данным клиники — только по **гранту владельца** (`org.support_access.manage`), ограниченному по времени и объёму (DMP-07; сейчас — `organizations.support_access_until`).
3. Каждое действие поддержки — в `audit.audit_logs` с `actor_type='support'`, `impersonated_by`, `support_grant_id` (DMP-24); в интерфейсе клиники во время сессии виден баннер «Подключена поддержка Tisi до 14:30».
4. Прямого доступа к продовой БД с данными арендаторов у сотрудников нет; администрирование БД — через bastion с записью сессий, миграции — только CI под `tisi_owner`.

### 8.2. Грант и сессия поддержки

| Поле гранта (DMP-07 `support_access_grants`) | Значение |
|---|---|
| `scope` | `read_only` (по умолчанию) — чтение без медицинского содержимого; `full` — чтение и запись, включая медзаписи (только если владелец явно отметил) |
| `reason` | текст обращения/номер тикета |
| `granted_by`, `granted_at`, `expires_at` | максимум 72 часа, по умолчанию 24 |
| `revoked_at` | владелец может отозвать в любой момент → немедленный разрыв сессий поддержки (Redis + WS `session.revoked`) |

```mermaid
sequenceDiagram
    autonumber
    participant OW as Владелец клиники
    participant API as api (kz1)
    participant SUP as Сотрудник поддержки
    participant AUD as audit.audit_logs
    OW->>API: POST /support-access {scope:'read_only', hours:24, reason:'тикет #1234'}
    API->>AUD: org.support_access.granted
    SUP->>API: POST /platform/support-sessions {organization_id} (вход с MFA, is_platform_admin)
    API->>API: проверка активного гранта; выдача токена: sub=служебный membership поддержки,<br/>amr=['support'], act={sub: SUP.user_id, grant: grant_id}, exp ≤ min(15 мин, grant.expires_at)
    API->>AUD: support.session_started
    API-->>OW: notification.created «Поддержка подключилась» + email
    SUP->>API: GET /patients/... (каждый запрос: actor_type='support', impersonated_by=SUP)
    API->>AUD: patient.viewed (impersonated_by)
    OW->>API: DELETE /support-access/{id}
    API->>API: отзыв токенов поддержки, broadcast session.revoked
```

- Сессия поддержки работает от **служебного членства** с системной ролью `support_readonly`/`support_full`, которое создаётся в организации и не отображается в списке сотрудников; права роли — фиксированный набор, без `org.delete`, `org.subscription.manage`, `rbac.role.manage`, `org.export.full`, `finance.refund.*`, `medical.record.sign`.
- При `scope='read_only'` сериализаторы медицинских сущностей отдают метаданные без содержимого (`content` → `null`, флаг `redacted_for_support: true`).
- Поддержка не может продлить грант сама.

### 8.3. Break-glass (экстренный доступ без гранта)

Только для: инцидента безопасности, затрагивающего арендатора; повреждения данных, требующего немедленного исправления; законного требования госоргана, подтверждённого юристом.

1. Запрос в `PlatformAdminModule` с указанием причины и номера инцидента.
2. **Правило четырёх глаз:** подтверждение вторым платформенным администратором с ролью `security_officer`.
3. Грант `scope` по необходимости, `expires_at ≤ 2 ч`, без продления; `support_access_grants.granted_by = NULL`, `break_glass = true`.
4. Немедленный алерт в канал безопасности; уведомление владельца клиники — не позднее 24 ч (если это не запрещено законным требованием — **требует подтверждения юристом**).
5. Ежеквартальный разбор всех break-glass-сессий; отчёт по запросу клиента (Enterprise).

---

## 9. Тестирование изоляции

Изоляция — свойство, которое ломается незаметно. Поэтому оно проверяется **автоматически, на каждом PR, для каждой таблицы и каждого эндпоинта**, а не ручным чек-листом. Общая стратегия тестирования — [../07-development/testing-strategy.md](../07-development/testing-strategy.md).

### 9.1. Пирамида проверок

| Уровень | Что проверяет | Инструмент | Когда |
|---|---|---|---|
| Каталог схемы | У каждой арендной таблицы RLS ENABLE+FORCE, политика, `UNIQUE(organization_id,id)`, составные FK | pgTAP | каждый PR с миграцией |
| Поведение RLS | Под `tisi_app` без контекста — 0 строк; с контекстом A — не видно B; вставка с чужим org — ошибка | pgTAP | каждый PR |
| Репозитории | Каждый метод репозитория вызывается в контексте B на данных A → пусто/404 | Vitest + Testcontainers (PostgreSQL 18) | каждый PR |
| API кросс-арендный | Каждая операция OpenAPI с id чужой организации → 404; списки не содержат чужих id; `organization_id` в теле игнорируется | Vitest + supertest, генерация из OpenAPI | каждый PR (обязательный gate) |
| Scope внутри организации | `own`/`branch` (RBAC-T01, RBAC-T02) | тот же генератор, матрица ролей | каждый PR |
| Очереди, WebSocket, кэш, S3 | Задача без конверта падает; подписка на чужой филиал отклонена; ключи с префиксом; presign чужого file_id → 404 | интеграционные тесты | каждый PR |
| Фаззинг | Случайные id/тела, два токена разных организаций | Schemathesis по OpenAPI + fast-check | ночью на staging |
| Канарейки в проде | Синтетические организации `canary-a`/`canary-b` пытаются читать данные друг друга | k6/скрипт, каждые 5 мин | постоянно |
| Пентест | Ручная проверка IDOR, обход RLS через функции, WebSocket | внешний подрядчик | перед запуском и ежегодно |

### 9.2. pgTAP: каталог и поведение RLS

```sql
-- test/db/rls_catalog.test.sql
BEGIN;
SELECT plan(3);

-- 1. Нет арендных таблиц без RLS/FORCE
SELECT is_empty($$
  SELECT c.relname FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped
  WHERE n.nspname IN ('public','audit','reporting') AND c.relkind IN ('r','p')
    AND c.relname NOT IN ('organizations')              -- корень арендатора: своя политика по id
    AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity)
$$, 'все таблицы с organization_id имеют RLS ENABLE + FORCE');

-- 2. У каждой такой таблицы есть политика tenant_isolation
SELECT is_empty($$
  SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND c.relrowsecurity
    AND NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = n.nspname
                    AND p.tablename = c.relname AND p.policyname = 'tenant_isolation')
$$, 'у каждой RLS-таблицы есть политика tenant_isolation');

-- 3. Все FK между арендными таблицами — составные с organization_id первым столбцом
SELECT is_empty($$
  SELECT con.conname FROM pg_constraint con
  JOIN pg_class src ON src.oid = con.conrelid JOIN pg_class dst ON dst.oid = con.confrelid
  WHERE con.contype = 'f'
    AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = dst.oid AND attname = 'organization_id')
    AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = src.oid AND attname = 'organization_id')
    AND (SELECT attname FROM pg_attribute WHERE attrelid = src.oid AND attnum = con.conkey[1]) <> 'organization_id'
$$, 'межарендные FK составные');

SELECT * FROM finish();
ROLLBACK;
```

```sql
-- test/db/rls_behavior.test.sql (фикстуры: организации A и B, по пациенту в каждой)
BEGIN;
SELECT plan(4);
SET LOCAL ROLE tisi_app;

SELECT is((SELECT count(*) FROM patients), 0::bigint, 'без контекста не видно ни одной строки');

SELECT set_config('app.organization_id', :'org_a', true);
SELECT is((SELECT count(*) FROM patients WHERE organization_id = :'org_b'), 0::bigint, 'A не видит пациентов B');

SELECT throws_ok(
  format($$INSERT INTO patients (organization_id, card_number, last_name, first_name) VALUES (%L,'X1','Тест','Тест')$$, :'org_b'),
  '42501', NULL, 'в контексте A нельзя вставить строку B (WITH CHECK)');

SELECT throws_ok(
  format($$INSERT INTO appointments (organization_id, branch_id, patient_id, type, period, status, source)
           VALUES (%L, %L, %L, 'visit', tstzrange(now(), now() + interval '30 min'), 'scheduled', 'admin')$$,
         :'org_a', :'branch_a', :'patient_b'),
  '23503', NULL, 'составной FK не даёт сослаться на пациента B');

SELECT * FROM finish();
ROLLBACK;
```

### 9.3. Кросс-арендный API-набор, генерируемый из OpenAPI

Каждая операция в `/api/v1/openapi.json` имеет `x-permission`, `x-feature`, `x-audit` (api-spec §1.15). Генератор проходит **все** операции и требует для каждой фабрику фикстуры; новая операция без фикстуры или явного исключения роняет CI.

```ts
// apps/api/test/isolation/cross-tenant.e2e.spec.ts
import openapi from '../../dist/openapi.json';
import { fixtures } from './fixtures';            // фабрики ресурсов: создают объект в организации и возвращают path-параметры
import { EXEMPT } from './exempt';                // { 'GET /auth/me': 'не арендный', 'POST /auth/login': 'публичный', ... }

const ops = Object.entries(openapi.paths).flatMap(([path, item]) =>
  Object.entries(item).map(([method, op]: [string, any]) => ({ path, method: method.toUpperCase(), op })));

describe('Изоляция арендаторов: каждая операция API', () => {
  let world: TwoTenantWorld; // org A и org B, в каждой — владелец, админ филиала, врач, полный набор фикстур
  beforeAll(async () => { world = await TwoTenantWorld.create(); });

  it('у каждой операции есть фикстура или явное исключение', () => {
    const missing = ops.filter(o => !fixtures[`${o.method} ${o.path}`] && !EXEMPT[`${o.method} ${o.path}`]);
    expect(missing.map(o => `${o.method} ${o.path}`)).toEqual([]);
  });

  for (const { path, method, op } of ops) {
    const key = `${method} ${path}`;
    if (EXEMPT[key]) continue;

    it(`${key}: объект организации A недоступен владельцу B → 404`, async () => {
      const f = fixtures[key];
      const params = await f.createIn(world.orgA);                     // объект A
      const res = await world.request(world.orgB.owner)                // максимальные права, но в B
        .call(method, fillPath(path, params), f.validBody?.(world.orgB));
      if (path.includes('{')) expect(res.status).toBe(404);            // не 403: существование не раскрываем
      else expect(collectIds(res.body)).not.toContainAnyOf(world.orgA.allIds);
      await world.assertOrgAUnchanged();                               // хэш-снимок данных A не изменился
    });

    if (['POST', 'PUT', 'PATCH'].includes(method)) {
      it(`${key}: organization_id в теле игнорируется`, async () => {
        const f = fixtures[key];
        const params = await f.createIn(world.orgB);
        const body = { ...f.validBody?.(world.orgB), organization_id: world.orgA.id };
        const res = await world.request(world.orgB.owner).call(method, fillPath(path, params), body);
        if (res.status < 300 && res.body?.id) {
          const row = await world.db.asSuperuser(`SELECT organization_id FROM ${op['x-table']} WHERE id = $1`, [res.body.id]);
          expect(row.organization_id).toBe(world.orgB.id);
        }
      });
    }
  }
});
```

Тот же генератор с матрицей ролей проверяет scope внутри организации: для каждой операции с `x-permission` и каждой системной роли ожидаемый результат вычисляется из каталога user-roles.md (`—` → 403; `own` → 404 на объект чужого врача; `branch` → 403 при создании в чужом филиале).

### 9.4. Репозитории и фоновые задачи

- Для каждого `*Repository` автоматически (рефлексия по прототипу + фикстуры) вызывается каждый публичный метод в контексте B с id из A: результат `null`/пусто/исключение `NotFound`.
- `TenantJobProcessor`: задача без `organizationId` → `ZodError`, ни одного запроса к БД (spy на `TenantPrisma.run`); задача A не меняет данные B.
- Функции `ops.*`: тест проверяет, что возвращаемые колонки ⊆ `{organization_id, id, status}`.

### 9.5. WebSocket, кэш, S3

- Подписка членства A на `calendar` с `branch_id` филиала B → `{ok:false}`, сокет не в комнате (`io.in(room).fetchSockets()`).
- Событие `appointment.created` организации B не приходит сокету A (два клиента, 2 с ожидания).
- `TenantCache`: все ключи, созданные в тесте, соответствуют `^tisi:test:(org:[0-9a-f-]{36}|global|rl|sess|bull):`.
- `GET /files/{file_id_of_A}/download-url` из B → 404; `FilesService.presign` с подменённым `storage_key` → исключение assert.

### 9.6. Статические правила (Semgrep / ESLint)

```yaml
# .semgrep/tenancy.yml
rules:
  - id: no-global-prisma-in-modules
    pattern-either:
      - pattern: import { PrismaService } from '$X'
    paths: { include: ['apps/api/src/modules/**'] }
    message: Используйте TenantPrisma; глобальный клиент обходит контекст арендатора.
    severity: ERROR
  - id: no-raw-unsafe
    pattern-either:
      - pattern: $C.$queryRawUnsafe(...)
      - pattern: $C.$executeRawUnsafe(...)
    message: Raw-unsafe запрещён (SQLi и обход scope).
    severity: ERROR
  - id: no-org-from-request
    pattern-either:
      - pattern: $REQ.body.organization_id
      - pattern: $REQ.query.organization_id
      - pattern: $REQ.headers['x-organization-id']
    message: Организация берётся только из TenantContext (JWT claim org).
    severity: ERROR
  - id: no-direct-redis
    pattern: import Redis from 'ioredis'
    paths: { exclude: ['apps/api/src/core/cache/**', 'apps/api/src/core/queue/**'] }
    message: Используйте TenantCache (префикс арендатора).
    severity: ERROR
  - id: findunique-by-id-only
    pattern: $DB.$MODEL.findUnique({ where: { id: $ID } })
    message: Поиск по id без organization_id. Используйте findFirst с scoped().
    severity: WARNING
```

### 9.7. Gate в CI

```yaml
# .github/workflows/isolation.yml (фрагмент)
jobs:
  isolation:
    runs-on: ubuntu-latest
    services:
      postgres: { image: postgres:18, env: { POSTGRES_PASSWORD: test }, ports: ['5432:5432'] }
      redis:    { image: valkey/valkey:8, ports: ['6379:6379'] }
    steps:
      - uses: actions/checkout@v4
      - uses: pnpm/action-setup@v4
      - run: pnpm install --frozen-lockfile
      - run: pnpm --filter @tisi/api db:migrate:test        # миграции под tisi_owner, затем приложение под tisi_app
      - run: pnpm --filter @tisi/api test:pgtap              # pg_prove test/db/*.test.sql
      - run: pnpm --filter @tisi/api openapi:emit
      - run: pnpm --filter @tisi/api test:isolation          # cross-tenant + scope-матрица; падает при новой операции без фикстуры
      - run: semgrep --config .semgrep/tenancy.yml --error
```

Ветка `main` защищена: job `isolation` обязателен; изменение файлов `test/isolation/exempt.ts`, `prisma/sql/ops/**`, политик RLS требует одобрения CODEOWNERS (архитектор + безопасность).

---

## 10. Открытые вопросы

1. **Каталог ячеек и HMAC(email):** считается ли HMAC email персональными данными по законам РК/РУз и допустимо ли хранить каталог вне страны ячейки — нужен ответ юриста (research/raw-legal.md ещё не готов). До ответа каталог размещается в `kz1`.
2. **Кыргызстан:** собственная ячейка `kg1` или обслуживание из `kz1` — зависит от требований локализации КР и трансграничной передачи из КР в РК.
3. **Удаление организации до истечения сроков хранения медкарт:** допустимо ли удалять данные по запросу клиники-оператора, если та подтвердила получение экспорта, или платформа обязана хранить их до конца срока (и кто за это платит).
4. **Срок жизни `cancelled`:** через сколько месяцев неактивную отменённую организацию переводить в `deleted` (предложение: 12 месяцев с двумя предупреждениями владельцу по email).
5. **Grace-периоды** `past_due → suspended` (предложено 7 дней) и `suspended → cancelled` (60 дней) — согласовать с pricing-strategy и юридическими условиями оферты.
6. **Межфилиальное распределение оплат** (оплата в филиале B закрывает счёт филиала A): по умолчанию разрешено или выключено; влияние на фискализацию, если у филиалов разные юрлица (`branches.legal_entity`) — тогда распределение между разными юрлицами нужно запретить.
7. **Ограничительные RLS-политики по филиалу** для финансовых таблиц (этап C) — оценить влияние на производительность и на межфилиальные отчёты.
8. **Поддержка IAM-политик** у выбранного S3-провайдера в РК (см. §2.7) и наличие у него KMS для ключей организаций (DMP-10).
9. **Служебное членство поддержки** (§8.2) или отдельный тип актора без membership — выбрать при реализации AuthModule; от этого зависит, нужен ли новый код системной роли в `roles` (`support_readonly`, `support_full`).

## 11. Предложения к модели данных

Каноничные предложения перечислены в [backend-architecture.md](backend-architecture.md), раздел «Предложения к модели данных». Для мультиарендности используются:

| ID | Суть | Зачем здесь |
|---|---|---|
| DMP-01 | `processed_events` | Идемпотентность обработчиков событий в контексте арендатора (§2.8) |
| DMP-02 | `outbox_events.branch_id`, `request_id`, `trace_context` | Построение имён WS-комнат из строки outbox, а не из payload (§2.9); корреляция логов (§2.10) |
| DMP-05 | `inbound_webhook_events` | Определение организации входящего вебхука по `connection_id`, а не по содержимому (§5.2, §7.5) |
| DMP-06 | `platform.cell_directory`, `platform.user_directory` | Каталог ячеек (§7.2) |
| DMP-07 | `support_access_grants`, `support_sessions` | Гранты поддержки и break-glass (§8) |
| DMP-10 | `organization_data_keys` | Ключ данных организации; crypto-shredding при удалении (§5.6), перешифрование при миграции (§7.5) |
| DMP-16 | `usage_counters` | Квоты хранилища, сообщений, врачей (§6.4) |
| DMP-20 | `platform.tenant_deletions` | Журнал удалений без ПДн (§5.6) |
| DMP-23 | `organizations.cell_code`, `organizations.data_residency_country` | Привязка арендатора к ячейке (§7.1) |
| DMP-24 | `audit_logs.support_grant_id`, `actor_type='platform_admin'` | Аудит действий поддержки (§8) |
| DMP-25 | `organizations.limits` / `rate_limit_overrides` | Индивидуальные лимиты noisy-neighbor (§6.1) |

Дополнительные предложения этого документа (рекомендуется включить в общий список backend-architecture.md):

| ID | Предложение | Обоснование |
|---|---|---|
| MT-P1 | Проекция `patient_care_links (organization_id, patient_id, employee_id, branch_id, first_seen_at, last_seen_at)`, PK `(organization_id, patient_id, employee_id, branch_id)`, RLS; поддерживается обработчиками `appointment.created`, `treatment_plan.presented`, `patient.merged`; ночная сверка | Быстрые scope-предикаты `own`/`branch` для пациентов вместо EXISTS по `appointments` (§4.2) |
| MT-P2 | Функция `current_org_id()` (NULLIF над `current_setting`) и шаблон политики `tenant_isolation … TO tisi_app, tisi_worker USING (organization_id = current_org_id())` вместо прямого `current_setting(...)::uuid` в database-design §1.5 | Пустая строка в переиспользуемых PgBouncer-соединениях (§2.5.1) |
| MT-P3 | `organizations.status_reason text NULL` (`trial_expired`, `payment_failed`, `owner_request`, `abuse`, `cell_migration`) и `organizations.status_changed_at timestamptz` | Корректные тексты баннеров, отчётность по оттоку, разбор инцидентов (§5) |
| MT-P4 | `organizations.maintenance_mode text NULL` (`cell_migration`, `restore`, `purge`) | Заморозка одного арендатора без остановки ячейки (§7.5) |
| MT-P5 | Схема `ops` с функциями-сканерами `SECURITY DEFINER` (`ops.claim_due_messages`, `ops.resolve_org_by_slug`, `ops.purge_organization`) и поправка в `forbid_mutation()`: разрешение удаления только для `tisi_owner` при `app.purge_mode='on'` | Межарендные выборки без `BYPASSRLS` (§2.5.5); purge журналов удалённой организации (§5.6) |
