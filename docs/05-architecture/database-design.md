# Database Design — PostgreSQL 18

> Статус: v1.0 (2026-12-06). Канонический источник имён таблиц, полей и статусов. PRD (03-product/prd.md) и API (api-specification.md) обязаны использовать эти имена.
> Связанные документы: [er-diagram.md](er-diagram.md), [multi-tenancy.md](multi-tenancy.md), [../decision-log.md](../decision-log.md).

## 1. Общие соглашения

### 1.1. Схемы PostgreSQL

| Схема | Назначение |
|---|---|
| `platform` | Глобальные данные ячейки: тарифы, флаги функций, суперадмины платформы. Без ПДн пациентов |
| `public` | Все арендные таблицы (имеют `organization_id`, защищены RLS) и глобальные `users` |
| `audit` | `audit_logs` (партиционирована), отдельная роль на чтение |
| `reporting` | Материализованные представления и агрегаты для отчётов |

### 1.2. Стандартные поля

Каждая арендная таблица (кроме чисто журнальных append-only) содержит:

| Поле | Тип | Null | Default | Описание |
|---|---|---|---|---|
| `id` | `uuid` | NO | `uuidv7()` | PK |
| `organization_id` | `uuid` | NO | — | FK → `organizations.id` `ON DELETE RESTRICT`; ключ RLS |
| `created_at` | `timestamptz` | NO | `now()` | |
| `created_by` | `uuid` | YES | — | FK → `users.id` `ON DELETE SET NULL` (NULL = система) |
| `updated_at` | `timestamptz` | NO | `now()` | Обновляется триггером `set_updated_at()` |
| `updated_by` | `uuid` | YES | — | FK → `users.id` |
| `version` | `integer` | NO | `1` | Оптимистичная блокировка: `UPDATE … WHERE id=$1 AND version=$2`, инкремент триггером |

Мастер-данные (пациенты, услуги, сотрудники, склады…) дополнительно имеют `archived_at timestamptz NULL` и `archived_by uuid NULL` — **архивирование вместо удаления**. Журнальные таблицы (`*_history`, `*_events`, `*_entries`, `stock_movements`, `audit_logs`) имеют только `id, organization_id, created_at, created_by` и запрещены к `UPDATE/DELETE` (см. §1.6).

Ниже в таблицах стандартные поля не повторяются — указано «std» (полный набор) или «std-log» (журнальный набор) и «arch» (поля архивирования).

### 1.3. Правила внешних ключей

- Ссылки на мастер-данные — `ON DELETE RESTRICT` (мастер-данные не удаляются, а архивируются).
- Дочерние строки документа (строки счёта, строки плана) — `ON DELETE CASCADE` только пока документ в статусе `draft`; для проведённых документов удаление блокируется триггером `forbid_delete_if_posted()`.
- Каждый FK между арендными таблицами — **составной** `(organization_id, <fk>) → (organization_id, id)`. Для этого у каждой арендной таблицы есть `UNIQUE (organization_id, id)`. Так БД физически не позволяет сослаться на строку другой организации, даже при ошибке в коде.

### 1.4. Именование

- Таблицы — `snake_case`, множественное число. PK — `id`. FK — `<entity>_id`.
- Индексы: `ix_<table>__<cols>`, уникальные: `ux_<table>__<cols>`, exclusion: `ex_<table>__<rule>`, check: `ck_<table>__<rule>`.
- Статусы — `text` + `CHECK (status IN (...))`.

### 1.5. RLS (шаблон для каждой арендной таблицы)

```sql
ALTER TABLE patients ENABLE ROW LEVEL SECURITY;
ALTER TABLE patients FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON patients
  USING (organization_id = current_setting('app.organization_id', true)::uuid)
  WITH CHECK (organization_id = current_setting('app.organization_id', true)::uuid);
```

Если `app.organization_id` не установлен, `current_setting(..., true)` возвращает NULL → ни одна строка не видна и вставка невозможна (fail-closed). Подробно — [multi-tenancy.md](multi-tenancy.md).

### 1.6. Защита журналов

```sql
CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME USING ERRCODE = 'P0001'; END $$;
-- для каждой журнальной таблицы:
CREATE TRIGGER trg_<table>_append_only BEFORE UPDATE OR DELETE ON <table>
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
REVOKE UPDATE, DELETE, TRUNCATE ON <table> FROM tisi_app;
```

### 1.7. Роли БД

| Роль | Права |
|---|---|
| `tisi_owner` | Владелец схем, выполняет миграции. Не используется приложением |
| `tisi_app` | DML на арендные таблицы, подчиняется RLS (`NOBYPASSRLS`) |
| `tisi_worker` | Как `tisi_app`; фоновые задачи тоже устанавливают `app.organization_id` на каждую задачу |
| `tisi_platform` | Доступ к схеме `platform` и к `organizations`/`subscriptions` для биллинга; к медицинским таблицам доступа нет |
| `tisi_readonly_reporting` | SELECT на схему `reporting` (для BI, этап C) |
| `tisi_audit_reader` | SELECT на `audit.audit_logs` |

## 2. Платформа и арендаторы (TEN, SUB)

### 2.1. `organizations` — арендатор (без `organization_id`, сам является корнем)

| Поле | Тип | Null | Описание |
|---|---|---|---|
| `id` | uuid | NO | PK, `uuidv7()` |
| `slug` | citext | NO | `UNIQUE`; используется в URL онлайн-записи `book.tisi.kz/<slug>`; `^[a-z0-9-]{3,40}$` |
| `name` | text | NO | Отображаемое название (1–200) |
| `legal_name` | text | YES | Юр. наименование для документов |
| `bin_iin` | varchar(12) | YES | БИН/ИИН (РК), `CHECK (bin_iin ~ '^\d{12}$')` |
| `country_code` | char(2) | NO | `KZ` по умолчанию |
| `currency` | char(3) | NO | `KZT` |
| `default_locale` | varchar(5) | NO | `ru` / `kk` / `en` |
| `default_timezone` | text | NO | IANA, `Asia/Almaty` |
| `status` | text | NO | `trial`, `active`, `past_due`, `suspended`, `cancelled`, `deleted` |
| `trial_ends_at` | timestamptz | YES | |
| `onboarding_state` | jsonb | NO | `{}`: шаги мастера настройки |
| `settings` | jsonb | NO | Валидируется Zod-схемой `OrganizationSettings` (формат номера карты, обязательные поля пациента, политика подписи записей и т.п.) |
| `logo_file_id` | uuid | YES | FK → `files.id` |
| `support_access_until` | timestamptz | YES | Доступ поддержки открыт владельцем до момента (см. AUD) |
| `created_at`, `updated_at`, `version` | | | |
| `deleted_at` | timestamptz | YES | Запрошено удаление; физическое удаление по процедуре через 30 дней |

Индексы: `ux_organizations__slug`, `ix_organizations__status`.

### 2.2. `platform.plans`, `platform.plan_prices`, `platform.features`, `platform.plan_features`

| Таблица | Ключевые поля |
|---|---|
| `platform.plans` | `id`, `code` (`start`,`standard`,`professional`,`enterprise`) UNIQUE, `name` jsonb (i18n), `included_doctors int`, `max_doctors int NULL`, `storage_gb int`, `is_public bool`, `sort int` |
| `platform.plan_prices` | `id`, `plan_id`, `country_code`, `currency`, `billing_period` (`month`,`year`), `price_per_branch numeric(14,2)`, `price_extra_doctor numeric(14,2)`, `valid_from date`, `valid_to date NULL`; `UNIQUE(plan_id,country_code,billing_period,valid_from)` |
| `platform.features` | `code` PK (`crm`, `inventory`, `payroll`, `online_booking`, `custom_roles`, `api_access`, `multi_branch_analytics`, `labs`, `telephony`, `audit_export`…), `name` jsonb, `type` (`boolean`,`limit`) |
| `platform.plan_features` | `plan_id`, `feature_code`, `enabled bool`, `limit_value int NULL`; PK `(plan_id, feature_code)` |

### 2.3. `subscriptions`

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std | | | |
| `plan_id` | uuid | NO | FK → `platform.plans` |
| `status` | text | NO | `trialing`, `active`, `past_due`, `cancelled`, `expired` |
| `billing_period` | text | NO | `month` / `year` |
| `branches_count` | int | NO | Оплачиваемые филиалы |
| `extra_doctors` | int | NO | Оплачиваемые врачи сверх включённых |
| `addons` | jsonb | NO | `[{"feature":"crm","qty":1}]` |
| `current_period_start` / `current_period_end` | timestamptz | NO | |
| `cancel_at_period_end` | bool | NO | |
| `payment_provider` | text | YES | `kaspi_business`, `card_acquiring`, `invoice` (безнал по счёту) |
| `provider_subscription_ref` | text | YES | |

Ограничение: `UNIQUE (organization_id) WHERE status IN ('trialing','active','past_due')` — одна живая подписка.

### 2.4. `subscription_invoices`, `subscription_payments`

Счета платформы клинике (не путать со счетами пациентам). Поля: `number`, `period_start`, `period_end`, `amount`, `currency`, `status` (`open`,`paid`,`void`,`uncollectible`), `due_at`, `paid_at`, `pdf_file_id`, `lines jsonb` (снимок расчёта). Платежи: `invoice_id`, `amount`, `provider`, `provider_payment_ref` UNIQUE, `status`, `raw_payload jsonb`.

### 2.5. `number_sequences`

| Поле | Тип | Описание |
|---|---|---|
| `organization_id` | uuid | PK часть |
| `sequence_key` | text | PK часть: `patient_card`, `invoice`, `payment`, `refund`, `act`, `purchase_order`, `treatment_plan`, `lead` |
| `branch_id` | uuid NULL | если нумерация по филиалам (настройка) |
| `prefix` | text | `""`, `"А-"`… |
| `next_value` | bigint | |

Выдача номера: `UPDATE number_sequences SET next_value = next_value + 1 WHERE … RETURNING next_value - 1` в той же транзакции, что и документ (гарантирует отсутствие дублей, допускает пропуски только при откате).

## 3. Идентификация и доступ (AUTH, RBAC)

### 3.1. `users` — глобальная учётная запись (без `organization_id`, без RLS по организации; доступ только через сервис Auth)

| Поле | Тип | Null | Описание |
|---|---|---|---|
| `id` | uuid | NO | PK |
| `email` | citext | NO | `UNIQUE` |
| `email_verified_at` | timestamptz | YES | |
| `phone` | varchar(16) | YES | E.164 |
| `password_hash` | text | YES | argon2id (`m=19456,t=2,p=1` минимум); NULL — если вход только по приглашению/SSO |
| `first_name`, `last_name`, `middle_name` | text | | |
| `locale` | varchar(5) | NO | `ru` |
| `avatar_file_id` | uuid | YES | |
| `mfa_enabled` | bool | NO | `false` |
| `status` | text | NO | `active`, `locked`, `disabled` |
| `locked_until` | timestamptz | YES | Временная блокировка после перебора |
| `failed_login_count` | int | NO | Сбрасывается после успешного входа |
| `last_login_at` | timestamptz | YES | |
| `password_changed_at` | timestamptz | YES | Все refresh-токены, выданные раньше, недействительны |
| `is_platform_admin` | bool | NO | Только для сотрудников платформы; вход в арендатора — только при `support_access_until > now()` |
| `created_at`, `updated_at` | | | |

### 3.2. `memberships` — членство пользователя в организации (арендная)

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std | | | |
| `user_id` | uuid | NO | FK → `users` |
| `status` | text | NO | `invited`, `active`, `suspended`, `left` |
| `employee_id` | uuid | YES | FK → `employees` (связь с карточкой сотрудника) |
| `branch_scope` | text | NO | `all` / `selected` |
| `last_branch_id` | uuid | YES | Последний выбранный филиал |
| `joined_at` | timestamptz | YES | |

`UNIQUE (organization_id, user_id)`.

### 3.3. `membership_branches`

`membership_id`, `branch_id`, `organization_id`; PK `(membership_id, branch_id)`. Используется при `branch_scope='selected'`.

### 3.4. `roles`, `role_permissions`, `membership_roles`

| Таблица | Поля |
|---|---|
| `roles` | std; `code` text (`owner`,`manager`,`admin`,`doctor`,`assistant`,`accountant`,`storekeeper` или `custom_<slug>`), `name` text, `description`, `is_system bool` (системную роль `owner` нельзя удалить или лишить прав `org.*`), arch. `UNIQUE(organization_id, code)` |
| `role_permissions` | `organization_id`, `role_id`, `permission_code` text (FK → `platform.permissions.code`), `scope` text (`own`,`branch`,`org`); PK `(role_id, permission_code)` |
| `membership_roles` | `organization_id`, `membership_id`, `role_id`; PK `(membership_id, role_id)` |
| `platform.permissions` | `code` PK, `module`, `description` jsonb, `allowed_scopes text[]`, `is_sensitive bool` (медданные/финансы — для аудита чтения) |

Эффективные права = объединение прав всех ролей членства; при конфликте scope берётся максимальный (`org > branch > own`). Кэш эффективных прав — в Redis `perm:{membership_id}` (TTL 10 мин, инвалидация событием `rbac.changed`).

### 3.5. Сессии и токены

| Таблица | Поля |
|---|---|
| `auth_sessions` | `id`, `user_id`, `created_at`, `last_seen_at`, `ip inet`, `user_agent text`, `device_label text`, `revoked_at`, `revoke_reason` (`logout`,`logout_all`,`password_change`,`reuse_detected`,`admin`), `mfa_verified_at` |
| `refresh_tokens` | `id`, `session_id` FK, `family_id uuid` (= session), `token_hash bytea` (SHA-256, UNIQUE), `issued_at`, `expires_at`, `used_at`, `replaced_by uuid`; повторное использование `used_at IS NOT NULL` → отзыв всей сессии |
| `mfa_factors` | `id`, `user_id`, `type` (`totp`), `secret_encrypted bytea` (AES-256-GCM, ключ из KMS/ENV), `confirmed_at`, `last_used_step bigint` (защита от повтора кода) |
| `mfa_recovery_codes` | `id`, `user_id`, `code_hash`, `used_at` |
| `email_tokens` | `id`, `user_id`, `purpose` (`verify_email`,`reset_password`,`change_email`), `token_hash` UNIQUE, `expires_at`, `used_at`, `requested_ip` |
| `invitations` | std; `email citext`, `role_ids uuid[]`, `branch_ids uuid[]`, `token_hash` UNIQUE, `expires_at` (7 дней), `status` (`pending`,`accepted`,`revoked`,`expired`), `invited_by`, `accepted_user_id`; `UNIQUE(organization_id,email) WHERE status='pending'` |
| `auth_events` | std-log без organization_id-RLS: `user_id NULL`, `email_attempted`, `event` (`login_success`,`login_failed`,`mfa_failed`,`locked`,`password_reset_requested`,`password_changed`,`session_revoked`,`token_reuse_detected`), `ip`, `user_agent`, `meta jsonb`. Партиции по месяцам |

## 4. Структура клиники (BR)

### 4.1. `branches`

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std, arch | | | |
| `name` | text | NO | `UNIQUE(organization_id, name) WHERE archived_at IS NULL` |
| `code` | varchar(10) | YES | Короткий код для номеров документов |
| `address` | text | YES | |
| `city` | text | YES | |
| `geo` | point | YES | Для онлайн-записи (карта) |
| `phone` | varchar(16) | YES | |
| `timezone` | text | NO | IANA |
| `locale` | varchar(5) | YES | Язык документов филиала по умолчанию |
| `working_hours` | jsonb | NO | `{"mon":[["09:00","20:00"]], ..., "sun":[]}` — часы работы филиала |
| `online_booking_enabled` | bool | NO | |
| `legal_entity` | jsonb | YES | Если у филиала своё юрлицо: `{name, bin, address, bank}` |

### 4.2. `rooms` (кабинеты) и `chairs` (кресла)

| Таблица | Поля |
|---|---|
| `rooms` | std, arch; `branch_id`, `name`, `color` |
| `chairs` | std, arch; `branch_id`, `room_id NULL`, `name`, `is_bookable bool`, `color`; `UNIQUE(branch_id, name) WHERE archived_at IS NULL` |

### 4.3. `branch_closures`

Праздники и нерабочие дни филиала: `branch_id`, `date_from date`, `date_to date`, `reason`, `CHECK(date_to >= date_from)`.

## 5. Сотрудники, расписание, зарплата (EMP)

### 5.1. `employees`

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std, arch | | | |
| `first_name`, `last_name`, `middle_name` | text | | |
| `position` | text | YES | Должность как в штатном расписании |
| `is_doctor` | bool | NO | Отображается колонкой в календаре, может вести медзаписи |
| `phone`, `email` | | YES | |
| `iin` | varchar(12) | YES | Для документов/зарплаты; шифруется на уровне приложения (см. §15) |
| `color` | varchar(7) | YES | Цвет в календаре |
| `default_chair_id` | uuid | YES | |
| `default_appointment_minutes` | int | NO | 30 |
| `hired_at`, `fired_at` | date | YES | |
| `online_booking_visible` | bool | NO | |
| `bio` | jsonb | YES | i18n-описание для онлайн-записи |
| `photo_file_id` | uuid | YES | |
| `license_info` | jsonb | YES | Сертификат специалиста: номер, срок действия |

### 5.2. `specializations`, `employee_specializations`, `employee_branches`

- `specializations`: std, arch; `name jsonb` (i18n), `code` (`therapist`,`surgeon`,`orthopedist`,`orthodontist`,`periodontist`,`pediatric`,`hygienist`,`implantologist`), предзаполняются.
- `employee_specializations`: `employee_id`, `specialization_id`, PK пара.
- `employee_branches`: `employee_id`, `branch_id`, PK пара — где работает сотрудник.

### 5.3. `work_schedules` (шаблоны графика) и `work_shifts` (фактические смены)

| Таблица | Поля |
|---|---|
| `work_schedules` | std; `employee_id`, `branch_id`, `pattern_type` (`weekly`,`cycle` — например 2/2), `pattern jsonb` (`{"weekly":{"mon":[{"from":"09:00","to":"14:00","chair_id":"…"}]}}` или `{"cycle":{"days_on":2,"days_off":2,"from":"09:00","to":"21:00","anchor":"2027-01-01"}}`), `valid_from date`, `valid_to date NULL` |
| `work_shifts` | std; `employee_id`, `branch_id`, `chair_id NULL`, `period tstzrange NOT NULL`, `source` (`generated`,`manual`), `schedule_id NULL`. Генерируются из шаблона на 90 дней вперёд воркером; ручные правки имеют `source='manual'` и не перезаписываются генерацией. `EXCLUDE USING gist (organization_id WITH =, employee_id WITH =, period WITH &&)` |
| `employee_absences` | std; `employee_id`, `type` (`vacation`,`sick_leave`,`day_off`,`training`,`other`), `period tstzrange`, `comment`, `status` (`planned`,`approved`,`cancelled`); при наличии записей на этот период система требует решения (перенос/отмена) — см. PRD EMP |
| `schedule_breaks` | std; `employee_id`, `period tstzrange`, `reason` (обед, перерыв) |

### 5.4. Зарплата (этап B)

| Таблица | Поля |
|---|---|
| `payroll_schemes` | std, arch; `name`, `type` (`fixed`,`percent_of_revenue`,`percent_of_paid`,`mixed`,`hourly`), `params jsonb` (оклад, процент по умолчанию, учёт себестоимости материалов `deduct_materials bool`, учёт скидок), `valid_from`, `valid_to` |
| `payroll_scheme_rules` | std; `scheme_id`, `service_category_id NULL`, `service_id NULL`, `percent numeric(5,2) NULL`, `fixed_amount numeric(14,2) NULL` — ставки по категориям/услугам |
| `employee_payroll_assignments` | std; `employee_id`, `scheme_id`, `valid_from`, `valid_to` |
| `payroll_periods` | std; `branch_id NULL`, `period_start date`, `period_end date`, `status` (`open`,`calculated`,`approved`,`paid`) |
| `payroll_accruals` | std-log; `period_id`, `employee_id`, `source_type` (`invoice_item`,`payment_allocation`,`shift`,`bonus`,`penalty`,`manual`), `source_id`, `base_amount`, `rate`, `amount`, `reverses_accrual_id NULL`, `comment` |
| `payroll_payouts` | std; `period_id`, `employee_id`, `amount`, `paid_at`, `cash_transaction_id NULL` |

## 6. Пациенты (PAT)

### 6.1. `patients`

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std, arch | | | |
| `card_number` | text | NO | Номер карты из `number_sequences('patient_card')`; `UNIQUE(organization_id, card_number)` |
| `last_name` | text | NO | 1–100 |
| `first_name` | text | NO | 1–100 |
| `middle_name` | text | YES | |
| `birth_date` | date | YES | `CHECK (birth_date <= current_date AND birth_date > '1900-01-01')` |
| `sex` | text | YES | `male`, `female` |
| `iin` | varchar(12) | YES | ИИН (РК): шифруется (§15), поиск по `iin_hash` |
| `iin_hash` | bytea | YES | HMAC-SHA256(iin, tenant pepper) — `UNIQUE(organization_id, iin_hash) WHERE iin_hash IS NOT NULL AND archived_at IS NULL` |
| `phone_primary` | varchar(16) | YES | E.164, денормализовано для поиска; источник — `patient_contacts` |
| `email` | citext | YES | |
| `address` | text | YES | |
| `preferred_locale` | varchar(5) | YES | Язык сообщений и документов |
| `preferred_channel` | text | YES | `whatsapp`, `sms`, `telegram`, `email`, `none` |
| `source_id` | uuid | YES | FK → `acquisition_sources` |
| `referred_by_patient_id` | uuid | YES | Кто порекомендовал (реферальная программа) |
| `primary_doctor_id` | uuid | YES | FK → `employees` |
| `home_branch_id` | uuid | YES | Основной филиал |
| `photo_file_id` | uuid | YES | |
| `has_medical_alerts` | bool | NO | Денормализовано из `patient_alerts`, для бейджа в календаре |
| `notes` | text | YES | Немедицинские заметки администратора |
| `merged_into_patient_id` | uuid | YES | Если карточка поглощена при объединении — ссылка на основную; такая карточка read-only и скрыта из поиска |
| `search_vector` | tsvector | — | `GENERATED ALWAYS AS (to_tsvector('simple', unaccent(coalesce(last_name,'')||' '||coalesce(first_name,'')||' '||coalesce(middle_name,'')))) STORED` |

Индексы: `ix_patients__org_name_trgm` GIN `(organization_id, (last_name||' '||first_name) gin_trgm_ops)` (через `btree_gin`), `ix_patients__org_phone (organization_id, phone_primary)`, `ix_patients__org_birth (organization_id, birth_date)`, `ix_patients__search GIN(search_vector)`.

### 6.2. Связанные таблицы пациента

| Таблица | Поля и правила |
|---|---|
| `patient_contacts` | std; `patient_id`, `type` (`phone`,`email`,`telegram`,`whatsapp`), `value`, `value_normalized`, `label` (мобильный, рабочий), `is_primary bool`, `verified_at`; `UNIQUE(patient_id, type, value_normalized)`; `ix (organization_id, value_normalized)` для поиска дублей |
| `patient_relations` | std; `patient_id`, `related_patient_id NULL` (если родственник тоже пациент), `full_name`, `phone`, `relation` (`parent`,`guardian`,`spouse`,`child`,`other`), `is_legal_representative bool` (для детей — подписывает согласия), `is_payer bool` |
| `patient_alerts` | std, arch; `patient_id`, `type` (`allergy`,`condition`,`medication`,`warning`), `code NULL` (справочник аллергенов/МКБ-10), `title`, `severity` (`low`,`medium`,`high`,`critical`), `note`, `confirmed_by`, `confirmed_at`. Показываются баннером везде (календарь, карточка, медзапись, план) |
| `patient_anamnesis` | **версионируемая** анкета: std-log; `patient_id`, `version int`, `answers jsonb` (по схеме `anamnesis_templates`), `filled_by_patient bool`, `signed_document_id NULL`; текущая = max(version). `UNIQUE(patient_id, version)` |
| `anamnesis_templates` | std, arch; `name`, `locale`, `schema jsonb` (вопросы: хронические заболевания, беременность, препараты, аллергии, инфекции…), `is_default` |
| `patient_communication_consents` | std-log; `patient_id`, `channel` (`sms`,`whatsapp`,`telegram`,`email`,`call`), `purpose` (`service` — напоминания о визитах, `marketing` — акции), `granted bool`, `source` (`form`,`online_booking`,`verbal_admin`,`signed_document`,`stop_reply`), `document_id NULL`, `recorded_by`. Текущее согласие = последняя запись по `(patient_id, channel, purpose)` |
| `patient_tags`, `patient_tag_links` | Теги для сегментации (VIP, ортодонтия, должник). `patient_tag_links (patient_id, tag_id)` |
| `acquisition_sources` | std, arch; `name` (Instagram, 2GIS, Рекомендация, Сайт, Вывеска, Kaspi, Другое), `channel_type`, `is_system` |
| `patient_merges` | std-log; `survivor_patient_id`, `merged_patient_id`, `field_resolution jsonb` (какое значение какого поля выбрано), `moved_counts jsonb` (сколько записей перенесено по таблицам), `reason`. Операция необратима для связей, но исходная карточка сохраняется с `merged_into_patient_id` |

## 7. Прайс-лист и справочники (SVC)

| Таблица | Поля и правила |
|---|---|
| `service_categories` | std, arch; `parent_id NULL` (дерево до 3 уровней), `name`, `sort`, `color` |
| `services` | std, arch; `category_id`, `code` (внутренний артикул, `UNIQUE(organization_id, code) WHERE code IS NOT NULL`), `name` jsonb (i18n: `{"ru":"…","kk":"…"}`), `default_duration_min int`, `tooth_binding` (`none`,`tooth`,`surface`,`jaw`,`quadrant`,`mouth`), `chart_effect jsonb NULL` (какое состояние ставит на зуб при выполнении, напр. `{"condition":"filling","surfaces":true}`), `is_online_bookable bool`, `requires_specialization_id NULL`, `vat_rate numeric(5,2) NULL`, `sort` |
| `price_lists` | std, arch; `name` (Основной, Для детей, ДМС-страховая X), `branch_id NULL` (NULL — для всех филиалов), `currency`, `is_default bool`, `valid_from date`, `valid_to date NULL` |
| `price_list_items` | std; `price_list_id`, `service_id`, `price numeric(14,2) CHECK (price >= 0)`, `price_max numeric(14,2) NULL` (для «от … до …»), `valid_from date`; `UNIQUE(price_list_id, service_id, valid_from)`. **Цена не перезаписывается** — новая цена = новая строка с новой `valid_from`, чтобы исторические планы и счета были объяснимы |
| `service_material_norms` | std; `service_id`, `inventory_item_id`, `quantity numeric(12,3)`, `unit_id` — нормы списания материалов (этап B) |
| `diagnosis_codes` | глобальный справочник (`platform`): `code` (МКБ-10 K00–K14, S02.5 и др.), `title jsonb`, `is_dental bool`; + арендная таблица `custom_diagnoses` для собственных формулировок клиники |
| `tooth_conditions` | глобальный справочник состояний (`platform.tooth_conditions`): `code` PK, `title jsonb`, `category` (`pathology`,`restoration`,`prosthetic`,`endo`,`surgical`,`missing`,`other`), `applies_to` (`tooth`,`surface`,`root`), `color_token`, `pattern` (`solid`,`hatched`,`outline`,`cross`), `sort` |

Каталог `tooth_conditions` (стартовый, расширяемый):

| code | Название (ru) | applies_to | Категория |
|---|---|---|---|
| `healthy` | Интактный | tooth | other |
| `caries` | Кариес | surface | pathology |
| `caries_secondary` | Вторичный кариес | surface | pathology |
| `pulpitis` | Пульпит | tooth | pathology |
| `periodontitis_apical` | Периодонтит | root | pathology |
| `fracture` | Скол/перелом | tooth | pathology |
| `wedge_defect` | Клиновидный дефект | surface | pathology |
| `filling` | Пломба | surface | restoration |
| `filling_temporary` | Временная пломба | surface | restoration |
| `inlay` | Вкладка | surface | restoration |
| `veneer` | Винир | surface | restoration |
| `crown` | Коронка | tooth | prosthetic |
| `bridge_abutment` | Опора моста | tooth | prosthetic |
| `bridge_pontic` | Промежуточная часть моста | tooth | prosthetic |
| `implant` | Имплант | tooth | surgical |
| `implant_crown` | Коронка на импланте | tooth | prosthetic |
| `root_canal_filled` | Канал запломбирован | root | endo |
| `root_canal_poor` | Канал запломбирован неудовлетворительно | root | endo |
| `post` | Штифт/культевая вкладка | root | endo |
| `extracted` | Удалён | tooth | missing |
| `missing_congenital` | Отсутствует (адентия) | tooth | missing |
| `unerupted` | Непрорезавшийся/ретинированный | tooth | other |
| `root_only` | Корень | tooth | pathology |
| `mobility_1`/`_2`/`_3` | Подвижность I–III | tooth | pathology |
| `sealant` | Герметизация фиссур | surface | restoration |
| `orthodontic_bracket` | Брекет | tooth | other |
| `needs_extraction` | Показано удаление | tooth | pathology |
| `watch` | Наблюдение | tooth | other |

## 8. Запись на приём (CAL, WL, BOOK)

### 8.1. `appointments`

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std | | | |
| `branch_id` | uuid | NO | |
| `patient_id` | uuid | YES | NULL допустим только для `type='block'` (блокировка времени) |
| `doctor_id` | uuid | YES | FK → `employees` (`is_doctor=true`) |
| `assistant_id` | uuid | YES | |
| `chair_id` | uuid | YES | |
| `type` | text | NO | `visit`, `block` (технический перерыв/резерв), `online_request_hold` (временное удержание слота онлайн-записи на 10 мин) |
| `period` | tstzrange | NO | `[start, end)`, `CHECK (NOT isempty(period) AND upper(period) - lower(period) BETWEEN interval '5 min' AND interval '12 hours')` |
| `status` | text | NO | `scheduled`, `confirmed`, `arrived`, `in_progress`, `completed`, `no_show`, `cancelled`, `rescheduled` |
| `is_active` | bool | — | `GENERATED ALWAYS AS (status NOT IN ('cancelled','rescheduled','no_show')) STORED` — участвует в exclusion |
| `source` | text | NO | `admin`, `doctor`, `online_booking`, `crm_lead`, `api`, `recall`, `import` |
| `title` | text | YES | Для `block` |
| `comment` | text | YES | Комментарий администратора (не медицинский) |
| `color` | varchar(7) | YES | Ручной цвет, иначе по статусу/врачу |
| `treatment_plan_id` | uuid | YES | Запись создана по плану лечения |
| `rescheduled_from_id` | uuid | YES | Предыдущая запись при переносе через «перенос с сохранением истории» |
| `cancel_reason_code` | text | YES | `patient_request`, `patient_ill`, `doctor_unavailable`, `clinic`, `duplicate`, `other` |
| `cancel_comment` | text | YES | |
| `confirmed_at`, `confirmed_via` | timestamptz, text | YES | `call`, `whatsapp_reply`, `sms_link`, `telegram`, `online` |
| `arrived_at`, `started_at`, `completed_at` | timestamptz | YES | Для отчётов опозданий и длительности |
| `lead_id` | uuid | YES | Создана из лида CRM |
| `booking_request_id` | uuid | YES | |
| `medical_record_id` | uuid | YES | Медзапись визита (1:1 после начала приёма) |

**Защита от двойного бронирования (на уровне БД):**

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE appointments ADD CONSTRAINT ex_appointments__doctor_overlap
  EXCLUDE USING gist (organization_id WITH =, doctor_id WITH =, period WITH &&)
  WHERE (is_active AND doctor_id IS NOT NULL);
ALTER TABLE appointments ADD CONSTRAINT ex_appointments__chair_overlap
  EXCLUDE USING gist (organization_id WITH =, chair_id WITH =, period WITH &&)
  WHERE (is_active AND chair_id IS NOT NULL);
-- Пациент не может быть одновременно в двух местах:
ALTER TABLE appointments ADD CONSTRAINT ex_appointments__patient_overlap
  EXCLUDE USING gist (organization_id WITH =, patient_id WITH =, period WITH &&)
  WHERE (is_active AND patient_id IS NOT NULL AND type = 'visit');
```

Нарушение даёт SQLSTATE `23P01` → API отвечает `409 APPOINTMENT_CONFLICT` с указанием конфликтующей записи. Это работает при любом числе параллельных запросов без явных блокировок. Настройка организации `allow_double_booking_for_doctor` (для врачей, работающих на двух креслах с ассистентами) снимает только doctor-ограничение: реализуется флагом `doctor_overlap_allowed bool` в строке записи и предикатом `WHERE (is_active AND doctor_id IS NOT NULL AND NOT doctor_overlap_allowed)`.

Индексы: `ix_appointments__branch_period GIST (organization_id, branch_id, period)`, `ix_appointments__patient (organization_id, patient_id, lower(period) DESC)`, `ix_appointments__doctor_day (organization_id, doctor_id, lower(period))`, `ix_appointments__status (organization_id, status, lower(period))`.

### 8.2. `appointment_services`

Плановые услуги записи (определяют длительность и предварительную стоимость). std; `appointment_id`, `service_id`, `tooth_numbers smallint[] NULL`, `quantity int`, `planned_price numeric(14,2)`, `treatment_plan_item_id NULL`, `sort`. Факт оказанных услуг фиксируется не здесь, а в `performed_procedures` (§10.4).

### 8.3. `appointment_status_history` (журнал)

std-log; `appointment_id`, `from_status`, `to_status`, `changed_at`, `reason_code`, `comment`, `period_before tstzrange NULL`, `period_after tstzrange NULL`, `doctor_before`, `doctor_after`, `chair_before`, `chair_after`. Пишется триггером `AFTER UPDATE` при изменении `status`, `period`, `doctor_id`, `chair_id` и при создании (`from_status = NULL`).

### 8.4. `waitlist_entries`

std; `branch_id`, `patient_id`, `doctor_id NULL`, `service_id NULL`, `preferred_dates daterange NULL`, `preferred_time_from time`, `preferred_time_to time`, `priority` (`normal`,`urgent`), `status` (`waiting`,`offered`,`booked`,`cancelled`,`expired`), `appointment_id NULL`, `comment`, `expires_at`.

### 8.5. Онлайн-запись

| Таблица | Поля |
|---|---|
| `online_booking_settings` | std; `branch_id NULL` (NULL — для всей организации), `enabled`, `min_lead_minutes` (минимум до начала, 120), `max_days_ahead` (30), `slot_step_minutes` (15), `require_sms_otp bool`, `auto_confirm bool` (иначе заявка на подтверждение админом), `services_mode` (`all_bookable`,`selected`), `welcome_text jsonb`, `theme jsonb` |
| `booking_requests` | std; `branch_id`, `doctor_id NULL`, `service_id NULL`, `requested_period tstzrange`, `patient_id NULL` (сопоставлен/создан), `full_name`, `phone`, `phone_verified_at`, `comment`, `status` (`pending`,`confirmed`,`rejected`,`expired`,`cancelled_by_patient`), `appointment_id NULL`, `utm jsonb`, `ip inet`, `user_agent`, `manage_token_hash` (ссылка отмены/переноса для пациента) |

## 9. Зубная формула (DENT)

Принцип: **журнал событий** + проекция текущего состояния.

### 9.1. `dental_chart_events` (журнал, append-only)

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std-log | | | |
| `patient_id` | uuid | NO | |
| `tooth` | smallint | NO | FDI: 11–18, 21–28, 31–38, 41–48 (постоянные), 51–55, 61–65, 71–75, 81–85 (молочные). `CHECK (tooth IN (...))` |
| `surfaces` | text[] | YES | Подмножество `{M,D,O,I,B,L,P,V,C}` (мезиальная, дистальная, окклюзионная, режущий край, вестибулярная(щёчная), язычная, нёбная, вестибулярная(губная), пришеечная). NULL — событие на весь зуб |
| `root` | text | YES | Для многокорневых: `MB`,`DB`,`P`,`M`,`D`,`L`… |
| `condition_code` | text | NO | FK → `platform.tooth_conditions.code` |
| `state` | text | NO | `existing` (выявлено/было), `planned` (запланировано), `completed` (выполнено в клинике), `resolved` (состояние устранено, напр. кариес вылечен) |
| `event_type` | text | NO | `observation` (осмотр), `diagnosis`, `procedure`, `plan`, `correction` (исправление ошибочной отметки), `import` |
| `observed_at` | timestamptz | NO | Клиническое время события (может отличаться от `created_at`) |
| `appointment_id` | uuid | YES | |
| `medical_record_id` | uuid | YES | |
| `treatment_plan_item_id` | uuid | YES | |
| `performed_procedure_id` | uuid | YES | |
| `diagnosis_code` | text | YES | МКБ-10 |
| `supersedes_event_id` | uuid | YES | Событие, которое данное заменяет (переход `planned → completed`, `existing → resolved`) |
| `voids_event_id` | uuid | YES | Для `event_type='correction'`: аннулирует ошибочное событие (оно остаётся в журнале, помечается в проекции как аннулированное) |
| `void_reason` | text | YES | Обязательна при `voids_event_id IS NOT NULL` |
| `note` | text | YES | |
| `dentition` | text | NO | `permanent`, `primary` (вычисляется из номера, хранится для фильтров) |

Индексы: `ix_dce__patient_tooth (organization_id, patient_id, tooth, observed_at)`, `ix_dce__record (medical_record_id)`.

### 9.2. `tooth_states` (проекция)

| Поле | Тип | Описание |
|---|---|---|
| `organization_id`, `patient_id`, `tooth` | | PK `(patient_id, tooth)` |
| `is_present` | bool | |
| `dentition` | text | |
| `whole_conditions` | jsonb | `[{"code":"crown","state":"existing","event_id":"…"}]` |
| `surface_conditions` | jsonb | `{"O":[{"code":"filling","state":"existing","event_id":"…"}],"M":[…]}` |
| `root_conditions` | jsonb | |
| `planned` | jsonb | Активные запланированные события |
| `last_event_id` | uuid | |
| `last_event_at` | timestamptz | |
| `rebuilt_at` | timestamptz | |

Проекция пересчитывается в той же транзакции, что и вставка события (сервис `ToothStateProjector`), и может быть полностью перестроена из журнала командой `rebuild-tooth-states --patient <id>` (проверка целостности в ночном джобе: хэш проекции = хэш пересборки). Состояние «на дату» (снимок формулы на момент визита) вычисляется из журнала: `WHERE observed_at <= :at`.

### 9.3. `periodontal_charts` (этап B)

std; `patient_id`, `medical_record_id`, `measured_at`, `data jsonb` (по 6 точек на зуб: глубина кармана, рецессия, кровоточивость, нагноение, подвижность, фуркация), `status` (`draft`,`signed`). Версионирование — как у медзаписей.

## 10. Медицинская карта (MED)

### 10.1. `medical_records`

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std | | | |
| `patient_id` | uuid | NO | |
| `branch_id` | uuid | NO | |
| `appointment_id` | uuid | YES | `UNIQUE(appointment_id) WHERE appointment_id IS NOT NULL` |
| `doctor_id` | uuid | NO | Ответственный врач (автор) |
| `record_type` | text | NO | `initial_exam`, `visit`, `consultation`, `surgery`, `hygiene`, `orthodontic`, `discharge` |
| `visit_date` | date | NO | Дата приёма (клиническая) |
| `status` | text | NO | `draft`, `signed`, `amended`, `entered_in_error` |
| `current_version` | int | NO | Номер актуальной версии в `medical_record_versions` |
| `template_id` | uuid | YES | |
| `signed_at` | timestamptz | YES | |
| `signed_by` | uuid | YES | |
| `locked` | bool | NO | `true` после подписи; триггер запрещает изменение содержательных полей при `locked` |
| `autosign_at` | timestamptz | YES | Если включено «автоподписание черновика через N часов» (настройка), иначе NULL |

### 10.2. `medical_record_versions` (append-only)

| Поле | Тип | Описание |
|---|---|---|
| std-log | | |
| `medical_record_id` | uuid | |
| `version` | int | `UNIQUE(medical_record_id, version)` |
| `kind` | text | `draft_snapshot` (автосохранение черновика — хранятся последние 20), `signed`, `amendment` |
| `content` | jsonb | Структура по шаблону: `{complaints, anamnesis_morbi, objective_status, oral_status, xray_findings, diagnoses:[...], treatment_performed, recommendations, prescriptions:[...], next_visit_note}` |
| `content_html` | text | Отрендеренная версия для печати (неизменяемая после подписи) |
| `content_hash` | bytea | SHA-256 канонического JSON |
| `previous_hash` | bytea | Хэш предыдущей подписанной версии — цепочка целостности |
| `amendment_reason` | text | Обязательна для `kind='amendment'` |
| `signature_id` | uuid | FK → `signatures` |

### 10.3. `medical_record_diagnoses`

std; `medical_record_id`, `version`, `tooth smallint NULL`, `surfaces text[] NULL`, `icd10_code`, `custom_diagnosis_id NULL`, `text`, `kind` (`preliminary`,`final`,`concomitant`), `dental_chart_event_id NULL`.

### 10.4. `performed_procedures` — фактически оказанные услуги

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std | | | |
| `patient_id` | uuid | NO | |
| `branch_id` | uuid | NO | |
| `appointment_id` | uuid | YES | |
| `medical_record_id` | uuid | YES | |
| `service_id` | uuid | NO | |
| `doctor_id` | uuid | NO | Исполнитель (для зарплаты) |
| `assistant_id` | uuid | YES | |
| `tooth` | smallint | YES | |
| `surfaces` | text[] | YES | |
| `quantity` | numeric(10,2) | NO | `CHECK (quantity > 0)` |
| `unit_price` | numeric(14,2) | NO | Цена из прайса на дату или из плана |
| `discount_amount` | numeric(14,2) | NO | 0 |
| `total` | numeric(14,2) | NO | `unit_price*quantity - discount_amount`, `CHECK(total >= 0)` |
| `treatment_plan_item_id` | uuid | YES | |
| `performed_at` | timestamptz | NO | |
| `status` | text | NO | `performed`, `voided` (аннулирование только с причиной и только если не включена в проведённый счёт; иначе — корректировка через возврат) |
| `void_reason` | text | YES | |
| `invoice_item_id` | uuid | YES | Включена в счёт |

### 10.5. Шаблоны и подписи

| Таблица | Поля |
|---|---|
| `medical_record_templates` | std, arch; `name`, `record_type`, `specialization_id NULL`, `locale`, `schema jsonb` (поля формы), `defaults jsonb` (типовые формулировки), `is_shared bool` (доступен всем врачам) |
| `phrase_snippets` | std, arch; `owner_employee_id NULL` (личные), `field_key` (`complaints`, `objective_status`…), `text`, `sort` — быстрые фразы |
| `signatures` | std-log; `signer_user_id`, `signer_employee_id`, `method` (`simple_pin` — подтверждение паролем/PIN в системе, `eds_ncalayer` — ЭЦП НУЦ РК через NCALayer, `egov_mobile` — подпись через eGov mobile QR, `patient_tablet` — рукописная подпись пациента на планшете), `signed_payload_hash bytea`, `signature_data bytea NULL` (CMS/PKCS#7 для ЭЦП, PNG для рукописной), `certificate_info jsonb NULL`, `signed_at`, `ip`, `user_agent` |

## 11. Планы лечения (TP)

| Таблица | Поля и правила |
|---|---|
| `treatment_plans` | std; `number` (из `number_sequences`), `patient_id`, `branch_id`, `doctor_id` (автор), `title`, `variant_group_id uuid` (несколько вариантов одного плана имеют один group id), `variant_label` (`A`, `B`, «Эконом», «Оптимальный»), `status` (`draft`,`presented`,`accepted`,`in_progress`,`completed`,`rejected`,`cancelled`,`superseded`), `presented_at`, `accepted_at`, `accepted_variant bool`, `rejection_reason`, `valid_until date` (цены действительны до), `price_list_id`, `total_amount`, `discount_amount`, `final_amount` (денормализованы, пересчитываются триггером из строк), `paid_amount` (по распределению оплат), `completed_amount`, `current_revision int`, `acceptance_signature_id NULL`, `acceptance_document_id NULL`. Ограничение: в группе вариантов не более одного `accepted`/`in_progress`: `UNIQUE(variant_group_id) WHERE status IN ('accepted','in_progress','completed')` |
| `treatment_plan_stages` | std; `plan_id`, `sort`, `title` («Санация», «Эндодонтия», «Протезирование»), `status` (`pending`,`in_progress`,`completed`,`skipped`), `planned_start date NULL`, `notes` |
| `treatment_plan_items` | std; `plan_id`, `stage_id`, `service_id`, `tooth smallint NULL`, `surfaces text[] NULL`, `quantity numeric(10,2)`, `unit_price numeric(14,2)` (фиксируется при создании из прайса), `discount_type` (`none`,`percent`,`amount`), `discount_value`, `total`, `doctor_id NULL` (исполнитель, если отличается), `status` (`planned`,`scheduled`,`in_progress`,`completed`,`cancelled`,`postponed`), `performed_procedure_id NULL`, `appointment_id NULL`, `dental_chart_event_id` (событие `state='planned'` на формуле), `postponed_reason`, `sort` |
| `treatment_plan_revisions` | std-log; `plan_id`, `revision int`, `snapshot jsonb` (полный снимок плана со строками и ценами), `change_summary jsonb` (diff), `reason`. Создаётся при каждом изменении плана после статуса `presented` и при каждой смене статуса |

## 12. Финансы (FIN)

Принцип: счёт (invoice) — документ к оплате; оплата (payment) — движение денег; распределение (allocation) — какая оплата закрывает какой счёт; **журнал лицевого счёта пациента** — источник истины для баланса/долга/депозита; кассовые операции — движение денег в кассе.

### 12.1. Справочники

| Таблица | Поля |
|---|---|
| `cash_registers` | std, arch; `branch_id`, `name`, `type` (`cash`,`bank`,`kaspi`,`terminal`), `currency`, `fiscal_device_id NULL` (онлайн-ККМ через ОФД), `is_default` |
| `payment_methods` | std, arch; `code` (`cash`,`card`,`kaspi_qr`,`kaspi_transfer`,`bank_transfer`,`deposit`,`insurance`,`installment`,`certificate`), `name`, `cash_register_id` (куда падают деньги), `is_fiscal bool` (требует фискального чека), `commission_percent numeric(5,2)` (для отчёта о чистой выручке) |
| `discount_programs` | std, arch; `name`, `type` (`percent`,`amount`), `value`, `applies_to` (`all`,`categories`,`services`), `target_ids uuid[]`, `requires_permission` (максимальная скидка без согласования — по роли), `valid_from`, `valid_to` |
| `expense_categories` | std, arch; `name`, `parent_id`, `kind` (`cogs` — себестоимость, `opex`, `payroll`, `tax`, `capex`) |

### 12.2. `invoices` (счета пациентам)

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std | | | |
| `number` | text | NO | `UNIQUE(organization_id, number)` |
| `branch_id` | uuid | NO | |
| `patient_id` | uuid | NO | |
| `payer_type` | text | NO | `patient`, `relative`, `insurance`, `company` |
| `payer_relation_id` | uuid | YES | |
| `appointment_id` | uuid | YES | |
| `treatment_plan_id` | uuid | YES | |
| `status` | text | NO | `draft`, `issued`, `partially_paid`, `paid`, `cancelled` |
| `issued_at` | timestamptz | YES | Момент проведения; после него строки неизменяемы |
| `due_date` | date | YES | |
| `subtotal`, `discount_total`, `total`, `paid_total`, `refunded_total` | numeric(14,2) | NO | Денормализовано, пересчитывается из строк и распределений; `CHECK(total >= 0)`, `CHECK(paid_total <= total + refunded_total)` |
| `balance_due` | numeric(14,2) | — | `GENERATED ALWAYS AS (total - paid_total + refunded_total) STORED` |
| `currency` | char(3) | NO | |
| `cancelled_reason` | text | YES | Отмена возможна только при `paid_total = 0`; иначе — возврат |
| `cancels_invoice_id` | uuid | YES | Корректировочный счёт |
| `doctor_id` | uuid | YES | Основной врач (для отчётов) |

### 12.3. `invoice_items`

std; `invoice_id`, `performed_procedure_id NULL`, `service_id NULL`, `inventory_item_id NULL` (продажа товара: щётки, пасты), `description`, `tooth smallint NULL`, `quantity numeric(10,2) CHECK(>0)`, `unit_price numeric(14,2) CHECK(>=0)`, `discount_amount numeric(14,2) DEFAULT 0`, `discount_program_id NULL`, `discount_approved_by NULL`, `total numeric(14,2)`, `doctor_id` (исполнитель — для отчётов и зарплаты), `vat_rate`, `sort`. Триггер запрещает INSERT/UPDATE/DELETE, если счёт не `draft`.

### 12.4. `payments`

| Поле | Тип | Null | Описание |
|---|---|---|---|
| std | | | |
| `number` | text | NO | |
| `branch_id` | uuid | NO | |
| `patient_id` | uuid | NO | Чей лицевой счёт пополняется |
| `payer_name` | text | YES | Если платит не пациент |
| `amount` | numeric(14,2) | NO | `CHECK (amount > 0)` |
| `currency` | char(3) | NO | |
| `payment_method_id` | uuid | NO | |
| `cash_register_id` | uuid | NO | |
| `cash_shift_id` | uuid | YES | Для наличных — открытая смена обязательна |
| `status` | text | NO | `pending` (ожидание Kaspi/эквайринга), `completed`, `failed`, `cancelled` |
| `paid_at` | timestamptz | YES | |
| `external_ref` | text | YES | ID транзакции Kaspi/банка; `UNIQUE(organization_id, payment_method_id, external_ref) WHERE external_ref IS NOT NULL` |
| `idempotency_key` | text | YES | `UNIQUE(organization_id, idempotency_key)` |
| `fiscal_receipt_id` | uuid | YES | |
| `comment` | text | YES | |
| `is_deposit` | bool | NO | Оплата без счёта = аванс/депозит |

Проведённый (`completed`) платёж неизменяем (кроме `fiscal_receipt_id`).

### 12.5. `payment_allocations`

std-log; `payment_id`, `invoice_id`, `amount CHECK(amount <> 0)`, `reverses_allocation_id NULL`. Сумма распределений по платежу ≤ суммы платежа (проверка в транзакции с `SELECT … FOR UPDATE` платежа и счёта). Нераспределённый остаток платежа = депозит пациента.

### 12.6. `refunds`

std; `number`, `payment_id` (исходная оплата), `invoice_id NULL`, `amount CHECK(>0)` (≤ возвратного остатка оплаты), `method_id`, `cash_register_id`, `cash_shift_id`, `reason_code` (`treatment_cancelled`,`overpayment`,`quality_complaint`,`duplicate_payment`,`other`), `reason`, `status` (`pending_approval`,`approved`,`completed`,`rejected`), `approved_by`, `approved_at`, `completed_at`, `fiscal_receipt_id`, `external_ref`.

### 12.7. `patient_ledger_entries` (журнал лицевого счёта, append-only)

| Поле | Тип | Описание |
|---|---|---|
| std-log | | |
| `patient_id` | uuid | |
| `branch_id` | uuid | |
| `entry_type` | text | `invoice_issued` (+долг), `invoice_cancelled` (−долг), `payment_received` (+деньги), `refund_paid` (−деньги), `deposit_applied`, `write_off` (списание безнадёжного долга), `correction` |
| `amount` | numeric(14,2) | Подписанная сумма: положительная — увеличивает задолженность пациента перед клиникой, отрицательная — уменьшает |
| `source_type` | text | `invoice`, `payment`, `refund`, `allocation`, `manual` |
| `source_id` | uuid | |
| `reverses_entry_id` | uuid | NULL |
| `occurred_at` | timestamptz | |
| `comment` | text | |

Баланс пациента = `SUM(amount)`: >0 — долг, <0 — депозит (переплата). Материализуется в `patient_balances (patient_id PK, balance, debt, deposit, updated_at)` триггером; ночная сверка «проекция = сумма журнала».

### 12.8. Касса

| Таблица | Поля |
|---|---|
| `cash_shifts` | std; `cash_register_id`, `opened_by`, `opened_at`, `opening_balance`, `closed_by`, `closed_at`, `closing_balance_expected` (вычислено), `closing_balance_actual` (пересчитано кассиром), `discrepancy` (generated), `status` (`open`,`closed`); `UNIQUE(cash_register_id) WHERE status='open'` |
| `cash_transactions` | std-log; `cash_register_id`, `cash_shift_id NULL`, `direction` (`in`,`out`), `amount CHECK(>0)`, `kind` (`payment`,`refund`,`expense`,`payroll`,`collection` — инкассация, `transfer_in`,`transfer_out`,`adjustment`), `source_type`, `source_id`, `reverses_transaction_id NULL`, `occurred_at`, `comment` |
| `expenses` | std; `branch_id`, `category_id`, `amount CHECK(>0)`, `expense_date date`, `supplier_id NULL`, `purchase_order_id NULL`, `cash_transaction_id NULL`, `paid_from_register_id NULL`, `document_file_id NULL`, `comment`, `status` (`recorded`,`cancelled`), `cancel_reason` |
| `fiscal_receipts` | std; `payment_id NULL`, `refund_id NULL`, `type` (`sale`,`return`), `provider` (`webkassa`,`rekassa`,…), `provider_receipt_id`, `fiscal_sign`, `ofd_url`, `status` (`pending`,`sent`,`failed`), `request jsonb`, `response jsonb`, `attempts int`, `last_error` |

## 13. Склад и закупки (INV, этап B)

| Таблица | Поля и правила |
|---|---|
| `warehouses` | std, arch; `branch_id`, `name`, `type` (`main`,`cabinet` — склад кабинета/врача, `transit`) |
| `units` | глобальный+арендный справочник: `code` (`pcs`,`ml`,`g`,`pack`,`capsule`,`carpule`), `name` |
| `inventory_categories` | std, arch; `name`, `parent_id` |
| `inventory_items` | std, arch; `category_id`, `name`, `sku`, `barcode`, `base_unit_id`, `purchase_unit_id`, `purchase_to_base_ratio numeric(12,3)` (1 упаковка = 50 карпул), `track_batches bool`, `track_expiry bool`, `min_stock numeric(12,3)` (на склад — в `inventory_item_warehouse_settings`), `is_sellable bool`, `sale_price` |
| `inventory_item_warehouse_settings` | `item_id`, `warehouse_id`, `min_qty`, `reorder_qty`; PK пара |
| `suppliers` | std, arch; `name`, `bin`, `contact_name`, `phone`, `email`, `address`, `payment_terms_days`, `notes` |
| `purchase_orders` | std; `number`, `supplier_id`, `warehouse_id`, `status` (`draft`,`sent`,`partially_received`,`received`,`cancelled`), `expected_at`, `total`, `comment` |
| `purchase_order_items` | std; `purchase_order_id`, `item_id`, `quantity`, `unit_id`, `unit_price`, `received_quantity` |
| `stock_batches` | std; `item_id`, `batch_number`, `expires_at date NULL`, `unit_cost numeric(14,4)` (себестоимость за базовую единицу); `UNIQUE(item_id, batch_number, expires_at)` |
| `stock_movements` | std-log; `item_id`, `batch_id NULL`, `warehouse_id`, `quantity numeric(12,3)` (подписанное: + приход, − расход), `unit_cost numeric(14,4)`, `movement_type` (`receipt`,`write_off_procedure`,`write_off_manual`,`write_off_expired`,`transfer_out`,`transfer_in`,`inventory_adjustment`,`sale`,`return_to_supplier`), `source_type`, `source_id` (`performed_procedure`, `purchase_order`, `transfer`, `inventory_count`, `invoice_item`), `reverses_movement_id NULL`, `reason`, `occurred_at` |
| `stock_balances` | проекция: `warehouse_id`, `item_id`, `batch_id` (NULL-safe ключ), `quantity`, `value`; `CHECK (quantity >= 0)` если настройка `forbid_negative_stock` (по умолчанию — разрешено с предупреждением, т.к. в клиниках списание часто вносится позже) |
| `stock_transfers` | std; `number`, `from_warehouse_id`, `to_warehouse_id`, `status` (`draft`,`in_transit`,`received`,`cancelled`), `sent_at`, `received_at`; строки `stock_transfer_items` |
| `inventory_counts` | std; `warehouse_id`, `status` (`in_progress`,`completed`,`cancelled`), `started_at`, `completed_at`; строки `inventory_count_items (item_id, batch_id, expected_qty, counted_qty, difference)`; при завершении создаются движения `inventory_adjustment` |

Списание по процедуре: при переводе `performed_procedures` в `performed` воркер (через outbox-событие `procedure.performed`) создаёт движения `write_off_procedure` по нормам `service_material_norms` со склада кабинета (FEFO — сначала партии с ближайшим сроком годности). Врач/ассистент может скорректировать фактический расход в течение 24 ч (корректирующее движение с `reverses_movement_id`).

## 14. CRM, задачи, коммуникации (CRM, NOTIF)

| Таблица | Поля и правила |
|---|---|
| `pipelines` | std, arch; `name` («Новые обращения», «Возврат пациентов», «Продажа плана лечения»), `type` (`leads`,`treatment_plan_sales`,`recall`), `is_default` |
| `pipeline_stages` | std, arch; `pipeline_id`, `name`, `sort`, `kind` (`open`,`won`,`lost`), `sla_minutes NULL` (контроль скорости обработки) |
| `leads` | std; `number`, `pipeline_id`, `stage_id`, `full_name`, `phone`, `phone_normalized`, `email`, `source_id`, `utm jsonb`, `interest` (услуга/текст), `service_id NULL`, `estimated_value numeric(14,2)`, `assignee_membership_id`, `patient_id NULL` (сопоставлен/создан), `treatment_plan_id NULL`, `status` (`open`,`won`,`lost`), `lost_reason_id NULL`, `first_response_at` (для SLA), `closed_at`, `external_ref` (ID заявки из Instagram/сайта/2GIS), `branch_id NULL` |
| `lead_stage_history` | std-log; `lead_id`, `from_stage_id`, `to_stage_id`, `changed_at` |
| `lost_reasons` | std, arch; `name` (Дорого, Выбрал другую клинику, Не дозвонились, Передумал) |
| `tasks` | std; `title`, `description`, `type` (`call`,`message`,`follow_up`,`recall`,`lab_check`,`other`), `due_at`, `assignee_membership_id`, `status` (`open`,`done`,`cancelled`), `priority`, `related_type` (`patient`,`lead`,`appointment`,`treatment_plan`,`invoice`,`lab_order`), `related_id`, `completed_at`, `completed_by`, `result_note`, `automation_rule_id NULL` |
| `recalls` | std; `patient_id`, `type` (`hygiene`,`checkup`,`treatment_continuation`,`ortho_control`,`custom`), `due_date`, `status` (`pending`,`contacted`,`booked`,`declined`,`cancelled`), `appointment_id NULL`, `source_performed_procedure_id NULL`, `note` — «напомнить о повторном визите через 6 месяцев» |
| `message_channels` | std; `channel` (`sms`,`whatsapp`,`telegram`,`email`), `provider` (`mobizon`,`smsc`,`whatsapp_cloud`,`wazzup`,`telegram_bot`,`smtp`,`platform_default`), `config_encrypted bytea` (ключи API — шифруются), `sender_name`, `status` (`active`,`error`,`disabled`), `last_error`, `priority int` (порядок каскада), `branch_id NULL` |
| `message_templates` | std, arch; `code` (`appointment_reminder_24h`, `appointment_confirmation`, …), `name`, `channel NULL` (NULL — любой), `purpose` (`service`,`marketing`), `bodies jsonb` (`{"ru":"…","kk":"…"}`), `variables text[]`, `whatsapp_template_name NULL` (одобренный шаблон Meta), `is_system bool` |
| `automation_rules` | std, arch; `name`, `trigger` (`appointment.created`,`appointment.reminder` (смещение), `appointment.completed`,`appointment.no_show`,`invoice.overdue`,`patient.birthday`,`recall.due`,`treatment_plan.presented_not_accepted`,`lead.created`), `offset_minutes int NULL`, `conditions jsonb` (фильтры: филиал, услуги, врачи, сегмент), `action` (`send_message`,`create_task`), `template_id NULL`, `task_template jsonb NULL`, `send_window jsonb` (`{"from":"09:00","to":"21:00"}`), `enabled` |
| `outbound_messages` | std; `patient_id NULL`, `lead_id NULL`, `channel`, `channel_id` (какой подключённый канал), `to_address`, `template_id NULL`, `locale`, `body` (отрендеренный текст), `purpose`, `related_type`, `related_id`, `automation_rule_id NULL`, `scheduled_at`, `status` (`scheduled`,`queued`,`sent`,`delivered`,`read`,`failed`,`cancelled`,`skipped_no_consent`,`skipped_quiet_hours`), `provider_message_id`, `cost numeric(10,4)`, `cost_currency`, `attempts`, `last_error`, `fallback_of_message_id NULL` (каскад), `dedupe_key` UNIQUE (`rule:appointment:offset`) — исключает повторную отправку |
| `message_delivery_events` | std-log; `message_id`, `status`, `provider_payload jsonb`, `occurred_at` |
| `inbound_messages` | std; `channel`, `from_address`, `patient_id NULL`, `lead_id NULL`, `body`, `received_at`, `related_message_id NULL`, `interpreted_action` (`confirm`,`cancel`,`stop`,`unknown`), `processed_at` — ответы «1 — подтверждаю / 2 — отмена / STOP» |
| `notifications` | std; `recipient_membership_id`, `type` (`appointment.created_online`,`appointment.cancelled`,`task.assigned`,`lead.new`,`stock.low`,`invoice.overdue`,`integration.error`,`subscription.expiring`), `title`, `body`, `payload jsonb`, `read_at`, `link` |
| `notification_preferences` | `membership_id`, `type`, `in_app bool`, `email bool`, `push bool`; PK пара |

## 15. Файлы и документы (FILE, DOC)

| Таблица | Поля и правила |
|---|---|
| `files` | std; `storage_key` (путь в S3: `org/{org_id}/{yyyy}/{mm}/{uuid}`), `bucket`, `original_name`, `mime_type`, `size_bytes`, `sha256`, `kind` (`photo`,`xray`,`ct`,`document`,`signature`,`avatar`,`export`,`import`,`other`), `status` (`uploading`,`ready`,`infected`,`deleted`), `scanned_at`, `width`, `height`, `thumbnail_key`, `taken_at`, `dicom_study_uid NULL`, `deleted_at`, `retention_until date` |
| `attachments` | std; `file_id`, `entity_type` (`patient`,`appointment`,`medical_record`,`tooth`,`treatment_plan`,`invoice`,`expense`,`lab_order`,`lead`), `entity_id`, `patient_id NULL` (денормализовано для галереи пациента), `tooth smallint NULL`, `caption`, `category` (`intraoral_photo`,`extraoral_photo`,`opg` (ОПТГ), `periapical`,`cbct`,`consent`,`contract`,`other`) |
| `document_templates` | std, arch; `type` (`informed_consent`,`contract`,`treatment_plan`,`invoice`,`act`,`receipt`,`medical_extract`,`prescription`,`anamnesis_form`,`personal_data_consent`), `name`, `locale`, `body_html` (Handlebars), `variables`, `requires_signature` (`none`,`patient`,`doctor`,`both`), `version int`, `is_system bool` |
| `documents` | std; `number NULL`, `template_id`, `template_version`, `type`, `patient_id NULL`, `related_type`, `related_id`, `locale`, `data_snapshot jsonb` (данные, подставленные в шаблон, — на момент генерации), `html_hash`, `pdf_file_id`, `status` (`generated`,`sent_for_signature`,`signed`,`voided`), `signed_at`, `voided_reason` |
| `document_signatures` | `document_id`, `signature_id`, `signer_role` (`patient`,`representative`,`doctor`,`clinic`); PK пара |

Шифрование чувствительных полей на уровне приложения (AES-256-GCM, ключ данных организации, обёрнутый мастер-ключом): `patients.iin`, `employees.iin`, `message_channels.config_encrypted`, `mfa_factors.secret_encrypted`. Медицинский контент в `medical_record_versions.content` защищается шифрованием тома/бэкапов и RLS; поле не шифруется на уровне приложения, чтобы работали поиск и отчёты (решение и риски — 06-security/data-protection.md).

## 16. Лаборатории (LAB, этап B)

| Таблица | Поля |
|---|---|
| `labs` | std, arch; `name`, `contact`, `phone`, `price_list jsonb NULL` |
| `lab_orders` | std; `number`, `lab_id`, `patient_id`, `doctor_id`, `treatment_plan_item_id NULL`, `work_type` (коронка, мост, каппа, вкладка), `teeth smallint[]`, `shade` (цвет по шкале VITA), `material`, `sent_at`, `due_at`, `received_at`, `fitted_at`, `status` (`draft`,`sent`,`in_work`,`ready`,`received`,`fitted`,`remake`,`cancelled`), `cost numeric(14,2)` (себестоимость → отчёт маржи), `notes` |
| `lab_order_events` | std-log; `lab_order_id`, `from_status`, `to_status`, `comment` |

## 17. Аудит, события, интеграции (AUD, INT)

### 17.1. `audit.audit_logs` (партиционирована по `created_at`, месячные партиции, хранение ≥ 5 лет — см. data-protection.md)

| Поле | Тип | Описание |
|---|---|---|
| `id` | uuid | |
| `organization_id` | uuid | NULL для платформенных событий |
| `created_at` | timestamptz | |
| `actor_user_id` | uuid | NULL — система |
| `actor_membership_id` | uuid | |
| `actor_type` | text | `user`, `system`, `support`, `api_key`, `patient` (онлайн-запись) |
| `impersonated_by` | uuid | Если действие выполнено поддержкой при открытом доступе |
| `action` | text | `patient.created`, `patient.viewed`, `medical_record.signed`, `payment.refunded`, `rbac.role_changed`, `export.requested`… |
| `entity_type`, `entity_id` | text, uuid | |
| `patient_id` | uuid | Для выборки «кто смотрел/менял данные пациента» |
| `branch_id` | uuid | |
| `changes` | jsonb | `{"field":{"old":…,"new":…}}`; чувствительные значения (ИИН) маскируются |
| `request_id` | text | Корреляция с логами |
| `ip` | inet | |
| `user_agent` | text | |
| `prev_hash`, `hash` | bytea | Хэш-цепочка в пределах организации и партиции — обнаружение подделки |

Чтение медицинских данных (`patient.medical_viewed`, `medical_record.viewed`, `file.downloaded`) логируется отдельным действием — требование для расследований утечек.

### 17.2. Прочее

| Таблица | Поля |
|---|---|
| `outbox_events` | `id`, `organization_id`, `aggregate_type`, `aggregate_id`, `event_type`, `payload jsonb`, `created_at`, `published_at NULL`, `attempts`. Вставляется в одной транзакции с бизнес-изменением; публикатор отправляет в BullMQ/WebSocket и проставляет `published_at` |
| `idempotency_keys` | `organization_id`, `key`, `user_id`, `method`, `path`, `request_hash`, `response_status`, `response_body jsonb`, `created_at`, `expires_at` (24 ч); PK `(organization_id, key)` |
| `webhook_endpoints` | std, arch; `url`, `secret_encrypted`, `events text[]`, `enabled`, `failure_count` |
| `webhook_deliveries` | std-log; `endpoint_id`, `event_id`, `status`, `response_code`, `attempt`, `next_retry_at`, `duration_ms` |
| `api_keys` | std; `name`, `prefix` (видимая часть), `key_hash`, `scopes text[]`, `last_used_at`, `expires_at`, `revoked_at` (этап C) |
| `integration_connections` | std; `type` (`kaspi_pay`,`webkassa`,`binotel`,`google_calendar`,`two_gis_booking`,…), `config_encrypted`, `status`, `last_sync_at`, `last_error` |
| `data_exports` | std; `requested_by`, `scope` (`full`,`patients`,`finance`,`patient_single`), `format` (`zip_json_csv`,`xlsx`), `status`, `file_id`, `expires_at`, `password_protected bool` |
| `data_imports` | std; `type` (`patients`,`services`,`appointments`,`balances`), `source_system` (`excel`,`dentist_plus`,`ident`,`other`), `file_id`, `mapping jsonb`, `status` (`uploaded`,`validated`,`importing`,`completed`,`failed`,`rolled_back`), `stats jsonb`, `errors_file_id`; все импортированные строки помечены `import_id` в `meta` для отката |

## 18. Отчётность (REP)

Схема `reporting`:

| Объект | Тип | Обновление | Содержание |
|---|---|---|---|
| `reporting.daily_branch_metrics` | таблица-агрегат | Инкрементально воркером по событиям + ночной пересчёт за 7 дней | `organization_id, branch_id, date, revenue_invoiced, revenue_paid, refunds, expenses, new_patients, returning_patients, appointments_total, completed, cancelled, no_show, online_bookings, chair_minutes_available, chair_minutes_booked` |
| `reporting.daily_doctor_metrics` | таблица-агрегат | то же | `doctor_id, date, revenue_performed, revenue_paid, patients_seen, minutes_scheduled, minutes_booked, avg_check, plans_presented, plans_accepted` |
| `reporting.receivables_aging` | view | онлайн | Дебиторка по корзинам 0–30, 31–60, 61–90, 90+ дней |
| `reporting.treatment_plan_funnel` | view | онлайн | presented → accepted → in_progress → completed, суммы |

Отчёты строятся по агрегатам, а не по OLTP-таблицам; RLS действует и на схему `reporting`.

## 19. Удаление, архивирование и сроки хранения

| Категория | Операция пользователя | Что происходит в БД |
|---|---|---|
| Мастер-данные (услуги, сотрудники, кресла) | «Удалить» | `archived_at = now()`; скрывается из выбора, остаётся в истории |
| Пациент | «Архивировать» | `archived_at`; данные сохраняются весь срок хранения медицинской документации |
| Пациент | «Удалить по запросу субъекта ПДн» | Только владелец; проверка: нет неистёкших сроков хранения медданных/финансов → иначе отказ с объяснением; по истечении — анонимизация (ФИО → «Удалено», контакты NULL, ИИН NULL, файлы фото удаляются), медицинские и финансовые записи обезличены, но сохранены, если закон требует |
| Медзапись (подписанная) | «Удалить» недоступно | Только `entered_in_error` с причиной и новой версией |
| Финансовые документы | «Удалить» недоступно | Отмена/сторно |
| Организация | «Удалить аккаунт» | `deleted_at`, доступ закрыт; 30 дней на выгрузку; затем физическое удаление данных организации (кроме данных, которые платформа обязана хранить: счета платформы клинике) и запись в журнал удаления |

## 20. Конкурентный доступ — сводка механизмов

| Сценарий | Механизм |
|---|---|
| Двойная запись врача/кресла/пациента | `EXCLUDE USING gist` (§8.1) |
| Два администратора редактируют одну запись/пациента | `version` (оптимистичная блокировка) → `409 VERSION_CONFLICT` с актуальными данными |
| Два кассира распределяют одну оплату | `SELECT … FOR UPDATE` на `payments` и `invoices` в транзакции |
| Повтор POST при плохой сети (оплата, запись) | `Idempotency-Key` (§17.2) |
| Номер документа | `UPDATE number_sequences … RETURNING` в транзакции документа |
| Удержание слота онлайн-записи | `appointments.type='online_request_hold'` на 10 минут (участвует в exclusion), удаление просроченных воркером |
| Одна открытая смена на кассу | частичный `UNIQUE` (§12.8) |
| Повторная отправка напоминания | `outbound_messages.dedupe_key UNIQUE` |
| Проекции (баланс, остатки, состояние зуба) | Пересчёт в той же транзакции + ночная сверка с журналом |
