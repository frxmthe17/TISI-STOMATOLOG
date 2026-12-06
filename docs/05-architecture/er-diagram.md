# ER-диаграммы — PostgreSQL 18

> Статус: v1.0 (2026-12-06). Визуализация модели данных из [database-design.md](database-design.md). Канон имён таблиц, полей и статусов — database-design.md. Если диаграмма и database-design.md расходятся, прав database-design.md, а диаграмму нужно исправить.
> Связанные документы: [database-design.md](database-design.md), [multi-tenancy.md](multi-tenancy.md), [backend-architecture.md](backend-architecture.md) (владельцы таблиц по модулям, «Предложения к модели данных» DMP-xx), [system-architecture.md](system-architecture.md), [../decision-log.md](../decision-log.md) (D-005, D-006, D-007).

## 0. Легенда и соглашения

### 0.1. Как читать диаграммы

| Обозначение | Значение |
|---|---|
| `\|\|--o{` | Один к нулю-или-многим. Ссылка NOT NULL, дочерняя строка — часть агрегата родителя («идентифицирующая» связь) |
| `\|o..o{` | Ноль-или-один к нулю-или-многим. Ссылка допускает NULL или указывает на мастер-данные другого агрегата (пунктир — «неидентифицирующая») |
| `\|\|..o{` | Обязательная ссылка на мастер-данные другого агрегата (пунктир, NOT NULL) |
| `\|o..o\|` | Необязательная связь 1:1 |
| `}o--o{` | Многие ко многим (только на обзорной диаграмме, на доменных диаграммах всегда раскрыто через таблицу-связку) |
| `PK`, `FK`, `UK` | Первичный ключ, внешний ключ, уникальность (составные уникальности расписаны в комментарии и в таблице ограничений под диаграммой) |
| Сущность только с `id` и комментарием «→ Dn» | Заглушка: полное описание — на диаграмме Dn |

### 0.2. Ограничения синтаксиса Mermaid и как они обойдены

| Реальное имя / тип в БД | На диаграмме | Причина |
|---|---|---|
| `platform.plans`, `platform.plan_prices`, `platform.features`, `platform.plan_features`, `platform.permissions`, `platform.diagnosis_codes`, `platform.tooth_conditions` | `platform_plans`, `platform_plan_prices`, `platform_features`, `platform_plan_features`, `platform_permissions`, `platform_diagnosis_codes`, `platform_tooth_conditions` | Точка в имени сущности в Mermaid недопустима |
| `audit.audit_logs` | `audit_logs` (схема `audit`) | То же |
| `reporting.daily_branch_metrics` и прочие объекты схемы `reporting` | `reporting_daily_branch_metrics`, … | То же |
| `text[]`, `uuid[]`, `smallint[]` | `text_array`, `uuid_array`, `smallint_array` | Единый токен типа |
| `numeric(14,2)`, `varchar(16)`, `char(3)` | `numeric`, `varchar`, `char` + точность в комментарии, где важна | Скобки в типе не используются |

### 0.3. Общие поля (не повторяются на диаграммах)

- **std** (см. database-design.md §1.2): `id uuid PK DEFAULT uuidv7()`, `organization_id uuid NOT NULL`, `created_at`, `created_by → users.id`, `updated_at`, `updated_by → users.id`, `version int` (оптимистичная блокировка). На диаграммах показаны `id`, `organization_id` и (там, где он важен для API — `If-Match`) `version`. Связи `created_by`/`updated_by → users` не рисуются.
- **std-log** (журнальные таблицы): `id`, `organization_id`, `created_at`, `created_by`. Такие таблицы помечены комментарием `append-only` у поля `created_at`. Для них действуют триггер `forbid_mutation()` и `REVOKE UPDATE, DELETE, TRUNCATE … FROM tisi_app` (database-design.md §1.6).
- **arch** — `archived_at`, `archived_by`. На диаграммах показан `archived_at`: это значит, что строка архивируется, а не удаляется.

### 0.4. Составные внешние ключи арендаторов

Каждая арендная таблица имеет `UNIQUE (organization_id, id)`, и **каждый** FK между арендными таблицами объявлен составным:

```sql
ALTER TABLE appointments
  ADD CONSTRAINT fk_appointments__patient
  FOREIGN KEY (organization_id, patient_id)
  REFERENCES patients (organization_id, id) ON DELETE RESTRICT;
```

На диаграммах связь подписана только «содержательной» колонкой (`patient_id`), а `organization_id` подразумевается. Ссылки на глобальные таблицы (`users`, `platform.*`) — обычные одноколоночные FK. Подробности изоляции — [multi-tenancy.md](multi-tenancy.md).

### 0.5. Связь `organizations` с арендными таблицами

Все арендные таблицы ссылаются на `organizations(id)` (`ON DELETE RESTRICT`) и защищены RLS-политикой `tenant_isolation` с `FORCE ROW LEVEL SECURITY`. Эта связь нарисована только на D1, D2 и D16. На остальных диаграммах она опущена, чтобы схема оставалась читаемой.

### 0.6. Список диаграмм

| № | Домен | Модули-владельцы (см. [backend-architecture.md](backend-architecture.md)) |
|---|---|---|
| D0 | Обзор агрегатов | все |
| D1 | Идентификация и доступ (IAM) | AuthModule, UsersModule, MembershipsModule, RolesModule, PermissionsModule |
| D2 | Организация, филиалы, персонал, расписание | OrganizationsModule, BranchesModule, EmployeesModule |
| D3 | Зарплата (этап B) | PayrollModule |
| D4 | Пациенты | PatientsModule |
| D5 | Прайс-лист и услуги | ServicesModule |
| D6 | Запись, лист ожидания, онлайн-запись | AppointmentsModule, BookingModule |
| D7 | Зубная формула и клинические справочники | DentalChartModule, DiagnosesModule |
| D8 | Медзаписи, выполненные процедуры, подписи | MedicalRecordsModule, ProceduresModule, SignaturesModule |
| D9 | Планы лечения | TreatmentPlansModule |
| D10 | Финансы: счета, оплаты, возвраты, лицевой счёт | FinanceModule, PaymentsModule |
| D11 | Финансы: кассы, смены, расходы, фискализация | FinanceModule, FiscalModule |
| D12 | Склад и закупки (этап B) | InventoryModule |
| D13 | CRM, задачи, recall | CrmModule, TasksModule |
| D14 | Коммуникации, автоматизации, уведомления | MessagingModule, AutomationModule, NotificationsModule |
| D15 | Файлы, документы, лаборатории | FilesModule, DocumentsModule, LabsModule |
| D16 | Платформа и подписки | SubscriptionsModule, PlatformAdminModule |
| D17 | Аудит, outbox, идемпотентность, интеграции, импорт/экспорт | AuditModule, OutboxModule, IdempotencyModule, IntegrationsModule, ImportExportModule |
| D18 | Отчётность (схема `reporting`) | ReportsModule |
| D19 | Предложения к модели (DMP-xx), **не входят в database-design.md** | — |

---

## D0. Обзор агрегатов

Каждый прямоугольник здесь — корень агрегата, а не отдельная таблица. Связи показывают, как агрегаты ссылаются друг на друга. Внутренний состав агрегатов приведён в таблице под диаграммой.

```mermaid
erDiagram
    organizations ||--o{ branches : "филиалы"
    organizations ||--o{ memberships : "членства"
    users ||--o{ memberships : "глобальный логин"
    organizations ||--o{ subscriptions : "одна живая подписка"
    memberships |o..o| employees : "employee_id"
    employees }o--o{ branches : "employee_branches"
    organizations ||--o{ patients : "пациент общий для сети"
    patients ||--o{ appointments : "визиты"
    branches ||--o{ appointments : "филиал записи"
    employees |o..o{ appointments : "врач, ассистент"
    appointments |o..o| medical_records : "медзапись визита 1:1"
    patients ||--o{ medical_records : "медкарта"
    patients ||--o{ dental_chart_events : "журнал формулы"
    patients ||--o{ treatment_plans : "планы и варианты"
    treatment_plans |o..o{ performed_procedures : "через treatment_plan_items"
    appointments |o..o{ performed_procedures : "оказано на визите"
    performed_procedures |o..o| invoices : "через invoice_items"
    patients ||--o{ invoices : "счета"
    patients ||--o{ payments : "оплаты и депозиты"
    payments }o--o{ invoices : "payment_allocations"
    patients ||--o{ patient_ledger_entries : "лицевой счёт"
    branches ||--o{ cash_registers : "кассы"
    cash_registers ||--o{ cash_shifts : "смены"
    branches ||--o{ warehouses : "склады"
    warehouses ||--o{ stock_movements : "движения"
    performed_procedures |o..o{ stock_movements : "списание по нормам"
    leads |o..o| patients : "конверсия лида"
    patients |o..o{ outbound_messages : "напоминания"
    patients |o..o{ documents : "согласия, акты"
    patients |o..o{ files : "через attachments"
    organizations |o..o{ audit_logs : "аудит"
```

| Агрегат (корень) | Входит в агрегат | Ключевые инварианты | Модуль |
|---|---|---|---|
| `organizations` | `number_sequences`, `organizations.settings` | slug уникален; статус управляет доступом (`suspended` — только чтение и экспорт) | OrganizationsModule |
| `users` | `auth_sessions`, `refresh_tokens`, `mfa_factors`, `mfa_recovery_codes`, `email_tokens` | email уникален глобально в ячейке; повторное использование refresh token отзывает сессию | AuthModule, UsersModule |
| `memberships` | `membership_branches`, `membership_roles` | ≥1 активный `owner` на организацию | MembershipsModule, RolesModule |
| `branches` | `rooms`, `chairs`, `branch_closures` | имя филиала уникально среди неархивных | BranchesModule |
| `employees` | `employee_specializations`, `employee_branches`, `work_schedules`, `work_shifts`, `employee_absences`, `schedule_breaks` | смены одного сотрудника не пересекаются (EXCLUDE) | EmployeesModule |
| `patients` | `patient_contacts`, `patient_relations`, `patient_alerts`, `patient_anamnesis`, `patient_communication_consents`, `patient_tag_links` | ИИН уникален в организации (по `iin_hash`); поглощённая карточка доступна только для чтения | PatientsModule |
| `appointments` | `appointment_services`, `appointment_status_history` | нет пересечений по врачу, креслу и пациенту (EXCLUDE) | AppointmentsModule |
| `medical_records` | `medical_record_versions`, `medical_record_diagnoses` | после подписи — только amendment; хэш-цепочка версий | MedicalRecordsModule |
| `dental_chart_events` (журнал на пациента) | `tooth_states` (проекция) | append-only; проекция = пересборка журнала | DentalChartModule |
| `treatment_plans` | `treatment_plan_stages`, `treatment_plan_items`, `treatment_plan_revisions` | в группе вариантов не больше одного принятого плана | TreatmentPlansModule |
| `performed_procedures` | — | аннулирование только до включения в проведённый счёт | ProceduresModule |
| `invoices` | `invoice_items` | строки неизменяемы после `issued`; отмена только при `paid_total = 0` | FinanceModule |
| `payments` | `payment_allocations`, `refunds` | сумма распределений не больше суммы платежа; проведённый платёж неизменяем | PaymentsModule |
| `patient_ledger_entries` | `patient_balances` (проекция) | баланс = SUM(amount) | FinanceModule |
| `cash_registers` | `cash_shifts`, `cash_transactions` | не больше одной открытой смены на кассу | FinanceModule |
| `warehouses` / `inventory_items` | `stock_batches`, `stock_movements`, `stock_balances` | остаток = сумма движений | InventoryModule |
| `leads` | `lead_stage_history` | — | CrmModule |
| `outbound_messages` | `message_delivery_events` | `dedupe_key` исключает повторную отправку | MessagingModule |
| `documents` | `document_signatures` | `data_snapshot` фиксирует данные на момент генерации | DocumentsModule |
| `files` | `attachments` | скачивание пишется в аудит | FilesModule |

---

## D1. Идентификация и доступ (IAM)

```mermaid
erDiagram
    users ||--o{ auth_sessions : "user_id"
    auth_sessions ||--o{ refresh_tokens : "session_id"
    refresh_tokens |o--o| refresh_tokens : "replaced_by"
    users ||--o{ mfa_factors : "user_id"
    users ||--o{ mfa_recovery_codes : "user_id"
    users ||--o{ email_tokens : "user_id"
    users |o..o{ auth_events : "user_id NULL"
    users ||--o{ memberships : "user_id"
    organizations ||--o{ memberships : "organization_id"
    employees |o..o{ memberships : "employee_id"
    branches |o..o{ memberships : "last_branch_id"
    memberships ||--o{ membership_branches : "membership_id"
    branches ||--o{ membership_branches : "branch_id"
    organizations ||--o{ roles : "organization_id"
    roles ||--o{ role_permissions : "role_id"
    platform_permissions ||--o{ role_permissions : "permission_code"
    memberships ||--o{ membership_roles : "membership_id"
    roles ||--o{ membership_roles : "role_id"
    organizations ||--o{ invitations : "organization_id"
    users |o..o{ invitations : "accepted_user_id"
    users |o..o{ invitations : "invited_by"

    users {
        uuid id PK
        citext email UK
        timestamptz email_verified_at
        varchar phone "E.164"
        text password_hash "argon2id, NULL при входе только по приглашению или SSO"
        text first_name
        text last_name
        varchar locale
        bool mfa_enabled
        text status "active, locked, disabled"
        timestamptz locked_until
        int failed_login_count
        timestamptz last_login_at
        timestamptz password_changed_at
        bool is_platform_admin
    }
    auth_sessions {
        uuid id PK
        uuid user_id FK
        timestamptz last_seen_at
        inet ip
        text user_agent
        text device_label
        timestamptz revoked_at
        text revoke_reason "logout, logout_all, password_change, reuse_detected, admin"
        timestamptz mfa_verified_at
    }
    refresh_tokens {
        uuid id PK
        uuid session_id FK
        uuid family_id "равен session_id"
        bytea token_hash UK "SHA-256"
        timestamptz issued_at
        timestamptz expires_at
        timestamptz used_at "повторное использование отзывает сессию"
        uuid replaced_by FK
    }
    mfa_factors {
        uuid id PK
        uuid user_id FK
        text type "totp"
        bytea secret_encrypted "AES-256-GCM"
        timestamptz confirmed_at
        bigint last_used_step "защита от повтора кода"
    }
    mfa_recovery_codes {
        uuid id PK
        uuid user_id FK
        text code_hash
        timestamptz used_at
    }
    email_tokens {
        uuid id PK
        uuid user_id FK
        text purpose "verify_email, reset_password, change_email"
        bytea token_hash UK
        timestamptz expires_at
        timestamptz used_at
        inet requested_ip
    }
    auth_events {
        uuid id PK
        timestamptz created_at "append-only, партиции по месяцам"
        uuid user_id FK "NULL"
        text email_attempted
        text event "login_success, login_failed, mfa_failed, locked, password_reset_requested, password_changed, session_revoked, token_reuse_detected"
        inet ip
        text user_agent
        jsonb meta
    }
    memberships {
        uuid id PK
        uuid organization_id FK "UK вместе с user_id"
        uuid user_id FK
        text status "invited, active, suspended, left"
        uuid employee_id FK
        text branch_scope "all, selected"
        uuid last_branch_id FK
        timestamptz joined_at
        int version
    }
    membership_branches {
        uuid membership_id PK, FK
        uuid branch_id PK, FK
        uuid organization_id FK
    }
    roles {
        uuid id PK
        uuid organization_id FK
        text code "UK org+code: owner, manager, admin, doctor, assistant, accountant, storekeeper, custom_slug"
        text name
        text description
        bool is_system
        timestamptz archived_at
    }
    role_permissions {
        uuid role_id PK, FK
        text permission_code PK, FK
        uuid organization_id FK
        text scope "own, branch, org"
    }
    membership_roles {
        uuid membership_id PK, FK
        uuid role_id PK, FK
        uuid organization_id FK
    }
    platform_permissions {
        text code PK "module.resource.action"
        text module
        jsonb description
        text_array allowed_scopes
        bool is_sensitive "чтение пишется в аудит"
    }
    invitations {
        uuid id PK
        uuid organization_id FK
        citext email
        uuid_array role_ids
        uuid_array branch_ids
        bytea token_hash UK
        timestamptz expires_at "7 дней"
        text status "pending, accepted, revoked, expired"
        uuid invited_by FK
        uuid accepted_user_id FK
    }
    organizations {
        uuid id PK "→ D2"
    }
    branches {
        uuid id PK "→ D2"
    }
    employees {
        uuid id PK "→ D2"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `users` | Глобальная таблица без `organization_id` и без арендного RLS. Доступ только через AuthModule/UsersModule |
| `memberships` | `UNIQUE (organization_id, user_id)` |
| `roles` | `UNIQUE (organization_id, code)`; системную роль `owner` нельзя удалить или лишить прав `org.*` |
| `role_permissions` | PK `(role_id, permission_code)`; `scope` ∈ `platform_permissions.allowed_scopes` (проверка в сервисе) |
| `refresh_tokens` | `token_hash` UNIQUE; при `used_at IS NOT NULL` повторное предъявление отзывает всю сессию (`revoke_reason='reuse_detected'`) |
| `invitations` | `UNIQUE (organization_id, email) WHERE status = 'pending'` |
| `auth_events` | append-only, месячные партиции, без RLS по организации |
| Кэш прав | Redis `perm:{membership_id}`, TTL 10 мин, инвалидация событием `rbac.changed` (не таблица) |

---

## D2. Организация, филиалы, персонал, расписание

```mermaid
erDiagram
    organizations ||--o{ number_sequences : "organization_id"
    branches |o..o{ number_sequences : "branch_id"
    organizations ||--o{ branches : "organization_id"
    branches ||--o{ rooms : "branch_id"
    branches ||--o{ chairs : "branch_id"
    rooms |o--o{ chairs : "room_id"
    branches ||--o{ branch_closures : "branch_id"
    organizations ||--o{ employees : "organization_id"
    chairs |o..o{ employees : "default_chair_id"
    employees ||--o{ employee_specializations : "employee_id"
    specializations ||--o{ employee_specializations : "specialization_id"
    employees ||--o{ employee_branches : "employee_id"
    branches ||--o{ employee_branches : "branch_id"
    employees ||--o{ work_schedules : "employee_id"
    branches ||--o{ work_schedules : "branch_id"
    employees ||--o{ work_shifts : "employee_id"
    branches ||--o{ work_shifts : "branch_id"
    chairs |o..o{ work_shifts : "chair_id"
    work_schedules |o..o{ work_shifts : "schedule_id"
    employees ||--o{ employee_absences : "employee_id"
    employees ||--o{ schedule_breaks : "employee_id"
    files |o..o{ organizations : "logo_file_id"
    files |o..o{ employees : "photo_file_id"

    organizations {
        uuid id PK
        citext slug UK "a-z0-9-, 3..40, URL онлайн-записи"
        text name
        text legal_name
        varchar bin_iin "12 цифр"
        char country_code "KZ"
        char currency "KZT"
        varchar default_locale "ru, kk, en"
        text default_timezone "IANA, Asia/Almaty"
        text status "trial, active, past_due, suspended, cancelled, deleted"
        timestamptz trial_ends_at
        jsonb onboarding_state
        jsonb settings "Zod OrganizationSettings"
        uuid logo_file_id FK
        timestamptz support_access_until
        int version
        timestamptz deleted_at "физическое удаление через 30 дней"
    }
    number_sequences {
        uuid organization_id PK, FK
        text sequence_key PK "patient_card, invoice, payment, refund, act, purchase_order, treatment_plan, lead"
        uuid branch_id FK "NULL, если нумерация общая"
        text prefix
        bigint next_value
    }
    branches {
        uuid id PK
        uuid organization_id FK
        text name "UK org+name среди неархивных"
        varchar code
        text address
        text city
        point geo
        varchar phone
        text timezone "IANA"
        varchar locale
        jsonb working_hours
        bool online_booking_enabled
        jsonb legal_entity
        timestamptz archived_at
        int version
    }
    rooms {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK
        text name
        text color
        timestamptz archived_at
    }
    chairs {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK
        uuid room_id FK "NULL"
        text name "UK branch+name среди неархивных"
        bool is_bookable
        text color
        timestamptz archived_at
    }
    branch_closures {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK
        date date_from
        date date_to "CHECK date_to не раньше date_from"
        text reason
    }
    employees {
        uuid id PK
        uuid organization_id FK
        text last_name
        text first_name
        text middle_name
        text position
        bool is_doctor
        varchar phone
        text email
        varchar iin "шифруется AES-256-GCM"
        varchar color
        uuid default_chair_id FK
        int default_appointment_minutes "30"
        date hired_at
        date fired_at
        bool online_booking_visible
        jsonb bio "i18n"
        uuid photo_file_id FK
        jsonb license_info
        timestamptz archived_at
        int version
    }
    specializations {
        uuid id PK
        uuid organization_id FK
        text code "therapist, surgeon, orthopedist, orthodontist, periodontist, pediatric, hygienist, implantologist"
        jsonb name "i18n"
        timestamptz archived_at
    }
    employee_specializations {
        uuid employee_id PK, FK
        uuid specialization_id PK, FK
    }
    employee_branches {
        uuid employee_id PK, FK
        uuid branch_id PK, FK
    }
    work_schedules {
        uuid id PK
        uuid organization_id FK
        uuid employee_id FK
        uuid branch_id FK
        text pattern_type "weekly, cycle"
        jsonb pattern
        date valid_from
        date valid_to "NULL"
    }
    work_shifts {
        uuid id PK
        uuid organization_id FK
        uuid employee_id FK
        uuid branch_id FK
        uuid chair_id FK "NULL"
        tstzrange period
        text source "generated, manual"
        uuid schedule_id FK "NULL"
    }
    employee_absences {
        uuid id PK
        uuid organization_id FK
        uuid employee_id FK
        text type "vacation, sick_leave, day_off, training, other"
        tstzrange period
        text comment
        text status "planned, approved, cancelled"
    }
    schedule_breaks {
        uuid id PK
        uuid organization_id FK
        uuid employee_id FK
        tstzrange period
        text reason
    }
    files {
        uuid id PK "→ D15"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `organizations` | `ux_organizations__slug`; корень арендатора, сам без `organization_id` |
| `number_sequences` | PK `(organization_id, sequence_key)`; номер выдаётся `UPDATE … SET next_value = next_value + 1 … RETURNING next_value - 1` в транзакции документа |
| `branches` | `UNIQUE (organization_id, name) WHERE archived_at IS NULL` |
| `chairs` | `UNIQUE (branch_id, name) WHERE archived_at IS NULL` |
| `branch_closures` | `CHECK (date_to >= date_from)` |
| `work_shifts` | `EXCLUDE USING gist (organization_id WITH =, employee_id WITH =, period WITH &&)`; строки `source='manual'` генерация не перезаписывает |
| `employees.iin` | Шифрование на уровне приложения (database-design.md §15) |

---

## D3. Зарплата (этап B)

```mermaid
erDiagram
    payroll_schemes ||--o{ payroll_scheme_rules : "scheme_id"
    service_categories |o..o{ payroll_scheme_rules : "service_category_id"
    services |o..o{ payroll_scheme_rules : "service_id"
    employees ||..o{ employee_payroll_assignments : "employee_id"
    payroll_schemes ||..o{ employee_payroll_assignments : "scheme_id"
    branches |o..o{ payroll_periods : "branch_id"
    payroll_periods ||--o{ payroll_accruals : "period_id"
    employees ||..o{ payroll_accruals : "employee_id"
    payroll_accruals |o--o{ payroll_accruals : "reverses_accrual_id"
    payroll_periods ||--o{ payroll_payouts : "period_id"
    employees ||..o{ payroll_payouts : "employee_id"
    cash_transactions |o..o{ payroll_payouts : "cash_transaction_id"

    payroll_schemes {
        uuid id PK
        uuid organization_id FK
        text name
        text type "fixed, percent_of_revenue, percent_of_paid, mixed, hourly"
        jsonb params "оклад, процент, deduct_materials, учёт скидок"
        date valid_from
        date valid_to
        timestamptz archived_at
    }
    payroll_scheme_rules {
        uuid id PK
        uuid organization_id FK
        uuid scheme_id FK
        uuid service_category_id FK "NULL"
        uuid service_id FK "NULL"
        numeric percent "5,2"
        numeric fixed_amount "14,2"
    }
    employee_payroll_assignments {
        uuid id PK
        uuid organization_id FK
        uuid employee_id FK
        uuid scheme_id FK
        date valid_from
        date valid_to
    }
    payroll_periods {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK "NULL"
        date period_start
        date period_end
        text status "open, calculated, approved, paid"
    }
    payroll_accruals {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid period_id FK
        uuid employee_id FK
        text source_type "invoice_item, payment_allocation, shift, bonus, penalty, manual"
        uuid source_id "полиморфная ссылка без FK"
        numeric base_amount
        numeric rate
        numeric amount
        uuid reverses_accrual_id FK
        text comment
    }
    payroll_payouts {
        uuid id PK
        uuid organization_id FK
        uuid period_id FK
        uuid employee_id FK
        numeric amount
        timestamptz paid_at
        uuid cash_transaction_id FK "NULL"
    }
    employees {
        uuid id PK "→ D2"
    }
    branches {
        uuid id PK "→ D2"
    }
    services {
        uuid id PK "→ D5"
    }
    service_categories {
        uuid id PK "→ D5"
    }
    cash_transactions {
        uuid id PK "→ D11"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `payroll_accruals` | append-only; исправление — сторнирующее начисление с `reverses_accrual_id` |
| `payroll_accruals.source_id` | Полиморфная ссылка (`source_type`), целостность проверяется в сервисе PayrollModule |

---

## D4. Пациенты

```mermaid
erDiagram
    patients ||--o{ patient_contacts : "patient_id"
    patients ||--o{ patient_relations : "patient_id"
    patients |o..o{ patient_relations : "related_patient_id"
    patients ||--o{ patient_alerts : "patient_id"
    patients ||--o{ patient_anamnesis : "patient_id"
    documents |o..o{ patient_anamnesis : "signed_document_id"
    patients ||--o{ patient_communication_consents : "patient_id"
    documents |o..o{ patient_communication_consents : "document_id"
    patients ||--o{ patient_tag_links : "patient_id"
    patient_tags ||--o{ patient_tag_links : "tag_id"
    acquisition_sources |o..o{ patients : "source_id"
    patients |o..o{ patients : "referred_by_patient_id"
    patients |o..o{ patients : "merged_into_patient_id"
    employees |o..o{ patients : "primary_doctor_id"
    branches |o..o{ patients : "home_branch_id"
    files |o..o{ patients : "photo_file_id"
    patients ||--o{ patient_merges : "survivor_patient_id"
    patients ||--o{ patient_merges : "merged_patient_id"

    patients {
        uuid id PK
        uuid organization_id FK
        text card_number "UK org+card_number, из number_sequences"
        text last_name
        text first_name
        text middle_name
        date birth_date "CHECK после 1900-01-01 и не в будущем"
        text sex "male, female"
        varchar iin "шифруется"
        bytea iin_hash "HMAC-SHA256, частичный UK"
        varchar phone_primary "E.164, денормализовано"
        citext email
        text address
        varchar preferred_locale
        text preferred_channel "whatsapp, sms, telegram, email, none"
        uuid source_id FK
        uuid referred_by_patient_id FK
        uuid primary_doctor_id FK
        uuid home_branch_id FK
        uuid photo_file_id FK
        bool has_medical_alerts "денормализовано"
        text notes
        uuid merged_into_patient_id FK
        tsvector search_vector "GENERATED STORED"
        timestamptz archived_at
        int version
    }
    patient_contacts {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK
        text type "phone, email, telegram, whatsapp"
        text value
        text value_normalized "UK patient+type+value_normalized"
        text label
        bool is_primary
        timestamptz verified_at
    }
    patient_relations {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK
        uuid related_patient_id FK "NULL"
        text full_name
        varchar phone
        text relation "parent, guardian, spouse, child, other"
        bool is_legal_representative
        bool is_payer
    }
    patient_alerts {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK
        text type "allergy, condition, medication, warning"
        text code "справочник аллергенов или МКБ-10"
        text title
        text severity "low, medium, high, critical"
        text note
        uuid confirmed_by FK
        timestamptz confirmed_at
        timestamptz archived_at
    }
    patient_anamnesis {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid patient_id FK
        int version "UK patient+version"
        jsonb answers "по схеме anamnesis_templates"
        bool filled_by_patient
        uuid signed_document_id FK
    }
    anamnesis_templates {
        uuid id PK
        uuid organization_id FK
        text name
        varchar locale
        jsonb schema
        bool is_default
        timestamptz archived_at
    }
    patient_communication_consents {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid patient_id FK
        text channel "sms, whatsapp, telegram, email, call"
        text purpose "service, marketing"
        bool granted
        text source "form, online_booking, verbal_admin, signed_document, stop_reply"
        uuid document_id FK
        uuid recorded_by FK
    }
    patient_tags {
        uuid id PK
        uuid organization_id FK
        text name "состав полей в database-design не детализирован"
    }
    patient_tag_links {
        uuid patient_id PK, FK
        uuid tag_id PK, FK
    }
    acquisition_sources {
        uuid id PK
        uuid organization_id FK
        text name
        text channel_type
        bool is_system
        timestamptz archived_at
    }
    patient_merges {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid survivor_patient_id FK
        uuid merged_patient_id FK
        jsonb field_resolution
        jsonb moved_counts
        text reason
    }
    employees {
        uuid id PK "→ D2"
    }
    branches {
        uuid id PK "→ D2"
    }
    documents {
        uuid id PK "→ D15"
    }
    files {
        uuid id PK "→ D15"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `patients` | `UNIQUE (organization_id, card_number)`; `UNIQUE (organization_id, iin_hash) WHERE iin_hash IS NOT NULL AND archived_at IS NULL`; индексы: GIN trigram по ФИО, `(organization_id, phone_primary)`, `(organization_id, birth_date)`, GIN `search_vector` |
| `patients.merged_into_patient_id` | Поглощённая карточка доступна только для чтения и скрыта из поиска |
| `patient_contacts` | `UNIQUE (patient_id, type, value_normalized)`; индекс `(organization_id, value_normalized)` для поиска дублей |
| `patient_anamnesis` | append-only, версионируется; `UNIQUE (patient_id, version)`; текущая версия = max(version) |
| `patient_communication_consents` | append-only; текущее согласие = последняя запись по `(patient_id, channel, purpose)` |
| `patient_merges` | append-only; объединение необратимо для перенесённых связей |
| `anamnesis_templates` | FK из `patient_anamnesis` на шаблон в database-design.md нет: `answers` валидируется по схеме шаблона в сервисе |

---

## D5. Прайс-лист и услуги

```mermaid
erDiagram
    service_categories |o--o{ service_categories : "parent_id"
    service_categories ||--o{ services : "category_id"
    specializations |o..o{ services : "requires_specialization_id"
    branches |o..o{ price_lists : "branch_id"
    price_lists ||--o{ price_list_items : "price_list_id"
    services ||..o{ price_list_items : "service_id"
    services ||--o{ service_material_norms : "service_id"
    inventory_items ||..o{ service_material_norms : "inventory_item_id"
    units ||..o{ service_material_norms : "unit_id"

    service_categories {
        uuid id PK
        uuid organization_id FK
        uuid parent_id FK "дерево до 3 уровней"
        text name
        int sort
        text color
        timestamptz archived_at
    }
    services {
        uuid id PK
        uuid organization_id FK
        uuid category_id FK
        text code "частичный UK org+code"
        jsonb name "i18n ru, kk, en"
        int default_duration_min
        text tooth_binding "none, tooth, surface, jaw, quadrant, mouth"
        jsonb chart_effect "какое состояние ставит на зуб"
        bool is_online_bookable
        uuid requires_specialization_id FK
        numeric vat_rate "5,2"
        int sort
        timestamptz archived_at
        int version
    }
    price_lists {
        uuid id PK
        uuid organization_id FK
        text name
        uuid branch_id FK "NULL для всех филиалов"
        char currency
        bool is_default
        date valid_from
        date valid_to
        timestamptz archived_at
    }
    price_list_items {
        uuid id PK
        uuid organization_id FK
        uuid price_list_id FK
        uuid service_id FK
        numeric price "14,2, CHECK не меньше 0"
        numeric price_max "для цены от и до"
        date valid_from "UK list+service+valid_from"
    }
    service_material_norms {
        uuid id PK
        uuid organization_id FK
        uuid service_id FK
        uuid inventory_item_id FK
        numeric quantity "12,3"
        uuid unit_id FK
    }
    specializations {
        uuid id PK "→ D2"
    }
    branches {
        uuid id PK "→ D2"
    }
    inventory_items {
        uuid id PK "→ D12"
    }
    units {
        uuid id PK "→ D12"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `services` | `UNIQUE (organization_id, code) WHERE code IS NOT NULL` |
| `price_list_items` | `UNIQUE (price_list_id, service_id, valid_from)`; цена не перезаписывается: новая цена = новая строка с новой `valid_from` |
| `service_material_norms` | Этап B (списание материалов, см. D12) |

---

## D6. Запись, лист ожидания, онлайн-запись

```mermaid
erDiagram
    branches ||..o{ appointments : "branch_id"
    patients |o..o{ appointments : "patient_id"
    employees |o..o{ appointments : "doctor_id"
    employees |o..o{ appointments : "assistant_id"
    chairs |o..o{ appointments : "chair_id"
    treatment_plans |o..o{ appointments : "treatment_plan_id"
    appointments |o--o{ appointments : "rescheduled_from_id"
    leads |o..o{ appointments : "lead_id"
    booking_requests |o..o| appointments : "booking_request_id и appointment_id"
    appointments |o..o| medical_records : "medical_record_id"
    appointments ||--o{ appointment_services : "appointment_id"
    services ||..o{ appointment_services : "service_id"
    treatment_plan_items |o..o{ appointment_services : "treatment_plan_item_id"
    appointments ||--o{ appointment_status_history : "appointment_id"
    branches ||..o{ waitlist_entries : "branch_id"
    patients ||..o{ waitlist_entries : "patient_id"
    employees |o..o{ waitlist_entries : "doctor_id"
    services |o..o{ waitlist_entries : "service_id"
    appointments |o..o{ waitlist_entries : "appointment_id"
    branches |o..o{ online_booking_settings : "branch_id"
    branches ||..o{ booking_requests : "branch_id"
    employees |o..o{ booking_requests : "doctor_id"
    services |o..o{ booking_requests : "service_id"
    patients |o..o{ booking_requests : "patient_id"

    appointments {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK
        uuid patient_id FK "NULL только для type block"
        uuid doctor_id FK
        uuid assistant_id FK
        uuid chair_id FK
        text type "visit, block, online_request_hold"
        tstzrange period "полуоткрытый, 5 мин .. 12 ч"
        text status "scheduled, confirmed, arrived, in_progress, completed, no_show, cancelled, rescheduled"
        bool is_active "GENERATED: статус не cancelled, rescheduled, no_show"
        text source "admin, doctor, online_booking, crm_lead, api, recall, import"
        text title
        text comment
        varchar color
        uuid treatment_plan_id FK
        uuid rescheduled_from_id FK
        text cancel_reason_code "patient_request, patient_ill, doctor_unavailable, clinic, duplicate, other"
        text cancel_comment
        timestamptz confirmed_at
        text confirmed_via "call, whatsapp_reply, sms_link, telegram, online"
        timestamptz arrived_at
        timestamptz started_at
        timestamptz completed_at
        uuid lead_id FK
        uuid booking_request_id FK
        uuid medical_record_id FK
        int version
    }
    appointment_services {
        uuid id PK
        uuid organization_id FK
        uuid appointment_id FK
        uuid service_id FK
        smallint_array tooth_numbers
        int quantity
        numeric planned_price
        uuid treatment_plan_item_id FK
        int sort
    }
    appointment_status_history {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only, пишется триггером"
        uuid appointment_id FK
        text from_status "NULL при создании"
        text to_status
        timestamptz changed_at
        text reason_code
        text comment
        tstzrange period_before
        tstzrange period_after
        uuid doctor_before
        uuid doctor_after
        uuid chair_before
        uuid chair_after
    }
    waitlist_entries {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK
        uuid patient_id FK
        uuid doctor_id FK
        uuid service_id FK
        daterange preferred_dates
        time preferred_time_from
        time preferred_time_to
        text priority "normal, urgent"
        text status "waiting, offered, booked, cancelled, expired"
        uuid appointment_id FK
        text comment
        timestamptz expires_at
    }
    online_booking_settings {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK "NULL для всей организации"
        bool enabled
        int min_lead_minutes "120"
        int max_days_ahead "30"
        int slot_step_minutes "15"
        bool require_sms_otp
        bool auto_confirm
        text services_mode "all_bookable, selected"
        jsonb welcome_text
        jsonb theme
    }
    booking_requests {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK
        uuid doctor_id FK
        uuid service_id FK
        tstzrange requested_period
        uuid patient_id FK "сопоставлен или создан"
        text full_name
        varchar phone
        timestamptz phone_verified_at
        text comment
        text status "pending, confirmed, rejected, expired, cancelled_by_patient"
        uuid appointment_id FK
        jsonb utm
        inet ip
        text user_agent
        text manage_token_hash
    }
    branches {
        uuid id PK "→ D2"
    }
    chairs {
        uuid id PK "→ D2"
    }
    employees {
        uuid id PK "→ D2"
    }
    patients {
        uuid id PK "→ D4"
    }
    services {
        uuid id PK "→ D5"
    }
    medical_records {
        uuid id PK "→ D8"
    }
    treatment_plans {
        uuid id PK "→ D9"
    }
    treatment_plan_items {
        uuid id PK "→ D9"
    }
    leads {
        uuid id PK "→ D13"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `appointments` | `ex_appointments__doctor_overlap`: `EXCLUDE USING gist (organization_id WITH =, doctor_id WITH =, period WITH &&) WHERE (is_active AND doctor_id IS NOT NULL)`; при настройке `allow_double_booking_for_doctor` предикат дополняется `AND NOT doctor_overlap_allowed` (поле — DMP-13) |
| `appointments` | `ex_appointments__chair_overlap`: то же по `chair_id` |
| `appointments` | `ex_appointments__patient_overlap`: то же по `patient_id` и `type = 'visit'`; нарушение даёт SQLSTATE `23P01` → `409 APPOINTMENT_CONFLICT` |
| `appointments` | `CHECK (NOT isempty(period) AND upper(period) - lower(period) BETWEEN '5 min' AND '12 hours')`; индексы `ix_appointments__branch_period` (GIST), `__patient`, `__doctor_day`, `__status` |
| `appointments` (`type='online_request_hold'`) | Удержание слота на 10 мин; участвует в exclusion; просроченные удерживает и удаляет cron `booking.expire-holds` |
| `appointment_status_history` | append-only; триггер `AFTER INSERT/UPDATE` при изменении `status`, `period`, `doctor_id`, `chair_id` |
| `appointments` ↔ `medical_records` | 1:1: `medical_records.appointment_id` — `UNIQUE WHERE appointment_id IS NOT NULL` |

---

## D7. Зубная формула и клинические справочники

```mermaid
erDiagram
    patients ||..o{ dental_chart_events : "patient_id"
    platform_tooth_conditions ||..o{ dental_chart_events : "condition_code"
    dental_chart_events |o--o{ dental_chart_events : "supersedes_event_id"
    dental_chart_events |o--o{ dental_chart_events : "voids_event_id"
    appointments |o..o{ dental_chart_events : "appointment_id"
    medical_records |o..o{ dental_chart_events : "medical_record_id"
    treatment_plan_items |o..o{ dental_chart_events : "treatment_plan_item_id"
    performed_procedures |o..o{ dental_chart_events : "performed_procedure_id"
    platform_diagnosis_codes |o..o{ dental_chart_events : "diagnosis_code, логическая ссылка"
    patients ||--o{ tooth_states : "patient_id"
    dental_chart_events |o..o{ tooth_states : "last_event_id"
    patients ||..o{ periodontal_charts : "patient_id"
    medical_records |o..o{ periodontal_charts : "medical_record_id"

    dental_chart_events {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid created_by FK
        uuid patient_id FK
        smallint tooth "FDI 11-48 постоянные, 51-85 молочные"
        text_array surfaces "M, D, O, I, B, L, P, V, C; NULL для всего зуба"
        text root "MB, DB, P, M, D, L"
        text condition_code FK
        text state "existing, planned, completed, resolved"
        text event_type "observation, diagnosis, procedure, plan, correction, import"
        timestamptz observed_at "клиническое время"
        uuid appointment_id FK
        uuid medical_record_id FK
        uuid treatment_plan_item_id FK
        uuid performed_procedure_id FK
        text diagnosis_code "МКБ-10"
        uuid supersedes_event_id FK
        uuid voids_event_id FK
        text void_reason "обязательна при voids_event_id"
        text note
        text dentition "permanent, primary"
    }
    tooth_states {
        uuid organization_id FK
        uuid patient_id PK, FK
        smallint tooth PK
        bool is_present
        text dentition
        jsonb whole_conditions
        jsonb surface_conditions
        jsonb root_conditions
        jsonb planned
        uuid last_event_id FK
        timestamptz last_event_at
        timestamptz rebuilt_at
    }
    periodontal_charts {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK
        uuid medical_record_id FK
        timestamptz measured_at
        jsonb data "6 точек на зуб"
        text status "draft, signed"
        int version
    }
    platform_tooth_conditions {
        text code PK "healthy, caries, filling, crown, implant, extracted и др."
        jsonb title
        text category "pathology, restoration, prosthetic, endo, surgical, missing, other"
        text applies_to "tooth, surface, root"
        text color_token
        text pattern "solid, hatched, outline, cross"
        int sort
    }
    platform_diagnosis_codes {
        text code PK "МКБ-10: K00-K14, S02.5 и др."
        jsonb title
        bool is_dental
    }
    custom_diagnoses {
        uuid id PK
        uuid organization_id FK
        text title "собственные формулировки клиники; поля не детализированы"
    }
    patients {
        uuid id PK "→ D4"
    }
    appointments {
        uuid id PK "→ D6"
    }
    medical_records {
        uuid id PK "→ D8"
    }
    performed_procedures {
        uuid id PK "→ D8"
    }
    treatment_plan_items {
        uuid id PK "→ D9"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `dental_chart_events` | append-only (D-007); `CHECK (tooth IN (…FDI…))`; `void_reason` обязательна при `voids_event_id IS NOT NULL`; индексы `ix_dce__patient_tooth (organization_id, patient_id, tooth, observed_at)`, `ix_dce__record (medical_record_id)` |
| `tooth_states` | Проекция, PK `(patient_id, tooth)`; пересчитывается в той же транзакции (`ToothStateProjector`); ночная сверка «хэш проекции = хэш пересборки» (`projections-verify`) |
| Снимок формулы на дату | Вычисляется из журнала: `WHERE observed_at <= :at` |
| `periodontal_charts` | Этап B; версионируется так же, как медзаписи |
| `platform_tooth_conditions`, `platform_diagnosis_codes` | Глобальные справочники схемы `platform`, без RLS, только чтение для `tisi_app` |

---

## D8. Медзаписи, выполненные процедуры, подписи

```mermaid
erDiagram
    patients ||..o{ medical_records : "patient_id"
    branches ||..o{ medical_records : "branch_id"
    employees ||..o{ medical_records : "doctor_id"
    medical_record_templates |o..o{ medical_records : "template_id"
    users |o..o{ medical_records : "signed_by"
    medical_records ||--|{ medical_record_versions : "medical_record_id"
    signatures |o..o| medical_record_versions : "signature_id"
    medical_records ||--o{ medical_record_diagnoses : "medical_record_id"
    platform_diagnosis_codes |o..o{ medical_record_diagnoses : "icd10_code"
    custom_diagnoses |o..o{ medical_record_diagnoses : "custom_diagnosis_id"
    dental_chart_events |o..o{ medical_record_diagnoses : "dental_chart_event_id"
    specializations |o..o{ medical_record_templates : "specialization_id"
    employees |o..o{ phrase_snippets : "owner_employee_id"
    users ||..o{ signatures : "signer_user_id"
    employees |o..o{ signatures : "signer_employee_id"
    patients ||..o{ performed_procedures : "patient_id"
    branches ||..o{ performed_procedures : "branch_id"
    appointments |o..o{ performed_procedures : "appointment_id"
    medical_records |o..o{ performed_procedures : "medical_record_id"
    services ||..o{ performed_procedures : "service_id"
    employees ||..o{ performed_procedures : "doctor_id"
    employees |o..o{ performed_procedures : "assistant_id"
    treatment_plan_items |o..o{ performed_procedures : "treatment_plan_item_id"
    invoice_items |o..o| performed_procedures : "invoice_item_id"

    medical_records {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK
        uuid branch_id FK
        uuid appointment_id FK "частичный UK"
        uuid doctor_id FK "ответственный врач"
        text record_type "initial_exam, visit, consultation, surgery, hygiene, orthodontic, discharge"
        date visit_date
        text status "draft, signed, amended, entered_in_error"
        int current_version
        uuid template_id FK
        timestamptz signed_at
        uuid signed_by FK
        bool locked "true после подписи"
        timestamptz autosign_at
        int version
    }
    medical_record_versions {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid medical_record_id FK
        int version "UK record+version"
        text kind "draft_snapshot, signed, amendment"
        jsonb content "complaints, anamnesis_morbi, objective_status, diagnoses и др."
        text content_html "неизменяем после подписи"
        bytea content_hash "SHA-256 канонического JSON"
        bytea previous_hash "цепочка целостности"
        text amendment_reason "обязательна для amendment"
        uuid signature_id FK
    }
    medical_record_diagnoses {
        uuid id PK
        uuid organization_id FK
        uuid medical_record_id FK
        int version
        smallint tooth
        text_array surfaces
        text icd10_code FK
        uuid custom_diagnosis_id FK
        text text
        text kind "preliminary, final, concomitant"
        uuid dental_chart_event_id FK
    }
    medical_record_templates {
        uuid id PK
        uuid organization_id FK
        text name
        text record_type
        uuid specialization_id FK
        varchar locale
        jsonb schema
        jsonb defaults
        bool is_shared
        timestamptz archived_at
    }
    phrase_snippets {
        uuid id PK
        uuid organization_id FK
        uuid owner_employee_id FK "NULL для общих"
        text field_key "complaints, objective_status и др."
        text text
        int sort
        timestamptz archived_at
    }
    signatures {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid signer_user_id FK
        uuid signer_employee_id FK
        text method "simple_pin, eds_ncalayer, egov_mobile, patient_tablet"
        bytea signed_payload_hash
        bytea signature_data "CMS PKCS7 для ЭЦП или PNG"
        jsonb certificate_info
        timestamptz signed_at
        inet ip
        text user_agent
    }
    performed_procedures {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK
        uuid branch_id FK
        uuid appointment_id FK
        uuid medical_record_id FK
        uuid service_id FK
        uuid doctor_id FK "исполнитель, для зарплаты"
        uuid assistant_id FK
        smallint tooth
        text_array surfaces
        numeric quantity "CHECK больше 0"
        numeric unit_price
        numeric discount_amount
        numeric total "CHECK не меньше 0"
        uuid treatment_plan_item_id FK
        timestamptz performed_at
        text status "performed, voided"
        text void_reason
        uuid invoice_item_id FK
        int version
    }
    patients {
        uuid id PK "→ D4"
    }
    branches {
        uuid id PK "→ D2"
    }
    employees {
        uuid id PK "→ D2"
    }
    specializations {
        uuid id PK "→ D2"
    }
    users {
        uuid id PK "→ D1"
    }
    appointments {
        uuid id PK "→ D6"
    }
    services {
        uuid id PK "→ D5"
    }
    dental_chart_events {
        uuid id PK "→ D7"
    }
    platform_diagnosis_codes {
        text code PK "→ D7"
    }
    custom_diagnoses {
        uuid id PK "→ D7"
    }
    treatment_plan_items {
        uuid id PK "→ D9"
    }
    invoice_items {
        uuid id PK "→ D10"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `medical_records` | `UNIQUE (appointment_id) WHERE appointment_id IS NOT NULL`; при `locked = true` триггер запрещает изменение содержательных полей; переходы `draft → signed → amended`, `entered_in_error` только с причиной |
| `medical_record_versions` | append-only; `UNIQUE (medical_record_id, version)`; хранятся последние 20 `draft_snapshot`; `previous_hash` образует хэш-цепочку подписанных версий |
| `signatures` | append-only; `signature_data` — CMS/PKCS#7 (NCALayer/eGov) или PNG (планшет пациента) |
| `performed_procedures` | `CHECK (quantity > 0)`, `CHECK (total >= 0)`; `voided` только с причиной и только если строка не входит в проведённый счёт |
| `performed_procedures` → `procedure.performed` | Событие outbox запускает списание материалов (этап B, D12) и обновление зубной формулы (D7) |

---

## D9. Планы лечения

```mermaid
erDiagram
    patients ||..o{ treatment_plans : "patient_id"
    branches ||..o{ treatment_plans : "branch_id"
    employees ||..o{ treatment_plans : "doctor_id"
    price_lists |o..o{ treatment_plans : "price_list_id"
    signatures |o..o| treatment_plans : "acceptance_signature_id"
    documents |o..o| treatment_plans : "acceptance_document_id"
    treatment_plans ||--o{ treatment_plan_stages : "plan_id"
    treatment_plans ||--o{ treatment_plan_items : "plan_id"
    treatment_plan_stages ||--o{ treatment_plan_items : "stage_id"
    services ||..o{ treatment_plan_items : "service_id"
    employees |o..o{ treatment_plan_items : "doctor_id"
    performed_procedures |o..o| treatment_plan_items : "performed_procedure_id"
    appointments |o..o{ treatment_plan_items : "appointment_id"
    dental_chart_events |o..o| treatment_plan_items : "dental_chart_event_id"
    treatment_plans ||--o{ treatment_plan_revisions : "plan_id"

    treatment_plans {
        uuid id PK
        uuid organization_id FK
        text number "из number_sequences"
        uuid patient_id FK
        uuid branch_id FK
        uuid doctor_id FK "автор"
        text title
        uuid variant_group_id "общий для вариантов одного плана"
        text variant_label "A, B, Эконом, Оптимальный"
        text status "draft, presented, accepted, in_progress, completed, rejected, cancelled, superseded"
        timestamptz presented_at
        timestamptz accepted_at
        bool accepted_variant
        text rejection_reason
        date valid_until "цены действительны до"
        uuid price_list_id FK
        numeric total_amount "денормализовано, триггер"
        numeric discount_amount
        numeric final_amount
        numeric paid_amount
        numeric completed_amount
        int current_revision
        uuid acceptance_signature_id FK
        uuid acceptance_document_id FK
        int version
    }
    treatment_plan_stages {
        uuid id PK
        uuid organization_id FK
        uuid plan_id FK
        int sort
        text title "Санация, Эндодонтия, Протезирование"
        text status "pending, in_progress, completed, skipped"
        date planned_start
        text notes
    }
    treatment_plan_items {
        uuid id PK
        uuid organization_id FK
        uuid plan_id FK
        uuid stage_id FK
        uuid service_id FK
        smallint tooth
        text_array surfaces
        numeric quantity
        numeric unit_price "фиксируется из прайса"
        text discount_type "none, percent, amount"
        numeric discount_value
        numeric total
        uuid doctor_id FK "исполнитель, если другой"
        text status "planned, scheduled, in_progress, completed, cancelled, postponed"
        uuid performed_procedure_id FK
        uuid appointment_id FK
        uuid dental_chart_event_id FK "событие state planned"
        text postponed_reason
        int sort
    }
    treatment_plan_revisions {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid plan_id FK
        int revision
        jsonb snapshot "полный снимок плана"
        jsonb change_summary "diff"
        text reason
    }
    patients {
        uuid id PK "→ D4"
    }
    branches {
        uuid id PK "→ D2"
    }
    employees {
        uuid id PK "→ D2"
    }
    price_lists {
        uuid id PK "→ D5"
    }
    services {
        uuid id PK "→ D5"
    }
    appointments {
        uuid id PK "→ D6"
    }
    dental_chart_events {
        uuid id PK "→ D7"
    }
    performed_procedures {
        uuid id PK "→ D8"
    }
    signatures {
        uuid id PK "→ D8"
    }
    documents {
        uuid id PK "→ D15"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `treatment_plans` | `UNIQUE (variant_group_id) WHERE status IN ('accepted','in_progress','completed')`: в группе вариантов не больше одного принятого плана |
| `treatment_plans` (суммы) | `total_amount`, `discount_amount`, `final_amount` пересчитываются триггером из строк |
| `treatment_plan_revisions` | append-only; создаётся при каждом изменении плана после `presented` и при каждой смене статуса |

---

## D10. Финансы: счета, оплаты, возвраты, лицевой счёт

```mermaid
erDiagram
    branches ||..o{ invoices : "branch_id"
    patients ||..o{ invoices : "patient_id"
    patient_relations |o..o{ invoices : "payer_relation_id"
    appointments |o..o{ invoices : "appointment_id"
    treatment_plans |o..o{ invoices : "treatment_plan_id"
    employees |o..o{ invoices : "doctor_id"
    invoices |o--o{ invoices : "cancels_invoice_id"
    invoices ||--o{ invoice_items : "invoice_id"
    performed_procedures |o..o| invoice_items : "performed_procedure_id"
    services |o..o{ invoice_items : "service_id"
    inventory_items |o..o{ invoice_items : "inventory_item_id"
    discount_programs |o..o{ invoice_items : "discount_program_id"
    employees |o..o{ invoice_items : "doctor_id"
    branches ||..o{ payments : "branch_id"
    patients ||..o{ payments : "patient_id"
    payment_methods ||..o{ payments : "payment_method_id"
    cash_registers ||..o{ payments : "cash_register_id"
    cash_shifts |o..o{ payments : "cash_shift_id"
    cash_registers ||..o{ payment_methods : "cash_register_id"
    payments ||--o{ payment_allocations : "payment_id"
    invoices ||..o{ payment_allocations : "invoice_id"
    payment_allocations |o--o{ payment_allocations : "reverses_allocation_id"
    payments ||--o{ refunds : "payment_id"
    invoices |o..o{ refunds : "invoice_id"
    payment_methods ||..o{ refunds : "method_id"
    cash_registers ||..o{ refunds : "cash_register_id"
    cash_shifts |o..o{ refunds : "cash_shift_id"
    users |o..o{ refunds : "approved_by"
    patients ||--o{ patient_ledger_entries : "patient_id"
    branches ||..o{ patient_ledger_entries : "branch_id"
    patient_ledger_entries |o--o{ patient_ledger_entries : "reverses_entry_id"
    patients ||--o| patient_balances : "patient_id"

    invoices {
        uuid id PK
        uuid organization_id FK
        text number "UK org+number"
        uuid branch_id FK
        uuid patient_id FK
        text payer_type "patient, relative, insurance, company"
        uuid payer_relation_id FK
        uuid appointment_id FK
        uuid treatment_plan_id FK
        text status "draft, issued, partially_paid, paid, cancelled"
        timestamptz issued_at "после него строки неизменяемы"
        date due_date
        numeric subtotal
        numeric discount_total
        numeric total "CHECK не меньше 0"
        numeric paid_total
        numeric refunded_total
        numeric balance_due "GENERATED total - paid_total + refunded_total"
        char currency
        text cancelled_reason
        uuid cancels_invoice_id FK
        uuid doctor_id FK
        int version
    }
    invoice_items {
        uuid id PK
        uuid organization_id FK
        uuid invoice_id FK
        uuid performed_procedure_id FK
        uuid service_id FK
        uuid inventory_item_id FK "продажа товара"
        text description
        smallint tooth
        numeric quantity "CHECK больше 0"
        numeric unit_price "CHECK не меньше 0"
        numeric discount_amount
        uuid discount_program_id FK
        uuid discount_approved_by FK
        numeric total
        uuid doctor_id FK "исполнитель"
        numeric vat_rate
        int sort
    }
    payments {
        uuid id PK
        uuid organization_id FK
        text number
        uuid branch_id FK
        uuid patient_id FK
        text payer_name
        numeric amount "CHECK больше 0"
        char currency
        uuid payment_method_id FK
        uuid cash_register_id FK
        uuid cash_shift_id FK "обязательна для наличных"
        text status "pending, completed, failed, cancelled"
        timestamptz paid_at
        text external_ref "частичный UK org+method+ref"
        text idempotency_key "UK org+key"
        uuid fiscal_receipt_id FK "→ D11"
        text comment
        bool is_deposit
    }
    payment_allocations {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid payment_id FK
        uuid invoice_id FK
        numeric amount "CHECK не равно 0"
        uuid reverses_allocation_id FK
    }
    refunds {
        uuid id PK
        uuid organization_id FK
        text number
        uuid payment_id FK
        uuid invoice_id FK
        numeric amount "CHECK больше 0"
        uuid method_id FK
        uuid cash_register_id FK
        uuid cash_shift_id FK
        text reason_code "treatment_cancelled, overpayment, quality_complaint, duplicate_payment, other"
        text reason
        text status "pending_approval, approved, completed, rejected"
        uuid approved_by FK
        timestamptz approved_at
        timestamptz completed_at
        uuid fiscal_receipt_id FK "→ D11"
        text external_ref
    }
    payment_methods {
        uuid id PK
        uuid organization_id FK
        text code "cash, card, kaspi_qr, kaspi_transfer, bank_transfer, deposit, insurance, installment, certificate"
        text name
        uuid cash_register_id FK
        bool is_fiscal
        numeric commission_percent
        timestamptz archived_at
    }
    discount_programs {
        uuid id PK
        uuid organization_id FK
        text name
        text type "percent, amount"
        numeric value
        text applies_to "all, categories, services"
        uuid_array target_ids
        text requires_permission
        date valid_from
        date valid_to
        timestamptz archived_at
    }
    patient_ledger_entries {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid patient_id FK
        uuid branch_id FK
        text entry_type "invoice_issued, invoice_cancelled, payment_received, refund_paid, deposit_applied, write_off, correction"
        numeric amount "плюс увеличивает долг, минус уменьшает"
        text source_type "invoice, payment, refund, allocation, manual"
        uuid source_id "полиморфная ссылка"
        uuid reverses_entry_id FK
        timestamptz occurred_at
        text comment
    }
    patient_balances {
        uuid patient_id PK, FK
        uuid organization_id FK "для RLS, в database-design не перечислен явно"
        numeric balance "больше 0 долг, меньше 0 депозит"
        numeric debt
        numeric deposit
        timestamptz updated_at
    }
    cash_registers {
        uuid id PK "→ D11"
    }
    cash_shifts {
        uuid id PK "→ D11"
    }
    patients {
        uuid id PK "→ D4"
    }
    patient_relations {
        uuid id PK "→ D4"
    }
    branches {
        uuid id PK "→ D2"
    }
    employees {
        uuid id PK "→ D2"
    }
    users {
        uuid id PK "→ D1"
    }
    appointments {
        uuid id PK "→ D6"
    }
    treatment_plans {
        uuid id PK "→ D9"
    }
    performed_procedures {
        uuid id PK "→ D8"
    }
    services {
        uuid id PK "→ D5"
    }
    inventory_items {
        uuid id PK "→ D12"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `invoices` | `UNIQUE (organization_id, number)`; `CHECK (total >= 0)`, `CHECK (paid_total <= total + refunded_total)`; отмена только при `paid_total = 0`, иначе — возврат |
| `invoice_items` | Триггер запрещает INSERT/UPDATE/DELETE, если счёт не `draft`; `forbid_delete_if_posted()` |
| `payments` | `UNIQUE (organization_id, payment_method_id, external_ref) WHERE external_ref IS NOT NULL`; `UNIQUE (organization_id, idempotency_key)`; `completed` неизменяем (кроме `fiscal_receipt_id`) |
| `payment_allocations` | append-only; сумма распределений по платежу не больше суммы платежа (проверка в транзакции с `SELECT … FOR UPDATE` платежа и счёта); нераспределённый остаток = депозит |
| `refunds` | `amount` не больше возвратного остатка оплаты; SoD: `approved_by <> created_by` |
| `patient_ledger_entries` | append-only; баланс = `SUM(amount)`; исправление только сторнированием (`reverses_entry_id`) |
| `patient_balances` | Проекция, обновляется триггером; ночная сверка с журналом |

---

## D11. Финансы: кассы, смены, расходы, фискализация

```mermaid
erDiagram
    branches ||..o{ cash_registers : "branch_id"
    cash_registers ||--o{ cash_shifts : "cash_register_id"
    users ||..o{ cash_shifts : "opened_by"
    users |o..o{ cash_shifts : "closed_by"
    cash_registers ||--o{ cash_transactions : "cash_register_id"
    cash_shifts |o--o{ cash_transactions : "cash_shift_id"
    cash_transactions |o--o{ cash_transactions : "reverses_transaction_id"
    branches ||..o{ expenses : "branch_id"
    expense_categories ||..o{ expenses : "category_id"
    expense_categories |o--o{ expense_categories : "parent_id"
    suppliers |o..o{ expenses : "supplier_id"
    purchase_orders |o..o{ expenses : "purchase_order_id"
    cash_transactions |o..o| expenses : "cash_transaction_id"
    cash_registers |o..o{ expenses : "paid_from_register_id"
    files |o..o{ expenses : "document_file_id"
    payments |o..o{ fiscal_receipts : "payment_id"
    refunds |o..o{ fiscal_receipts : "refund_id"

    cash_registers {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK
        text name
        text type "cash, bank, kaspi, terminal"
        char currency
        uuid fiscal_device_id "онлайн-ККМ; таблица устройств — DMP-08"
        bool is_default
        timestamptz archived_at
    }
    cash_shifts {
        uuid id PK
        uuid organization_id FK
        uuid cash_register_id FK
        uuid opened_by FK
        timestamptz opened_at
        numeric opening_balance
        uuid closed_by FK
        timestamptz closed_at
        numeric closing_balance_expected "вычислено"
        numeric closing_balance_actual "пересчитано кассиром"
        numeric discrepancy "GENERATED"
        text status "open, closed"
    }
    cash_transactions {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid cash_register_id FK
        uuid cash_shift_id FK
        text direction "in, out"
        numeric amount "CHECK больше 0"
        text kind "payment, refund, expense, payroll, collection, transfer_in, transfer_out, adjustment"
        text source_type
        uuid source_id "полиморфная ссылка"
        uuid reverses_transaction_id FK
        timestamptz occurred_at
        text comment
    }
    expense_categories {
        uuid id PK
        uuid organization_id FK
        text name
        uuid parent_id FK
        text kind "cogs, opex, payroll, tax, capex"
        timestamptz archived_at
    }
    expenses {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK
        uuid category_id FK
        numeric amount "CHECK больше 0"
        date expense_date
        uuid supplier_id FK
        uuid purchase_order_id FK
        uuid cash_transaction_id FK
        uuid paid_from_register_id FK
        uuid document_file_id FK
        text comment
        text status "recorded, cancelled"
        text cancel_reason
    }
    fiscal_receipts {
        uuid id PK
        uuid organization_id FK
        uuid payment_id FK
        uuid refund_id FK
        text type "sale, return"
        text provider "webkassa, rekassa и др."
        text provider_receipt_id
        text fiscal_sign
        text ofd_url
        text status "pending, sent, failed"
        jsonb request
        jsonb response
        int attempts
        text last_error
    }
    branches {
        uuid id PK "→ D2"
    }
    users {
        uuid id PK "→ D1"
    }
    payments {
        uuid id PK "→ D10"
    }
    refunds {
        uuid id PK "→ D10"
    }
    suppliers {
        uuid id PK "→ D12"
    }
    purchase_orders {
        uuid id PK "→ D12"
    }
    files {
        uuid id PK "→ D15"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `cash_shifts` | `UNIQUE (cash_register_id) WHERE status = 'open'`: одна открытая смена на кассу |
| `cash_transactions` | append-only; отмена — встречная транзакция с `reverses_transaction_id` |
| `fiscal_receipts` | Ровно одна из ссылок `payment_id` / `refund_id` (проверка в FiscalModule); повтор отправки — очередь `fiscal`, сериализация по кассе |
| `cash_registers.fiscal_device_id` | Целевой таблицы в database-design.md нет. Предложение — `fiscal_devices` (DMP-08, D19) |

---

## D12. Склад и закупки (этап B)

```mermaid
erDiagram
    branches ||..o{ warehouses : "branch_id"
    inventory_categories |o--o{ inventory_categories : "parent_id"
    inventory_categories ||..o{ inventory_items : "category_id"
    units ||..o{ inventory_items : "base_unit_id"
    units ||..o{ inventory_items : "purchase_unit_id"
    inventory_items ||--o{ inventory_item_warehouse_settings : "item_id"
    warehouses ||--o{ inventory_item_warehouse_settings : "warehouse_id"
    suppliers ||..o{ purchase_orders : "supplier_id"
    warehouses ||..o{ purchase_orders : "warehouse_id"
    purchase_orders ||--o{ purchase_order_items : "purchase_order_id"
    inventory_items ||..o{ purchase_order_items : "item_id"
    units ||..o{ purchase_order_items : "unit_id"
    inventory_items ||--o{ stock_batches : "item_id"
    inventory_items ||..o{ stock_movements : "item_id"
    stock_batches |o..o{ stock_movements : "batch_id"
    warehouses ||..o{ stock_movements : "warehouse_id"
    stock_movements |o--o{ stock_movements : "reverses_movement_id"
    warehouses ||--o{ stock_balances : "warehouse_id"
    inventory_items ||--o{ stock_balances : "item_id"
    stock_batches |o--o{ stock_balances : "batch_id"
    warehouses ||..o{ stock_transfers : "from_warehouse_id"
    warehouses ||..o{ stock_transfers : "to_warehouse_id"
    stock_transfers ||--o{ stock_transfer_items : "transfer_id"
    inventory_items ||..o{ stock_transfer_items : "item_id"
    stock_batches |o..o{ stock_transfer_items : "batch_id"
    warehouses ||..o{ inventory_counts : "warehouse_id"
    inventory_counts ||--o{ inventory_count_items : "count_id"
    inventory_items ||..o{ inventory_count_items : "item_id"
    stock_batches |o..o{ inventory_count_items : "batch_id"

    warehouses {
        uuid id PK
        uuid organization_id FK
        uuid branch_id FK
        text name
        text type "main, cabinet, transit"
        timestamptz archived_at
    }
    units {
        uuid id PK
        uuid organization_id FK "NULL для глобальной единицы"
        text code "pcs, ml, g, pack, capsule, carpule"
        text name
    }
    inventory_categories {
        uuid id PK
        uuid organization_id FK
        text name
        uuid parent_id FK
        timestamptz archived_at
    }
    inventory_items {
        uuid id PK
        uuid organization_id FK
        uuid category_id FK
        text name
        text sku
        text barcode
        uuid base_unit_id FK
        uuid purchase_unit_id FK
        numeric purchase_to_base_ratio "1 упаковка = 50 карпул"
        bool track_batches
        bool track_expiry
        numeric min_stock
        bool is_sellable
        numeric sale_price
        timestamptz archived_at
    }
    inventory_item_warehouse_settings {
        uuid item_id PK, FK
        uuid warehouse_id PK, FK
        numeric min_qty
        numeric reorder_qty
    }
    suppliers {
        uuid id PK
        uuid organization_id FK
        text name
        text bin
        text contact_name
        varchar phone
        text email
        text address
        int payment_terms_days
        text notes
        timestamptz archived_at
    }
    purchase_orders {
        uuid id PK
        uuid organization_id FK
        text number
        uuid supplier_id FK
        uuid warehouse_id FK
        text status "draft, sent, partially_received, received, cancelled"
        timestamptz expected_at
        numeric total
        text comment
    }
    purchase_order_items {
        uuid id PK
        uuid organization_id FK
        uuid purchase_order_id FK
        uuid item_id FK
        numeric quantity
        uuid unit_id FK
        numeric unit_price
        numeric received_quantity
    }
    stock_batches {
        uuid id PK
        uuid organization_id FK
        uuid item_id FK
        text batch_number "UK item+batch_number+expires_at"
        date expires_at
        numeric unit_cost "14,4 за базовую единицу"
    }
    stock_movements {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid item_id FK
        uuid batch_id FK
        uuid warehouse_id FK
        numeric quantity "плюс приход, минус расход"
        numeric unit_cost
        text movement_type "receipt, write_off_procedure, write_off_manual, write_off_expired, transfer_out, transfer_in, inventory_adjustment, sale, return_to_supplier"
        text source_type "performed_procedure, purchase_order, transfer, inventory_count, invoice_item"
        uuid source_id "полиморфная ссылка"
        uuid reverses_movement_id FK
        text reason
        timestamptz occurred_at
    }
    stock_balances {
        uuid organization_id FK
        uuid warehouse_id FK "ключ warehouse+item+batch, NULL-safe"
        uuid item_id FK
        uuid batch_id FK "NULL без партий"
        numeric quantity
        numeric value
    }
    stock_transfers {
        uuid id PK
        uuid organization_id FK
        text number
        uuid from_warehouse_id FK
        uuid to_warehouse_id FK
        text status "draft, in_transit, received, cancelled"
        timestamptz sent_at
        timestamptz received_at
    }
    stock_transfer_items {
        uuid id PK
        uuid organization_id FK
        uuid transfer_id FK "имя FK по конвенции, поля строк не детализированы"
        uuid item_id FK
        uuid batch_id FK
        numeric quantity
    }
    inventory_counts {
        uuid id PK
        uuid organization_id FK
        uuid warehouse_id FK
        text status "in_progress, completed, cancelled"
        timestamptz started_at
        timestamptz completed_at
    }
    inventory_count_items {
        uuid id PK
        uuid organization_id FK
        uuid count_id FK "имя FK по конвенции"
        uuid item_id FK
        uuid batch_id FK
        numeric expected_qty
        numeric counted_qty
        numeric difference
    }
    branches {
        uuid id PK "→ D2"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `stock_batches` | `UNIQUE (item_id, batch_number, expires_at)` |
| `stock_movements` | append-only; списание по процедуре — FEFO со склада кабинета по событию `procedure.performed` (очередь `inventory`); корректировка в течение 24 ч — движение с `reverses_movement_id` |
| `stock_balances` | Проекция с NULL-safe ключом `(warehouse_id, item_id, batch_id)`; `CHECK (quantity >= 0)` только при настройке `forbid_negative_stock` |
| `inventory_counts` | При завершении создаются движения `inventory_adjustment` |
| `units` | Глобальный и арендный справочник: глобальные строки имеют `organization_id IS NULL`; RLS-политика для этой таблицы расширена: `organization_id IS NULL OR organization_id = current_setting(...)` (детали — [multi-tenancy.md](multi-tenancy.md)) |

---

## D13. CRM, задачи, recall

```mermaid
erDiagram
    pipelines ||--o{ pipeline_stages : "pipeline_id"
    pipelines ||..o{ leads : "pipeline_id"
    pipeline_stages ||..o{ leads : "stage_id"
    acquisition_sources |o..o{ leads : "source_id"
    services |o..o{ leads : "service_id"
    memberships |o..o{ leads : "assignee_membership_id"
    patients |o..o{ leads : "patient_id"
    treatment_plans |o..o{ leads : "treatment_plan_id"
    lost_reasons |o..o{ leads : "lost_reason_id"
    branches |o..o{ leads : "branch_id"
    leads ||--o{ lead_stage_history : "lead_id"
    pipeline_stages |o..o{ lead_stage_history : "from_stage_id"
    pipeline_stages ||..o{ lead_stage_history : "to_stage_id"
    memberships |o..o{ tasks : "assignee_membership_id"
    automation_rules |o..o{ tasks : "automation_rule_id"
    patients ||..o{ recalls : "patient_id"
    appointments |o..o{ recalls : "appointment_id"
    performed_procedures |o..o{ recalls : "source_performed_procedure_id"

    pipelines {
        uuid id PK
        uuid organization_id FK
        text name
        text type "leads, treatment_plan_sales, recall"
        bool is_default
        timestamptz archived_at
    }
    pipeline_stages {
        uuid id PK
        uuid organization_id FK
        uuid pipeline_id FK
        text name
        int sort
        text kind "open, won, lost"
        int sla_minutes
        timestamptz archived_at
    }
    leads {
        uuid id PK
        uuid organization_id FK
        text number
        uuid pipeline_id FK
        uuid stage_id FK
        text full_name
        varchar phone
        text phone_normalized
        text email
        uuid source_id FK
        jsonb utm
        text interest
        uuid service_id FK
        numeric estimated_value
        uuid assignee_membership_id FK
        uuid patient_id FK
        uuid treatment_plan_id FK
        text status "open, won, lost"
        uuid lost_reason_id FK
        timestamptz first_response_at "для SLA"
        timestamptz closed_at
        text external_ref "Instagram, сайт, 2GIS"
        uuid branch_id FK
        int version
    }
    lead_stage_history {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid lead_id FK
        uuid from_stage_id FK
        uuid to_stage_id FK
        timestamptz changed_at
    }
    lost_reasons {
        uuid id PK
        uuid organization_id FK
        text name
        timestamptz archived_at
    }
    tasks {
        uuid id PK
        uuid organization_id FK
        text title
        text description
        text type "call, message, follow_up, recall, lab_check, other"
        timestamptz due_at
        uuid assignee_membership_id FK
        text status "open, done, cancelled"
        text priority
        text related_type "patient, lead, appointment, treatment_plan, invoice, lab_order"
        uuid related_id "полиморфная ссылка"
        timestamptz completed_at
        uuid completed_by FK
        text result_note
        uuid automation_rule_id FK
    }
    recalls {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK
        text type "hygiene, checkup, treatment_continuation, ortho_control, custom"
        date due_date
        text status "pending, contacted, booked, declined, cancelled"
        uuid appointment_id FK
        uuid source_performed_procedure_id FK
        text note
    }
    memberships {
        uuid id PK "→ D1"
    }
    branches {
        uuid id PK "→ D2"
    }
    patients {
        uuid id PK "→ D4"
    }
    acquisition_sources {
        uuid id PK "→ D4"
    }
    services {
        uuid id PK "→ D5"
    }
    appointments {
        uuid id PK "→ D6"
    }
    performed_procedures {
        uuid id PK "→ D8"
    }
    treatment_plans {
        uuid id PK "→ D9"
    }
    automation_rules {
        uuid id PK "→ D14"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `lead_stage_history` | append-only |
| `tasks.related_id` | Полиморфная ссылка (`related_type`); проверка существования и прав — в TasksModule |
| `leads.phone_normalized` | Используется для сопоставления лида с пациентом (`patient_contacts.value_normalized`) |

---

## D14. Коммуникации, автоматизации, уведомления

```mermaid
erDiagram
    branches |o..o{ message_channels : "branch_id"
    message_templates |o..o{ automation_rules : "template_id"
    patients |o..o{ outbound_messages : "patient_id"
    leads |o..o{ outbound_messages : "lead_id"
    message_channels ||..o{ outbound_messages : "channel_id"
    message_templates |o..o{ outbound_messages : "template_id"
    automation_rules |o..o{ outbound_messages : "automation_rule_id"
    outbound_messages |o--o{ outbound_messages : "fallback_of_message_id"
    outbound_messages ||--o{ message_delivery_events : "message_id"
    patients |o..o{ inbound_messages : "patient_id"
    leads |o..o{ inbound_messages : "lead_id"
    outbound_messages |o..o{ inbound_messages : "related_message_id"
    memberships ||..o{ notifications : "recipient_membership_id"
    memberships ||--o{ notification_preferences : "membership_id"

    message_channels {
        uuid id PK
        uuid organization_id FK
        text channel "sms, whatsapp, telegram, email"
        text provider "mobizon, smsc, whatsapp_cloud, wazzup, telegram_bot, smtp, platform_default"
        bytea config_encrypted "ключи API, шифруются"
        text sender_name
        text status "active, error, disabled"
        text last_error
        int priority "порядок каскада"
        uuid branch_id FK
    }
    message_templates {
        uuid id PK
        uuid organization_id FK
        text code "appointment_reminder_24h, appointment_confirmation и др."
        text name
        text channel "NULL для любого канала"
        text purpose "service, marketing"
        jsonb bodies "ru, kk, en"
        text_array variables
        text whatsapp_template_name "одобренный шаблон Meta"
        bool is_system
        timestamptz archived_at
    }
    automation_rules {
        uuid id PK
        uuid organization_id FK
        text name
        text trigger "appointment.created, appointment.reminder, appointment.completed, appointment.no_show, invoice.overdue, patient.birthday, recall.due, treatment_plan.presented_not_accepted, lead.created"
        int offset_minutes
        jsonb conditions
        text action "send_message, create_task"
        uuid template_id FK
        jsonb task_template
        jsonb send_window "окно отправки 09:00-21:00"
        bool enabled
        timestamptz archived_at
    }
    outbound_messages {
        uuid id PK
        uuid organization_id FK
        uuid patient_id FK
        uuid lead_id FK
        text channel
        uuid channel_id FK
        text to_address
        uuid template_id FK
        varchar locale
        text body "отрендеренный текст"
        text purpose
        text related_type
        uuid related_id "полиморфная ссылка"
        uuid automation_rule_id FK
        timestamptz scheduled_at
        text status "scheduled, queued, sent, delivered, read, failed, cancelled, skipped_no_consent, skipped_quiet_hours"
        text provider_message_id
        numeric cost "10,4"
        char cost_currency
        int attempts
        text last_error
        uuid fallback_of_message_id FK "каскад"
        text dedupe_key UK "rule:appointment:offset"
    }
    message_delivery_events {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid message_id FK
        text status
        jsonb provider_payload
        timestamptz occurred_at
    }
    inbound_messages {
        uuid id PK
        uuid organization_id FK
        text channel
        text from_address
        uuid patient_id FK
        uuid lead_id FK
        text body
        timestamptz received_at
        uuid related_message_id FK
        text interpreted_action "confirm, cancel, stop, unknown"
        timestamptz processed_at
    }
    notifications {
        uuid id PK
        uuid organization_id FK
        uuid recipient_membership_id FK
        text type "appointment.created_online, appointment.cancelled, task.assigned, lead.new, stock.low, invoice.overdue, integration.error, subscription.expiring"
        text title
        text body
        jsonb payload
        timestamptz read_at
        text link
    }
    notification_preferences {
        uuid membership_id PK, FK
        text type PK
        bool in_app
        bool email
        bool push
    }
    branches {
        uuid id PK "→ D2"
    }
    memberships {
        uuid id PK "→ D1"
    }
    patients {
        uuid id PK "→ D4"
    }
    leads {
        uuid id PK "→ D13"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `outbound_messages` | `dedupe_key` UNIQUE исключает повторную отправку одного напоминания; перед отправкой проверяются согласия (`patient_communication_consents`) и тихие часы (`skipped_no_consent`, `skipped_quiet_hours`) |
| `message_delivery_events` | append-only; статусы провайдера (через `webhooks-inbound`) |
| `message_channels.config_encrypted` | Шифрование на уровне приложения (AES-256-GCM, DEK организации) |
| `notification_preferences` | PK `(membership_id, type)` |

---

## D15. Файлы, документы, лаборатории

```mermaid
erDiagram
    files ||--o{ attachments : "file_id"
    patients |o..o{ attachments : "patient_id"
    document_templates ||..o{ documents : "template_id"
    patients |o..o{ documents : "patient_id"
    files |o..o| documents : "pdf_file_id"
    documents ||--o{ document_signatures : "document_id"
    signatures ||..o{ document_signatures : "signature_id"
    labs ||..o{ lab_orders : "lab_id"
    patients ||..o{ lab_orders : "patient_id"
    employees ||..o{ lab_orders : "doctor_id"
    treatment_plan_items |o..o{ lab_orders : "treatment_plan_item_id"
    lab_orders ||--o{ lab_order_events : "lab_order_id"

    files {
        uuid id PK
        uuid organization_id FK
        text storage_key "org/org_id/yyyy/mm/uuid"
        text bucket
        text original_name
        text mime_type
        bigint size_bytes
        text sha256
        text kind "photo, xray, ct, document, signature, avatar, export, import, other"
        text status "uploading, ready, infected, deleted"
        timestamptz scanned_at
        int width
        int height
        text thumbnail_key
        timestamptz taken_at
        text dicom_study_uid
        timestamptz deleted_at
        date retention_until
    }
    attachments {
        uuid id PK
        uuid organization_id FK
        uuid file_id FK
        text entity_type "patient, appointment, medical_record, tooth, treatment_plan, invoice, expense, lab_order, lead"
        uuid entity_id "полиморфная ссылка"
        uuid patient_id FK "денормализовано для галереи"
        smallint tooth
        text caption
        text category "intraoral_photo, extraoral_photo, opg, periapical, cbct, consent, contract, other"
    }
    document_templates {
        uuid id PK
        uuid organization_id FK
        text type "informed_consent, contract, treatment_plan, invoice, act, receipt, medical_extract, prescription, anamnesis_form, personal_data_consent"
        text name
        varchar locale
        text body_html "Handlebars"
        jsonb variables
        text requires_signature "none, patient, doctor, both"
        int version "версия шаблона"
        bool is_system
        timestamptz archived_at
    }
    documents {
        uuid id PK
        uuid organization_id FK
        text number "NULL"
        uuid template_id FK
        int template_version
        text type
        uuid patient_id FK
        text related_type
        uuid related_id "полиморфная ссылка"
        varchar locale
        jsonb data_snapshot "данные на момент генерации"
        text html_hash
        uuid pdf_file_id FK
        text status "generated, sent_for_signature, signed, voided"
        timestamptz signed_at
        text voided_reason
    }
    document_signatures {
        uuid document_id PK, FK
        uuid signature_id PK, FK
        text signer_role "patient, representative, doctor, clinic"
    }
    labs {
        uuid id PK
        uuid organization_id FK
        text name
        text contact
        varchar phone
        jsonb price_list
        timestamptz archived_at
    }
    lab_orders {
        uuid id PK
        uuid organization_id FK
        text number
        uuid lab_id FK
        uuid patient_id FK
        uuid doctor_id FK
        uuid treatment_plan_item_id FK
        text work_type "коронка, мост, каппа, вкладка"
        smallint_array teeth
        text shade "шкала VITA"
        text material
        timestamptz sent_at
        timestamptz due_at
        timestamptz received_at
        timestamptz fitted_at
        text status "draft, sent, in_work, ready, received, fitted, remake, cancelled"
        numeric cost "себестоимость"
        text notes
    }
    lab_order_events {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "append-only"
        uuid lab_order_id FK
        text from_status
        text to_status
        text comment
    }
    patients {
        uuid id PK "→ D4"
    }
    employees {
        uuid id PK "→ D2"
    }
    signatures {
        uuid id PK "→ D8"
    }
    treatment_plan_items {
        uuid id PK "→ D9"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `files.storage_key` | Префикс `org/{org_id}/…` — изоляция в S3 (см. [multi-tenancy.md](multi-tenancy.md)); загрузка — presigned PUT, скачивание — presigned GET на 5 мин с аудитом `file.downloaded` |
| `files.status` | `uploading → ready` после ClamAV (очередь `files-process`), иначе `infected` |
| `attachments.entity_id` | Полиморфная ссылка; целостность и права проверяет FilesModule |
| `documents.data_snapshot` | Неизменяем; при изменении данных генерируется новый документ |
| `lab_order_events` | append-only |
| `labs`, `lab_orders` | Этап B |

---

## D16. Платформа и подписки

```mermaid
erDiagram
    platform_plans ||--o{ platform_plan_prices : "plan_id"
    platform_plans ||--o{ platform_plan_features : "plan_id"
    platform_features ||--o{ platform_plan_features : "feature_code"
    organizations ||--o{ subscriptions : "organization_id"
    platform_plans ||..o{ subscriptions : "plan_id"
    organizations ||--o{ subscription_invoices : "organization_id"
    subscription_invoices ||--o{ subscription_payments : "invoice_id"
    files |o..o{ subscription_invoices : "pdf_file_id"

    platform_plans {
        uuid id PK
        text code UK "start, standard, professional, enterprise"
        jsonb name "i18n"
        int included_doctors
        int max_doctors "NULL без лимита"
        int storage_gb
        bool is_public
        int sort
    }
    platform_plan_prices {
        uuid id PK
        uuid plan_id FK "UK plan+country+period+valid_from"
        char country_code
        char currency
        text billing_period "month, year"
        numeric price_per_branch
        numeric price_extra_doctor
        date valid_from
        date valid_to
    }
    platform_features {
        text code PK "crm, inventory, payroll, online_booking, custom_roles, api_access, multi_branch_analytics, labs, telephony, audit_export"
        jsonb name
        text type "boolean, limit"
    }
    platform_plan_features {
        uuid plan_id PK, FK
        text feature_code PK, FK
        bool enabled
        int limit_value
    }
    subscriptions {
        uuid id PK
        uuid organization_id FK
        uuid plan_id FK
        text status "trialing, active, past_due, cancelled, expired"
        text billing_period "month, year"
        int branches_count
        int extra_doctors
        jsonb addons
        timestamptz current_period_start
        timestamptz current_period_end
        bool cancel_at_period_end
        text payment_provider "kaspi_business, card_acquiring, invoice"
        text provider_subscription_ref
        int version
    }
    subscription_invoices {
        uuid id PK
        uuid organization_id FK
        text number
        date period_start
        date period_end
        numeric amount
        char currency
        text status "open, paid, void, uncollectible"
        timestamptz due_at
        timestamptz paid_at
        uuid pdf_file_id FK
        jsonb lines "снимок расчёта"
    }
    subscription_payments {
        uuid id PK
        uuid organization_id FK
        uuid invoice_id FK
        numeric amount
        text provider
        text provider_payment_ref UK
        text status
        jsonb raw_payload
    }
    organizations {
        uuid id PK "→ D2"
    }
    files {
        uuid id PK "→ D15"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `subscriptions` | `UNIQUE (organization_id) WHERE status IN ('trialing','active','past_due')`: одна живая подписка |
| `platform_plan_prices` | `UNIQUE (plan_id, country_code, billing_period, valid_from)` |
| `subscription_payments` | `provider_payment_ref` UNIQUE (идемпотентность callback провайдера) |
| `platform.*` | Без RLS; запись только через PlatformAdminModule (роль `tisi_platform`), `tisi_app` — только чтение |
| `subscription_invoices` | Ссылки на `subscriptions` в database-design.md нет; счёт привязан к организации, расчёт зафиксирован в `lines` |

---

## D17. Аудит, outbox, идемпотентность, интеграции, импорт/экспорт

```mermaid
erDiagram
    organizations |o..o{ audit_logs : "organization_id, логическая ссылка"
    users |o..o{ audit_logs : "actor_user_id, логическая ссылка"
    organizations ||--o{ outbox_events : "organization_id"
    organizations ||--o{ idempotency_keys : "organization_id"
    users ||..o{ idempotency_keys : "user_id"
    webhook_endpoints ||--o{ webhook_deliveries : "endpoint_id"
    outbox_events |o..o{ webhook_deliveries : "event_id"
    organizations ||--o{ webhook_endpoints : "organization_id"
    organizations ||--o{ api_keys : "organization_id"
    organizations ||--o{ integration_connections : "organization_id"
    users ||..o{ data_exports : "requested_by"
    files |o..o| data_exports : "file_id"
    files ||..o{ data_imports : "file_id"
    files |o..o{ data_imports : "errors_file_id"

    audit_logs {
        uuid id PK
        uuid organization_id "NULL для платформенных событий"
        timestamptz created_at "append-only, месячные партиции, хранение от 5 лет"
        uuid actor_user_id
        uuid actor_membership_id
        text actor_type "user, system, support, api_key, patient"
        uuid impersonated_by
        text action "patient.viewed, medical_record.signed, payment.refunded и др."
        text entity_type
        uuid entity_id
        uuid patient_id
        uuid branch_id
        jsonb changes "ИИН маскируется"
        text request_id
        inet ip
        text user_agent
        bytea prev_hash
        bytea hash "хэш-цепочка в пределах организации и партиции"
    }
    outbox_events {
        uuid id PK
        uuid organization_id FK
        text aggregate_type
        uuid aggregate_id
        text event_type "patient.created, appointment.status_changed и др."
        jsonb payload
        timestamptz created_at
        timestamptz published_at "NULL пока не опубликовано"
        int attempts
    }
    idempotency_keys {
        uuid organization_id PK, FK
        text key PK
        uuid user_id FK
        text method
        text path
        text request_hash
        int response_status
        jsonb response_body
        timestamptz created_at
        timestamptz expires_at "24 ч"
    }
    webhook_endpoints {
        uuid id PK
        uuid organization_id FK
        text url
        bytea secret_encrypted
        text_array events
        bool enabled
        int failure_count
        timestamptz archived_at
    }
    webhook_deliveries {
        uuid id PK
        uuid organization_id FK
        timestamptz created_at "std-log"
        uuid endpoint_id FK
        uuid event_id
        text status
        int response_code
        int attempt
        timestamptz next_retry_at
        int duration_ms
    }
    api_keys {
        uuid id PK
        uuid organization_id FK
        text name
        text prefix "видимая часть"
        text key_hash
        text_array scopes
        timestamptz last_used_at
        timestamptz expires_at
        timestamptz revoked_at
    }
    integration_connections {
        uuid id PK
        uuid organization_id FK
        text type "kaspi_pay, webkassa, binotel, google_calendar, two_gis_booking и др."
        bytea config_encrypted
        text status
        timestamptz last_sync_at
        text last_error
    }
    data_exports {
        uuid id PK
        uuid organization_id FK
        uuid requested_by FK
        text scope "full, patients, finance, patient_single"
        text format "zip_json_csv, xlsx"
        text status
        uuid file_id FK
        timestamptz expires_at
        bool password_protected
    }
    data_imports {
        uuid id PK
        uuid organization_id FK
        text type "patients, services, appointments, balances"
        text source_system "excel, dentist_plus, ident, other"
        uuid file_id FK
        jsonb mapping
        text status "uploaded, validated, importing, completed, failed, rolled_back"
        jsonb stats
        uuid errors_file_id FK
    }
    organizations {
        uuid id PK "→ D2"
    }
    users {
        uuid id PK "→ D1"
    }
    files {
        uuid id PK "→ D15"
    }
```

| Таблица | Ограничение / правило |
|---|---|
| `audit.audit_logs` | append-only (запрет `UPDATE/DELETE` для `tisi_app`), месячные партиции, хэш-цепочка `prev_hash → hash`; чтение — роль `tisi_audit_reader`. Ссылки на `organizations`/`users`/`patients` логические: FK на партиционированный журнал не объявляются, чтобы удаление и анонимизация не блокировались журналом |
| `outbox_events` | Вставляется в одной транзакции с бизнес-изменением; OutboxRelay (процесс `worker`) публикует в BullMQ `domain-events` и в WebSocket и проставляет `published_at` (см. [system-architecture.md](system-architecture.md)). Расширения — DMP-02 |
| `idempotency_keys` | PK `(organization_id, key)`; хранение 24 ч; другое тело с тем же ключом → `409 IDEMPOTENCY_KEY_REUSED` |
| `webhook_deliveries.event_id` | Ссылка на `outbox_events.id` логическая: outbox очищается раньше журнала доставок |
| `api_keys` | Этап C; секрет хранится только в виде `key_hash` |
| `data_imports` | Откат по пометке импортированных строк; поле `import_id` в целевых таблицах — DMP-21 |

---

## D18. Отчётность (схема `reporting`)

```mermaid
erDiagram
    branches ||..o{ reporting_daily_branch_metrics : "branch_id"
    employees ||..o{ reporting_daily_doctor_metrics : "doctor_id"
    branches |o..o{ reporting_receivables_aging : "branch_id"
    branches |o..o{ reporting_treatment_plan_funnel : "branch_id"

    reporting_daily_branch_metrics {
        uuid organization_id "RLS"
        uuid branch_id "ключ агрегата org+branch+date"
        date date
        numeric revenue_invoiced
        numeric revenue_paid
        numeric refunds
        numeric expenses
        int new_patients
        int returning_patients
        int appointments_total
        int completed
        int cancelled
        int no_show
        int online_bookings
        int chair_minutes_available
        int chair_minutes_booked
    }
    reporting_daily_doctor_metrics {
        uuid organization_id "RLS"
        uuid doctor_id "ключ агрегата org+doctor+date"
        date date
        numeric revenue_performed
        numeric revenue_paid
        int patients_seen
        int minutes_scheduled
        int minutes_booked
        numeric avg_check
        int plans_presented
        int plans_accepted
    }
    reporting_receivables_aging {
        uuid organization_id "view, состав колонок ориентировочный"
        uuid branch_id
        text bucket "0-30, 31-60, 61-90, 90+ дней"
        numeric amount
    }
    reporting_treatment_plan_funnel {
        uuid organization_id "view, состав колонок ориентировочный"
        uuid branch_id
        text stage "presented, accepted, in_progress, completed"
        int plans_count
        numeric amount
    }
    branches {
        uuid id PK "→ D2"
    }
    employees {
        uuid id PK "→ D2"
    }
```

| Объект | Тип | Правило |
|---|---|---|
| `reporting.daily_branch_metrics`, `reporting.daily_doctor_metrics` | Таблицы-агрегаты | Инкрементально по событиям (очередь `reports-aggregate`) и ночной пересчёт за 7 дней (cron `reports.nightly-recompute`); RLS действует |
| `reporting.receivables_aging`, `reporting.treatment_plan_funnel` | VIEW | Онлайн; состав колонок на диаграмме ориентировочный, окончательный — в спецификации отчётов (REP) |

---

## D19. Предложения к модели данных — НЕ входят в database-design.md

> **Предложение, не в database-design.md.** Таблицы ниже пока не утверждены. Канонические формулировки и обоснование — раздел «Предложения к модели данных» в [backend-architecture.md](backend-architecture.md) (DMP-xx). Поля на диаграмме ориентировочные (ключевые). После утверждения таблицы переносятся в database-design.md и на соответствующие доменные диаграммы. В Mermaid нет пунктирных сущностей, поэтому все связи здесь пунктирные, а у каждой сущности в первом поле стоит пометка `DMP-xx`.

```mermaid
erDiagram
    outbox_events |o..o{ processed_events : "event_id"
    branches |o..o{ call_logs : "branch_id"
    patients |o..o{ call_logs : "patient_id"
    leads |o..o{ call_logs : "lead_id"
    employees |o..o{ call_logs : "employee_id"
    integration_connections |o..o{ call_logs : "integration_connection_id"
    regulatory_submissions ||..o{ regulatory_exchange_log : "submission_id"
    integration_connections |o..o{ inbound_webhook_events : "connection_id"
    support_access_grants ||..o{ support_sessions : "grant_id"
    cash_registers ||..o| fiscal_devices : "cash_register_id"
    integration_connections |o..o{ fiscal_devices : "integration_connection_id"
    payments |o..o| payment_intents : "payment_id"
    memberships ||..o{ push_subscriptions : "membership_id"
    branches ||..o{ device_agents : "branch_id"
    device_agents |o..o{ files : "device_agent_id"
    files |o..o{ accounting_exports : "file_id"
    integration_connections ||..o{ external_resource_mappings : "integration_connection_id"
    files ||..o{ ai_analyses : "file_id"
    message_channels ||..o{ messenger_bindings : "channel_id"
    patients ||..o{ messenger_bindings : "patient_id"

    processed_events {
        text handler PK "DMP-01"
        uuid event_id PK
        uuid organization_id
        timestamptz processed_at
    }
    call_logs {
        uuid id PK "DMP-03"
        uuid organization_id FK
        uuid branch_id FK
        uuid integration_connection_id FK
        text provider_call_id UK
        text direction "inbound, outbound"
        text from_number
        text to_number
        uuid patient_id FK
        uuid lead_id FK
        uuid employee_id FK
        text status
        timestamptz started_at
        int duration_sec
        uuid recording_file_id FK
    }
    regulatory_submissions {
        uuid id PK "DMP-04"
        uuid organization_id FK
        text system "национальная система, перечень уточняется с МЗ и РЦЭЗ"
        text entity_type
        uuid entity_id
        text status
        text external_id
        int attempts
    }
    regulatory_exchange_log {
        uuid id PK "DMP-04, append-only"
        uuid organization_id FK
        uuid submission_id FK
        text direction
        int http_status
        timestamptz occurred_at
    }
    inbound_webhook_events {
        uuid id PK "DMP-05"
        uuid organization_id "определяется по connection"
        text provider "UK provider+external_event_id"
        uuid connection_id FK
        text external_event_id
        bool signature_valid
        jsonb payload
        timestamptz received_at
        timestamptz processed_at
        text status
    }
    platform_cell_directory {
        citext org_slug PK "DMP-06, БД tisi_directory, без ПДн"
        uuid organization_id
        text cell_code "kz1, uz1"
        text status
    }
    platform_user_directory {
        bytea email_hmac PK "DMP-06"
        text_array cells
    }
    support_access_grants {
        uuid id PK "DMP-07"
        uuid organization_id FK
        text scope "read_only, full"
        text reason
        uuid granted_by FK
        timestamptz expires_at
        timestamptz revoked_at
    }
    support_sessions {
        uuid id PK "DMP-07"
        uuid grant_id FK
        uuid platform_user_id
        timestamptz started_at
        timestamptz ended_at
    }
    fiscal_devices {
        uuid id PK "DMP-08"
        uuid organization_id FK
        uuid cash_register_id FK
        text provider
        text registration_number "РНМ"
        text factory_number "ЗНМ"
        uuid integration_connection_id FK
        text status
        text shift_state
    }
    payment_intents {
        uuid id PK "DMP-09"
        uuid organization_id FK
        uuid payment_id FK
        text provider
        numeric amount
        text status "created, awaiting, paid, expired, cancelled, failed"
        text provider_ref
        text qr_payload
        timestamptz expires_at
    }
    organization_data_keys {
        uuid organization_id PK "DMP-10"
        int key_version PK
        bytea wrapped_dek
        text kms_key_id
        timestamptz created_at
    }
    push_subscriptions {
        uuid id PK "DMP-11"
        uuid organization_id FK
        uuid membership_id FK
        text endpoint
        jsonb keys
    }
    device_agents {
        uuid id PK "DMP-15"
        uuid organization_id FK
        uuid branch_id FK
        text name
        text token_hash
        timestamptz last_seen_at
        text status
    }
    usage_counters {
        uuid organization_id PK "DMP-16"
        text metric PK "storage_bytes, messages_sent, active_doctors, api_calls"
        text period PK
        bigint value
    }
    accounting_exports {
        uuid id PK "DMP-17"
        uuid organization_id FK
        uuid branch_id FK
        date period_start
        date period_end
        text format
        text status
        uuid file_id FK
    }
    external_resource_mappings {
        uuid id PK "DMP-18"
        uuid organization_id FK
        uuid integration_connection_id FK
        text entity_type
        uuid entity_id
        text external_id
    }
    ai_analyses {
        uuid id PK "DMP-19"
        uuid organization_id FK
        uuid file_id FK
        text provider
        text status
        text external_study_id
        jsonb result
        uuid report_file_id FK
    }
    platform_tenant_deletions {
        uuid organization_id PK "DMP-20, без ПДн"
        text cell_code
        timestamptz deleted_at
        jsonb summary
    }
    messenger_bindings {
        uuid id PK "DMP-28"
        uuid organization_id FK
        uuid channel_id FK
        uuid patient_id FK
        text external_user_id
        text chat_id
        timestamptz linked_at
        timestamptz unlinked_at
    }
    outbox_events {
        uuid id PK "→ D17"
    }
    integration_connections {
        uuid id PK "→ D17"
    }
    branches {
        uuid id PK "→ D2"
    }
    employees {
        uuid id PK "→ D2"
    }
    memberships {
        uuid id PK "→ D1"
    }
    patients {
        uuid id PK "→ D4"
    }
    leads {
        uuid id PK "→ D13"
    }
    cash_registers {
        uuid id PK "→ D11"
    }
    payments {
        uuid id PK "→ D10"
    }
    files {
        uuid id PK "→ D15"
    }
    message_channels {
        uuid id PK "→ D14"
    }
```

Предложения, которые меняют существующие таблицы и поэтому на D19 не нарисованы:

| ID | Таблица | Изменение |
|---|---|---|
| DMP-02 | `outbox_events` | + `branch_id`, `request_id`, `trace_context`, `available_at`, `last_error`; месячные партиции; частичный индекс по неопубликованным |
| DMP-12 | `medical_record_versions` | + `client_draft_id`, `base_version` (офлайн-автосохранение) |
| DMP-13 | `appointments` | + `doctor_overlap_allowed bool NOT NULL DEFAULT false` — явно в таблице полей |
| DMP-14 | `performed_procedures`, `treatment_plan_items`, `dental_chart_events` | `needs_doctor_confirmation`, `confirmed_by`, `confirmed_at`; для формулы — `event_type='confirmation'` |
| DMP-15 | `files` | + `source`, `device_agent_id`, `scan_result` |
| DMP-21 | `patients`, `appointments`, `services`, `price_list_items`, `patient_ledger_entries` | + `import_id uuid NULL` |
| DMP-22 | `message_channels`, `integration_connections` | + `branch_id` (integration_connections), `external_account_id`, `webhook_secret_encrypted` |
| DMP-23 | `organizations` | + `cell_code`, `data_residency_country` |
| DMP-24 | `audit.audit_logs` | + значение `actor_type='platform_admin'`, `support_grant_id` |
| DMP-25 | `organizations` | + `limits jsonb` / `rate_limit_overrides` |

---

## 20. Чек-лист покрытия

Все объекты database-design.md (146: 142 таблицы и проекции, 2 агрегата и 2 VIEW схемы `reporting`).

| § database-design | Таблица | Диаграмма |
|---|---|---|
| 2.1 | `organizations` | D2 (заглушки — D1, D16, D17) |
| 2.2 | `platform.plans` | D16 |
| 2.2 | `platform.plan_prices` | D16 |
| 2.2 | `platform.features` | D16 |
| 2.2 | `platform.plan_features` | D16 |
| 2.3 | `subscriptions` | D16 |
| 2.4 | `subscription_invoices` | D16 |
| 2.4 | `subscription_payments` | D16 |
| 2.5 | `number_sequences` | D2 |
| 3.1 | `users` | D1 |
| 3.2 | `memberships` | D1 |
| 3.3 | `membership_branches` | D1 |
| 3.4 | `roles` | D1 |
| 3.4 | `role_permissions` | D1 |
| 3.4 | `membership_roles` | D1 |
| 3.4 | `platform.permissions` | D1 |
| 3.5 | `auth_sessions` | D1 |
| 3.5 | `refresh_tokens` | D1 |
| 3.5 | `mfa_factors` | D1 |
| 3.5 | `mfa_recovery_codes` | D1 |
| 3.5 | `email_tokens` | D1 |
| 3.5 | `invitations` | D1 |
| 3.5 | `auth_events` | D1 |
| 4.1 | `branches` | D2 |
| 4.2 | `rooms` | D2 |
| 4.2 | `chairs` | D2 |
| 4.3 | `branch_closures` | D2 |
| 5.1 | `employees` | D2 |
| 5.2 | `specializations` | D2 |
| 5.2 | `employee_specializations` | D2 |
| 5.2 | `employee_branches` | D2 |
| 5.3 | `work_schedules` | D2 |
| 5.3 | `work_shifts` | D2 |
| 5.3 | `employee_absences` | D2 |
| 5.3 | `schedule_breaks` | D2 |
| 5.4 | `payroll_schemes` | D3 |
| 5.4 | `payroll_scheme_rules` | D3 |
| 5.4 | `employee_payroll_assignments` | D3 |
| 5.4 | `payroll_periods` | D3 |
| 5.4 | `payroll_accruals` | D3 |
| 5.4 | `payroll_payouts` | D3 |
| 6.1 | `patients` | D4 |
| 6.2 | `patient_contacts` | D4 |
| 6.2 | `patient_relations` | D4 |
| 6.2 | `patient_alerts` | D4 |
| 6.2 | `patient_anamnesis` | D4 |
| 6.2 | `anamnesis_templates` | D4 |
| 6.2 | `patient_communication_consents` | D4 |
| 6.2 | `patient_tags` | D4 |
| 6.2 | `patient_tag_links` | D4 |
| 6.2 | `acquisition_sources` | D4 |
| 6.2 | `patient_merges` | D4 |
| 7 | `service_categories` | D5 |
| 7 | `services` | D5 |
| 7 | `price_lists` | D5 |
| 7 | `price_list_items` | D5 |
| 7 | `service_material_norms` | D5 |
| 7 | `platform.diagnosis_codes` | D7 |
| 7 | `custom_diagnoses` | D7 |
| 7 | `platform.tooth_conditions` | D7 |
| 8.1 | `appointments` | D6 |
| 8.2 | `appointment_services` | D6 |
| 8.3 | `appointment_status_history` | D6 |
| 8.4 | `waitlist_entries` | D6 |
| 8.5 | `online_booking_settings` | D6 |
| 8.5 | `booking_requests` | D6 |
| 9.1 | `dental_chart_events` | D7 |
| 9.2 | `tooth_states` | D7 |
| 9.3 | `periodontal_charts` | D7 |
| 10.1 | `medical_records` | D8 |
| 10.2 | `medical_record_versions` | D8 |
| 10.3 | `medical_record_diagnoses` | D8 |
| 10.4 | `performed_procedures` | D8 |
| 10.5 | `medical_record_templates` | D8 |
| 10.5 | `phrase_snippets` | D8 |
| 10.5 | `signatures` | D8 |
| 11 | `treatment_plans` | D9 |
| 11 | `treatment_plan_stages` | D9 |
| 11 | `treatment_plan_items` | D9 |
| 11 | `treatment_plan_revisions` | D9 |
| 12.1 | `cash_registers` | D11 |
| 12.1 | `payment_methods` | D10 |
| 12.1 | `discount_programs` | D10 |
| 12.1 | `expense_categories` | D11 |
| 12.2 | `invoices` | D10 |
| 12.3 | `invoice_items` | D10 |
| 12.4 | `payments` | D10 |
| 12.5 | `payment_allocations` | D10 |
| 12.6 | `refunds` | D10 |
| 12.7 | `patient_ledger_entries` | D10 |
| 12.7 | `patient_balances` | D10 |
| 12.8 | `cash_shifts` | D11 |
| 12.8 | `cash_transactions` | D11 |
| 12.8 | `expenses` | D11 |
| 12.8 | `fiscal_receipts` | D11 |
| 13 | `warehouses` | D12 |
| 13 | `units` | D12 |
| 13 | `inventory_categories` | D12 |
| 13 | `inventory_items` | D12 |
| 13 | `inventory_item_warehouse_settings` | D12 |
| 13 | `suppliers` | D12 |
| 13 | `purchase_orders` | D12 |
| 13 | `purchase_order_items` | D12 |
| 13 | `stock_batches` | D12 |
| 13 | `stock_movements` | D12 |
| 13 | `stock_balances` | D12 |
| 13 | `stock_transfers` | D12 |
| 13 | `stock_transfer_items` | D12 |
| 13 | `inventory_counts` | D12 |
| 13 | `inventory_count_items` | D12 |
| 14 | `pipelines` | D13 |
| 14 | `pipeline_stages` | D13 |
| 14 | `leads` | D13 |
| 14 | `lead_stage_history` | D13 |
| 14 | `lost_reasons` | D13 |
| 14 | `tasks` | D13 |
| 14 | `recalls` | D13 |
| 14 | `message_channels` | D14 |
| 14 | `message_templates` | D14 |
| 14 | `automation_rules` | D14 |
| 14 | `outbound_messages` | D14 |
| 14 | `message_delivery_events` | D14 |
| 14 | `inbound_messages` | D14 |
| 14 | `notifications` | D14 |
| 14 | `notification_preferences` | D14 |
| 15 | `files` | D15 |
| 15 | `attachments` | D15 |
| 15 | `document_templates` | D15 |
| 15 | `documents` | D15 |
| 15 | `document_signatures` | D15 |
| 16 | `labs` | D15 |
| 16 | `lab_orders` | D15 |
| 16 | `lab_order_events` | D15 |
| 17.1 | `audit.audit_logs` | D17 |
| 17.2 | `outbox_events` | D17 |
| 17.2 | `idempotency_keys` | D17 |
| 17.2 | `webhook_endpoints` | D17 |
| 17.2 | `webhook_deliveries` | D17 |
| 17.2 | `api_keys` | D17 |
| 17.2 | `integration_connections` | D17 |
| 17.2 | `data_exports` | D17 |
| 17.2 | `data_imports` | D17 |
| 18 | `reporting.daily_branch_metrics` | D18 |
| 18 | `reporting.daily_doctor_metrics` | D18 |
| 18 | `reporting.receivables_aging` (VIEW) | D18 |
| 18 | `reporting.treatment_plan_funnel` (VIEW) | D18 |

---

## 21. Открытые вопросы

1. **`patient_balances.organization_id`.** В database-design.md §12.7 у проекции перечислены только `patient_id, balance, debt, deposit, updated_at`. Для RLS и составных FK нужно поле `organization_id`. На D10 оно показано с пометкой. Нужно явно добавить его в database-design.md (то же для `tooth_states`: там поле есть, а у `stock_balances` упомянуто только неявно).
2. **Таблицы-связки без `organization_id`.** `employee_specializations`, `employee_branches`, `patient_tag_links`, `inventory_item_warehouse_settings`, `notification_preferences`, `document_signatures` описаны без `organization_id`, а `membership_branches` и `membership_roles` — с ним. Чтобы применить единый RLS-шаблон и составные FK, предлагаем добавить `organization_id` во все связки. Решение — архитектор БД.
3. **Неполные описания полей:** `patient_tags`, `custom_diagnoses`, `stock_transfer_items`, `inventory_count_items` (имена FK `transfer_id`/`count_id` на диаграмме взяты по конвенции), колонки VIEW `reporting.*`. Нужно детализировать в database-design.md.
4. **`invitations.invited_by`, `patient_alerts.confirmed_by`, `cash_shifts.opened_by`, `refunds.approved_by`** — ссылки на `users` или на `memberships`? На диаграммах приняты `users` по аналогии с `created_by`. Для аудита в контексте организации удобнее `memberships`. Нужно решение.
5. **`subscription_invoices` без `subscription_id`.** Нужна ли прямая ссылка на подписку, или достаточно снимка `lines`?
6. **`units`** — глобальные строки с `organization_id IS NULL` требуют особой RLS-политики (см. D12) и не позволяют составной FK на глобальную единицу. Альтернатива — копировать глобальные единицы в организацию при создании, как системные роли.
7. **`audit.audit_logs`** — подтвердить, что FK на `organizations`/`users` сознательно не объявляются (партиционирование, анонимизация, хранение журнала после удаления организации).

## 22. Предложения к модели данных

Новых предложений сверх каталога DMP нет. На D19 визуализированы DMP-01, 03, 04, 05, 06, 07, 08, 09, 10, 11, 15, 16, 17, 18, 19, 20, 28. Изменения существующих таблиц (DMP-02, 12, 13, 14, 15, 21, 22, 23, 24, 25) перечислены в таблице под D19. Полный текст — [backend-architecture.md](backend-architecture.md), раздел «Предложения к модели данных». Пункты 1, 2 и 6 «Открытых вопросов» стоит оформить как новые DMP.
