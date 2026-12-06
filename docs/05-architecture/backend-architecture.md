# Backend Architecture — NestJS 11 модульный монолит

> Статус: v1.0 (2026-12-06). Владелец: CTO / архитектор платформы.
> Связанные документы: [system-architecture.md](system-architecture.md) (процессы, очереди, cron, WebSocket, ячейки — канонические списки), [multi-tenancy.md](multi-tenancy.md), [database-design.md](database-design.md) (канонические имена таблиц и статусов), [api-specification.md](api-specification.md) (часть 1 — общие правила API), [frontend-architecture.md](frontend-architecture.md), [integrations.md](integrations.md), [er-diagram.md](er-diagram.md), [../03-product/user-roles.md](../03-product/user-roles.md), [../decision-log.md](../decision-log.md) (D-002, D-003, D-005, D-006, D-007, D-013), [../06-security/data-protection.md](../06-security/data-protection.md), [../07-development/testing-strategy.md](../07-development/testing-strategy.md).
>
> Документ описывает **как устроен код `apps/api`**: модули и их границы, слои, жизненный цикл запроса, работу с БД через Prisma 7 при включённом RLS, ошибки, валидацию, логирование, конфигурацию, фоновые процессы, генерацию PDF, файловый конвейер и тестирование. Всё, что противоречит decision-log, считается ошибкой этого документа.

---

## 1. Принципы

| # | Принцип | Как обеспечивается |
|---|---|---|
| P1 | **Модульный монолит** (D-002): один репозиторий, один образ, три процесса (`api`, `worker`, `scheduler`) | Nest-модули с жёсткими границами; запрет импорта внутренностей чужого модуля линтером (§3.3) |
| P2 | **Модуль владеет своими таблицами** | Только репозитории модуля-владельца пишут в его таблицы; чтение чужих данных — через публичный сервис (`*PublicService`) или read-модель; кросс-модульные JOIN разрешены только в `ReportsModule` по схеме `reporting` и в явно помеченных query-сервисах (§3.4) |
| P3 | **Fail-closed мультиарендность** (D-005) | Контекст арендатора из токена → CLS → `set_config('app.organization_id', …, true)` в каждой транзакции; RLS `FORCE`; составные FK; Prisma-расширение, добавляющее `organization_id` в каждый запрос (§7) |
| P4 | **Неизменяемость медицинских и финансовых данных** (D-007) | Журнальные таблицы без `UPDATE/DELETE` для `tisi_app`; доменные методы `amend`, `reverse`, `void` вместо изменения; триггеры в БД как последний рубеж |
| P5 | **Изменения состояния и побочные эффекты разделены** | Внешние вызовы (WhatsApp, Kaspi, Webkassa, Gotenberg, S3-сканирование) никогда не выполняются внутри HTTP-транзакции: пишется `outbox_events` → `worker` (§10) |
| P6 | **Один контракт** | Zod-схемы `@tisi/contracts` → валидация в Nest, OpenAPI 3.1, типы фронтенда (§9) |
| P7 | **Ошибки — данные** | Доменные ошибки — классы с `code`; единый фильтр формирует RFC 9457 (§8) |
| P8 | **Наблюдаемость с первого дня** | pino + OpenTelemetry (трейсы, метрики), `request_id` во всех логах, задачах и событиях |

---

## 2. Структура `apps/api`

```
apps/api/
  prisma/
    schema.prisma               # модели (генерируется частично из SQL через prisma db pull в CI-проверке)
    migrations/
      20261206_0001_init/migration.sql          # DDL + RLS + EXCLUDE + триггеры (SQL пишется вручную)
      20261206_0002_rls_policies/migration.sql
      ...
  prisma.config.ts              # Prisma 7: путь к схеме, миграциям, datasource для migrate
  src/
    main.api.ts                 # entrypoint процесса api (HTTP + Socket.IO)
    main.worker.ts              # entrypoint worker (BullMQ consumers + OutboxRelay)
    main.scheduler.ts           # entrypoint scheduler (Job Schedulers)
    app.module.ts               # корневой модуль api
    worker.module.ts
    scheduler.module.ts
    core/                       # технический фундамент, не бизнес-модули
      config/                   # Zod-валидация ENV (§14)
      logging/                  # pino, редакция ПДн (§13)
      telemetry/                # OpenTelemetry SDK
      database/                 # PrismaService, TenantTx, расширения, маппинг ошибок PG (§7)
      cls/                      # nestjs-cls: типы контекста, ClsModule
      http/                     # фильтр RFC 9457, интерсепторы (audit, idempotency, transaction), pipes
      security/                 # JwtVerifier, CryptoService (AES-256-GCM, HMAC), guards
      queue/                    # фабрики BullMQ, базовый TenantAwareProcessor, конверт задачи
      storage/                  # S3Client, presign, ключи
      i18n/                     # каталоги сообщений ошибок ru/kk/en (из @tisi/contracts)
      errors/                   # DomainError и наследники
    modules/
      auth/  users/  organizations/  tenants/  memberships/  roles/  permissions/
      subscriptions/  branches/  employees/  payroll/  patients/  appointments/
      calendar/  booking/  services/  diagnoses/  dental-chart/  medical-records/
      procedures/  treatment-plans/  finance/  payments/  fiscal/  inventory/
      labs/  crm/  tasks/  messaging/  automation/  notifications/  documents/
      signatures/  files/  reports/  dashboard/  audit/  integrations/  telephony/
      regulatory/  import-export/  outbox/  idempotency/  realtime/  platform-admin/
      ai/  health/
  test/
    integration/                # Testcontainers: PG 18 + Redis
    tenancy/                    # автоматические кросс-арендные тесты всех endpoint
    concurrency/
    fixtures/
```

### 2.1. Внутренняя структура бизнес-модуля

```
modules/appointments/
  appointments.module.ts
  api/                                  # входной слой
    appointments.controller.ts          # HTTP
    appointments.public.controller.ts   # (если есть публичные endpoint)
    dto.ts                              # createZodDto(...) поверх схем из @tisi/contracts
  application/                          # сценарии (use cases), транзакционная граница
    create-appointment.service.ts
    reschedule-appointment.service.ts
    change-appointment-status.service.ts
    appointments.query.ts               # чтение, проекции для API
  domain/                               # чистая логика без Nest/Prisma
    appointment.ts                      # агрегат: инварианты, переходы статусов
    appointment-status.ts               # машина состояний
    appointment.errors.ts
    appointment.events.ts               # фабрики доменных событий
  infrastructure/
    appointments.repository.ts          # Prisma (через TenantTx)
    appointment.mapper.ts               # row ↔ domain ↔ API
  events/
    on-patient-merged.handler.ts        # подписчики чужих событий (@OnDomainEvent)
  public/
    appointments.public-service.ts      # ЕДИНСТВЕННОЕ, что экспортирует модуль
    index.ts
```

---

## 3. Модули

### 3.1. Каталог модулей

Обозначения: этап A/B/C/REG (см. бриф). «Публичные сервисы» — классы, экспортируемые из `public/index.ts`; всё остальное приватно. События — каноничные имена `outbox_events.event_type` (полный перечень — [system-architecture.md](system-architecture.md)).

#### Платформа, доступ, организация

| Модуль | Этап | Ответственность | Владеет таблицами | Публичные сервисы | Публикует | Потребляет |
|---|---|---|---|---|---|---|
| **AuthModule** | A | Регистрация клиники, вход email+пароль (argon2id), MFA TOTP, refresh-ротация с обнаружением повтора, сессии, выход со всех устройств, сброс пароля, подтверждение email, защита от перебора, выдача JWT EdDSA, `switch-organization` | `auth_sessions`, `refresh_tokens`, `mfa_factors`, `mfa_recovery_codes`, `email_tokens`, `auth_events` | `AuthPublicService.revokeUserSessions(userId, reason)`, `JwtVerifier` (core) | — (аудит пишет напрямую в `auth_events`) | `membership.changed` (отзыв сессий при `suspended/left`), `rbac.changed` (сброс кэша) |
| **UsersModule** | A | Глобальная учётная запись, профиль, язык, аватар, смена email | `users` | `UsersPublicService.findById`, `.findByEmail`, `.createFromInvitation` | — | — |
| **OrganizationsModule** | A | Карточка организации, реквизиты, `settings` (Zod `OrganizationSettings`), онбординг, нумерация документов | `organizations`, `number_sequences` | `OrganizationsPublicService.getSettings()`, `NumberingService.next(tx, key, branchId?)` | `organization.created` | `subscription.changed` (статус организации) |
| **TenantsModule** | A | Инфраструктура арендатора: `TenantContext` (CLS), `TenantTx` (транзакция + `set_config`), `TenantLifecycleService` (create / suspend / reactivate / export / delete), сведения о ячейке | — | `TenantTx`, `TenantContext`, `TenantLifecycleService` | `organization.suspended`, `organization.reactivated`, `organization.deletion_requested` | `subscription.changed` |
| **MembershipsModule** | A | Членства, филиалы членства, приглашения (токен 7 дней), принятие приглашения новым/существующим пользователем, защита последнего владельца | `memberships`, `membership_branches`, `invitations` | `MembershipsPublicService.getActive(membershipId)`, `.branchIdsOf(membershipId)` | `membership.changed` | — |
| **RolesModule** | A | Роли организации (копии системных шаблонов при создании организации), права ролей, назначение ролей членам, кастомные роли (Professional+) | `roles`, `role_permissions`, `membership_roles` | `RolesPublicService.seedSystemRoles(tx, orgId)` | `rbac.changed` | `organization.created` |
| **PermissionsModule** | A | Каталог прав, вычисление эффективных прав (объединение, max scope), `PermissionGuard`, `ScopeResolver` (`own/branch/org`) для фильтров запросов, кэш `perm:{membership_id}` | `platform.permissions` (каталог, read-only для приложения) | `PermissionEvaluator`, `ScopeResolver` | — | `rbac.changed`, `membership.changed` (инвалидация кэша) |
| **SubscriptionsModule** | A | Подписка, тариф, фичи и лимиты, счета платформы клинике, триал, `past_due → suspended`, `FeatureGuard`, `SubscriptionActiveGuard` | `subscriptions`, `subscription_invoices`, `subscription_payments` (читает `platform.plans`, `plan_prices`, `features`, `plan_features`) | `EntitlementsService.has(feature)`, `.limit(feature)`, `.assertActiveDoctorsWithinLimit()` | `subscription.changed` | `organization.created` (триал 14 дней), `payment.completed` (только платёжи подписки по `provider`) |
| **PlatformAdminModule** | A | Консоль платформы: планы/цены/фичи, просмотр арендаторов без медданных, доступ поддержки по гранту владельца, журнал удалений | запись в `platform.*`; DMP-07 `support_access_grants`, `support_sessions`; DMP-20 `platform.tenant_deletions` | `SupportAccessService.assertGrant(orgId)` | — | `organization.deletion_requested` |
| **AuditModule** | A | Запись `audit.audit_logs` с хэш-цепочкой, аудит чтения медданных, журнал для владельца, экспорт аудита | `audit.audit_logs` | `AuditWriter.write(entry)`, `AuditQuery` | — | все события с `x-audit` (через `AuditInterceptor`, а не через outbox) |
| **IdempotencyModule** (core/http) | A | `Idempotency-Key` для POST, хранение ответа 24 ч, `REQUEST_IN_PROGRESS` | `idempotency_keys` | `IdempotencyInterceptor` | — | — |
| **OutboxModule** | A | Запись событий в транзакции, `OutboxRelay`, маршрутизатор `domain-events`, inbox-идемпотентность обработчиков | `outbox_events`; DMP-01 `processed_events` | `OutboxService.append(tx, event)`, декоратор `@OnDomainEvent()` | — | — |
| **RealtimeModule** | A | Socket.IO gateway `/app`, аутентификация сокета, подписка на комнаты с проверкой прав, presence/блокировки редактирования карточки (Redis), доставка событий из relay | — | `RealtimeEmitter` (redis-emitter, используется relay) | `patient.locked_by`, `patient.unlocked` (только WS) | все события с WS-маппингом (§10.4) |
| **HealthModule** | A | `/health/live`, `/health/ready` (PG, Redis, S3, очередь), версия сборки | — | — | — | — |

#### Структура клиники и персонал

| Модуль | Этап | Ответственность | Владеет таблицами | Публичные сервисы | Публикует | Потребляет |
|---|---|---|---|---|---|---|
| **BranchesModule** | A | Филиалы (часовой пояс, часы работы, юрлицо филиала), кабинеты, кресла, нерабочие дни | `branches`, `rooms`, `chairs`, `branch_closures` | `BranchesPublicService.get(id)`, `.timezoneOf(id)`, `.isOpen(branchId, period)` | — | — |
| **EmployeesModule** | A | Карточки сотрудников, специализации, филиалы сотрудника, шаблоны графиков, генерация смен на 90 дней, отсутствия (с проверкой затронутых записей), перерывы | `employees`, `specializations`, `employee_specializations`, `employee_branches`, `work_schedules`, `work_shifts`, `employee_absences`, `schedule_breaks` | `EmployeesPublicService.get`, `ScheduleService.isWorking(employeeId, period)`, `.shiftsInRange()` | `employee.schedule_changed`, `employee.absence_created` | `organization.created` (сид специализаций) |
| **PayrollModule** | B | Схемы оплаты, начисления по выполненным услугам/оплатам/сменам, периоды, утверждение, выплаты через кассу | `payroll_schemes`, `payroll_scheme_rules`, `employee_payroll_assignments`, `payroll_periods`, `payroll_accruals`, `payroll_payouts` | `PayrollPublicService.accrualsFor(employeeId, period)` | — | `procedure.performed`, `procedure.voided`, `payment.completed`, `refund.completed` |

#### Пациенты, запись, онлайн-запись

| Модуль | Этап | Ответственность | Владеет таблицами | Публичные сервисы | Публикует | Потребляет |
|---|---|---|---|---|---|---|
| **PatientsModule** | A | Карточка, контакты (E.164, нормализация), родственники/представители, предупреждения и аллергии, версионируемый анамнез, согласия на коммуникации, теги, источники, поиск (`pg_trgm`, телефон, ИИН по `iin_hash`), поиск дублей, объединение, архивирование, анонимизация | `patients`, `patient_contacts`, `patient_relations`, `patient_alerts`, `patient_anamnesis`, `anamnesis_templates`, `patient_communication_consents`, `patient_tags`, `patient_tag_links`, `acquisition_sources`, `patient_merges` | `PatientsPublicService.get`, `.assertExists`, `.findOrCreateByPhone()` (онлайн-запись, лиды), `ConsentService.canContact(patientId, channel, purpose)`, `PatientAccessPolicy.canRead(patientId)` (scope `own`) | `patient.created`, `patient.updated`, `patient.merged`, `patient.archived`, `patient.erased` | `booking_request.created` (сопоставление), `inbound_message.received` (`stop` → согласие `granted=false`) |
| **AppointmentsModule** | A | Записи, блокировки, удержания слотов онлайн-записи, плановые услуги, переходы статусов, перенос с историей, отмена с причиной, лист ожидания; маппинг `23P01 → APPOINTMENT_CONFLICT` | `appointments`, `appointment_services`, `appointment_status_history`, `waitlist_entries` | `AppointmentsPublicService.get`, `.createHold()`, `.confirmFromMessage(id, via)`, `.cancelFromMessage(id)` | `appointment.created`, `appointment.updated`, `appointment.status_changed`, `appointment.cancelled`, `appointment.deleted`, `waitlist.entry_created` | `patient.merged` (перенос), `employee.absence_created` (пометка конфликтов), `inbound_message.received` (подтверждение/отмена) |
| **CalendarModule** | A | Read-модели календаря (день/неделя/месяц; по врачам/креслам/филиалам/специализациям), свободные окна с учётом смен, перерывов, отсутствий, нерабочих дней и шага слота; сводки дня | — | `AvailabilityService.freeSlots(query)`, `CalendarQueryService.range()` | — | — |
| **BookingModule** | A (Should) | Публичная онлайн-запись `/public/v1/booking/{slug}`: настройки, витрина врачей/услуг, слоты, OTP, заявка, удержание слота 10 мин, ссылка управления записью | `online_booking_settings`, `booking_requests` | `BookingPublicService` | `booking_request.created`, `booking_request.confirmed` | `appointment.cancelled` (заявка → `cancelled_by_patient` при отмене по ссылке) |
| **TasksModule** | A | Задачи (звонок, follow-up, recall, проверка лаборатории), recall-напоминания о повторном визите | `tasks`, `recalls` | `TasksPublicService.create(tx, …)`, `RecallsPublicService.scheduleFrom(procedure)` | `task.assigned`, `recall.due` | `procedure.performed` (recall по правилам услуги), `lead.created` (задача на первый ответ) |

#### Клиника: формула, медкарта, планы, услуги

| Модуль | Этап | Ответственность | Владеет таблицами | Публичные сервисы | Публикует | Потребляет |
|---|---|---|---|---|---|---|
| **ServicesModule** | A | Дерево категорий, услуги (i18n, привязка к зубу/поверхности, эффект на формулу), прайс-листы, цены с `valid_from` (без перезаписи), нормы материалов (B) | `service_categories`, `services`, `price_lists`, `price_list_items`, `service_material_norms` | `PricingService.priceOn(serviceId, date, priceListId?)`, `ServicesPublicService.get` | — | — |
| **DiagnosesModule** | A | МКБ-10 (стоматологические коды), собственные диагнозы клиники, справочник состояний зубов | `platform.diagnosis_codes`, `custom_diagnoses`, `platform.tooth_conditions` | `DiagnosesPublicService.validateCode()`, `ToothConditionsCatalog` | — | — |
| **DentalChartModule** | A | Журнал событий формулы (append-only), проекция `tooth_states` в той же транзакции, аннулирование ошибочных отметок, формула «на дату», пародонтограмма (B), пересборка проекции | `dental_chart_events`, `tooth_states`, `periodontal_charts` | `DentalChartPublicService.record(tx, events[])`, `.snapshotAt(patientId, at)`, `ToothStateProjector` | `dental_chart.event_recorded` | `procedure.performed` (эффект услуги `chart_effect` → событие `completed`), `treatment_plan.accepted`, `patient.merged` |
| **MedicalRecordsModule** | A | Медзаписи: черновик → подпись → исправление (amendment) → «внесено ошибочно»; версии с хэш-цепочкой; шаблоны; фразы; автоподписание; офлайн-автосохранение черновиков | `medical_records`, `medical_record_versions`, `medical_record_diagnoses`, `medical_record_templates`, `phrase_snippets` | `MedicalRecordsPublicService.getForAppointment()`, `.openForAppointment(tx, appointment)` | `medical_record.signed`, `medical_record.amended`, `medical_record.marked_error` | `appointment.status_changed` (`in_progress` → создать черновик) |
| **ProceduresModule** | A | Фактически оказанные услуги (цена на дату / из плана), аннулирование до счёта | `performed_procedures` | `ProceduresPublicService.uninvoiced(patientId)`, `.markInvoiced(tx, ids, invoiceItemIds)` | `procedure.performed`, `procedure.voided` | — |
| **TreatmentPlansModule** | A | Планы, варианты (`variant_group_id`), этапы, строки, скидки, ревизии со снимками, представление/принятие (подпись), частичное выполнение, перенос строк | `treatment_plans`, `treatment_plan_stages`, `treatment_plan_items`, `treatment_plan_revisions` | `TreatmentPlansPublicService.get`, `.itemFor(serviceId, tooth)` | `treatment_plan.presented`, `treatment_plan.accepted`, `treatment_plan.completed` | `procedure.performed` (строка → `completed`), `appointment.created` (строка → `scheduled`), `payment.completed` (`paid_amount`) |
| **SignaturesModule** | A (простая), B (ЭЦП) | Подписи: `simple_pin`, `patient_tablet`, `eds_ncalayer` (проверка CMS, цепочки НУЦ РК, OCSP), `egov_mobile` | `signatures` | `SignaturesPublicService.signSimple(tx, payloadHash)`, `.verifyCms(cms, payloadHash)` | — | — |
| **LabsModule** | B | Наряды в зуботехническую лабораторию, статусы, себестоимость | `labs`, `lab_orders`, `lab_order_events` | `LabsPublicService` | — | — |

#### Финансы, склад, документы, коммуникации

| Модуль | Этап | Ответственность | Владеет таблицами | Публичные сервисы | Публикует | Потребляет |
|---|---|---|---|---|---|---|
| **FinanceModule** | A | Счета (draft → issued; отмена только при `paid_total=0`), строки, лицевой счёт пациента (журнал), `patient_balances`, кассы, смены, кассовые операции, расходы, скидочные программы | `invoices`, `invoice_items`, `patient_ledger_entries`, `patient_balances`, `cash_registers`, `cash_shifts`, `cash_transactions`, `expenses`, `expense_categories`, `discount_programs` | `LedgerService.post(tx, entry)`, `CashService.assertOpenShift(registerId)`, `InvoicesPublicService.get` | `invoice.issued`, `invoice.cancelled`, `cash_shift.closed` | `payment.completed`, `refund.completed` (кассовые операции, журнал) |
| **PaymentsModule** | A (ручные), B (Kaspi Pay API, эквайринг) | Способы оплаты, приём оплаты (идемпотентно), распределение на счета (`FOR UPDATE`), депозиты, возвраты с SoD-одобрением, онлайн-оплата через провайдеров | `payment_methods`, `payments`, `payment_allocations`, `refunds`; DMP-09 `payment_intents` | `PaymentsPublicService.get`, `PaymentProviderRegistry` | `payment.completed`, `payment.failed`, `refund.completed` | `webhooks-inbound` (Kaspi/эквайринг через IntegrationsModule) |
| **FiscalModule** | A (Should), B | Фискальные чеки через облачные ККМ (Webkassa, ReKassa), смены ККМ, повторы, сериализация по кассе | `fiscal_receipts`; DMP-08 `fiscal_devices` | `FiscalPublicService.status(receiptId)` | `integration.error` | `payment.completed`, `refund.completed` (если `payment_methods.is_fiscal`) |
| **InventoryModule** | B | Номенклатура, склады, партии, сроки годности, приходы, FEFO-списание по нормам услуг, перемещения, инвентаризации, закупки, поставщики, мин. остатки | `warehouses`, `units`, `inventory_categories`, `inventory_items`, `inventory_item_warehouse_settings`, `suppliers`, `purchase_orders`, `purchase_order_items`, `stock_batches`, `stock_movements`, `stock_balances`, `stock_transfers`, `stock_transfer_items`, `inventory_counts`, `inventory_count_items` | `InventoryPublicService.balance()` | `stock.low` | `procedure.performed`, `procedure.voided` |
| **DocumentsModule** | A | Шаблоны (Handlebars), генерация документов со снимком данных, PDF через Gotenberg, отправка на подпись, подписи документа, печатные формы МЗ РК | `document_templates`, `documents`, `document_signatures` | `DocumentsPublicService.generate(tx, {type, related})` | `document.generated`, `document.signed` | `treatment_plan.presented` (по настройке — автогенерация плана), `invoice.issued` (акт/счёт) |
| **FilesModule** | A | Presigned-загрузка, завершение, антивирус, превью, EXIF, вложения, галерея пациента, presigned-скачивание с аудитом; приём файлов от агента `tisi-bridge` (B/C) | `files`, `attachments`; DMP-15 `device_agents` | `FilesPublicService.storeGenerated(tx, buffer, meta)`, `.assertReady(fileId)` | `file.uploaded`, `file.ready`, `file.infected` | — |
| **MessagingModule** | A | Каналы (свои аккаунты клиники или канал платформы), шаблоны (i18n, одобренные шаблоны WhatsApp), рендеринг, проверка согласий и тихих часов, каскад каналов, отправка через адаптеры, статусы доставки, входящие ответы «1/2/STOP», привязки мессенджеров | `message_channels`, `message_templates`, `outbound_messages`, `message_delivery_events`, `inbound_messages`; DMP-28 `messenger_bindings` | `MessagingPublicService.schedule(tx, msg)`, `.cancelByRelated(tx, type, id)` | `message.status_changed`, `inbound_message.received` | `appointment.cancelled`, `appointment.updated` (отмена/пересоздание запланированных) |
| **AutomationModule** | A (системные напоминания), B (правила) | Правила `automation_rules`: триггер → условия → действие (`send_message`, `create_task`), окно отправки, вычисление `scheduled_at`, `dedupe_key` | `automation_rules` | — | — | `appointment.created`, `appointment.updated`, `appointment.status_changed`, `appointment.cancelled`, `lead.created`, `treatment_plan.presented`, time-triggers из `scheduler` |
| **NotificationsModule** | A | Внутренние уведомления сотрудникам (in-app, email, WebPush), предпочтения | `notifications`, `notification_preferences`; DMP-11 `push_subscriptions` | `NotifyService.toMembership(tx, …)`, `.toRole(tx, role, branchId, …)` | — (WS-событие `notification.created` из relay) | `booking_request.created`, `appointment.cancelled`, `task.assigned`, `lead.created`, `stock.low`, `integration.error`, `subscription.changed`, `file.infected` |
| **CrmModule** | B | Воронки, этапы, лиды (SLA первого ответа), история этапов, причины отказа, конверсия | `pipelines`, `pipeline_stages`, `leads`, `lead_stage_history`, `lost_reasons` | `CrmPublicService.createLead(tx, …)` | `lead.created`, `lead.stage_changed` | `appointment.created` (лид → `won`), `call.ended` (пропущенный → лид), `inbound_message.received` |
| **ReportsModule** | A (базовые), B (расширенные) | Агрегаты `reporting.*`, инкрементальное обновление по событиям, ночной пересчёт, отчёты и экспорт в Excel | `reporting.daily_branch_metrics`, `reporting.daily_doctor_metrics`, `reporting.receivables_aging`, `reporting.treatment_plan_funnel` | `ReportsPublicService` | — | `invoice.issued`, `invoice.cancelled`, `payment.completed`, `refund.completed`, `appointment.*`, `patient.created`, `treatment_plan.*`, `booking_request.created` |
| **DashboardModule** | A | Виджеты по ролям (владелец, управляющий, администратор, врач) | — | — | — | — |
| **ImportExportModule** | A | Импорт Excel/Dentist Plus (маппинг, валидация, чанки, откат), полный экспорт организации, экспорт пациента, выгрузки в 1С (B) | `data_imports`, `data_exports`; DMP-17 `accounting_exports` | — | — | `organization.deletion_requested` (финальный экспорт) |

#### Интеграции и регуляторика

| Модуль | Этап | Ответственность | Владеет таблицами | Публичные сервисы | Публикует | Потребляет |
|---|---|---|---|---|---|---|
| **IntegrationsModule** | A–C | Подключения (зашифрованные ключи), приём входящих вебхуков `/hooks/{provider}/{connection_id}` (проверка подписи → сохранение → очередь), исходящие вебхуки (C), API-ключи (C), сопоставления внешних ID | `integration_connections`, `webhook_endpoints`, `webhook_deliveries`, `api_keys`; DMP-05 `inbound_webhook_events`; DMP-18 `external_resource_mappings` | `ConnectionsService.decryptConfig(id)`, `AdapterRegistry` | `integration.error` | все события из списка вебхуков api-specification §1.13 (C) |
| **TelephonyModule** | B | Binotel/Zadarma/облачные АТС: click-to-call, журнал звонков, сопоставление с пациентом/лидом, записи разговоров | DMP-03 `call_logs` | `TelephonyPublicService.clickToCall()` | `call.ended` | — |
| **RegulatoryModule** | REG/B | Адаптеры национальных систем (ЭПЗ/ЕПС/DAMUMED — объём уточняется с МЗ/РЦЭЗ), очередь отправки, журнал обмена, печатные формы МЗ | DMP-04 `regulatory_submissions`, `regulatory_exchange_log` | `RegulatoryPublicService.enqueue(tx, entity)` | `regulatory.submission_failed` | `medical_record.signed`, `procedure.performed` (по требованиям, когда они станут известны) |
| **AiModule** | C | Анализ снимков внешним AI-сервисом (Diagnocat-подобный), хранение результатов, без автоматического внесения в медкарту | DMP-19 `ai_analyses` | — | — | `file.ready` (если включено и kind=`xray`/`ct`) |

### 3.2. Граф зависимостей (упрощённо)

```mermaid
flowchart LR
  subgraph core[core]
    CFG[config] --- DB[database / TenantTx] --- CLS[cls] --- HTTP[http] --- Q[queue]
  end
  AUTH[Auth] --> USERS[Users]
  AUTH --> MEMB[Memberships]
  PERM[Permissions] --> ROLES[Roles]
  PERM --> MEMB
  APPT[Appointments] --> PAT[Patients]
  APPT --> EMP[Employees]
  APPT --> BR[Branches]
  CAL[Calendar] --> APPT
  CAL --> EMP
  BOOK[Booking] --> CAL
  BOOK --> PAT
  MED[MedicalRecords] --> PAT
  MED --> SIG[Signatures]
  MED --> DENT[DentalChart]
  PROC[Procedures] --> SVC[Services]
  TP[TreatmentPlans] --> SVC
  TP --> DENT
  FIN[Finance] --> PROC
  FIN --> NUM[Organizations/Numbering]
  PAY[Payments] --> FIN
  FISC[Fiscal] -. events .-> PAY
  MSG[Messaging] --> PAT
  AUTO[Automation] -. events .-> APPT
  AUTO --> MSG
  DOCS[Documents] --> FILES[Files]
  REP[Reports] -. events .-> FIN
  OUT[Outbox] --> Q
  RT[Realtime] -. redis .-> OUT
```

Сплошная стрелка — синхронный вызов публичного сервиса (только «вниз», циклы запрещены). Пунктир — реакция на событие через outbox. Если модулю A нужно что-то от модуля B, а B уже зависит от A, — это событие, а не вызов.

### 3.3. Принуждение границ

```js
// packages/config/eslint/boundaries.js (фрагмент; eslint-plugin-boundaries)
export default {
  settings: {
    'boundaries/elements': [
      { type: 'core', pattern: 'apps/api/src/core/**' },
      { type: 'module-public', pattern: 'apps/api/src/modules/*/public/**', capture: ['module'] },
      { type: 'module-private', pattern: 'apps/api/src/modules/*/**', capture: ['module'] },
    ],
  },
  rules: {
    'boundaries/element-types': ['error', {
      default: 'disallow',
      rules: [
        { from: 'module-private', allow: ['core', 'module-public', ['module-private', { module: '${from.module}' }]] },
        { from: 'module-public', allow: ['core', ['module-private', { module: '${from.module}' }]] },
      ],
    }],
  },
};
```

Дополнительно архитектурный тест (`test/architecture.spec.ts`, dependency-cruiser) проверяет: нет циклов между модулями; Prisma-модели таблицы вызываются только из `infrastructure/` модуля-владельца (по таблице владения §3.1, сгенерированной в `owned-tables.json`).

### 3.4. Межмодульное чтение

| Ситуация | Решение |
|---|---|
| Нужна сущность другого модуля по id (врач для записи) | Публичный сервис владельца: `EmployeesPublicService.get(id)` |
| Список с данными нескольких модулей (календарь: запись + пациент + врач + предупреждения) | Query-сервис в модуле-потребителе с явным SQL-представлением, помеченный `@CrossModuleRead(['patients','employees'])`, только SELECT; ревью архитектором обязательно |
| Отчёты | Только схема `reporting` (агрегаты), наполняется по событиям |
| Реакция на изменение в чужом модуле | Подписка на доменное событие (`@OnDomainEvent`) |

---

## 4. Слои

```mermaid
flowchart TB
  C[Controller / Gateway / Processor<br/>транспорт, DTO, guards] --> A[Application service<br/>use case, транзакция, права на объект, события]
  A --> D[Domain<br/>агрегаты, инварианты, машины состояний — чистый TS]
  A --> R[Repository<br/>Prisma через TenantTx, маппинг, ошибки PG]
  A --> P[Public services других модулей]
  A --> O[OutboxService.append]
  R --> DB[(PostgreSQL 18<br/>RLS, EXCLUDE, триггеры)]
```

| Слой | Можно | Нельзя |
|---|---|---|
| Controller | Валидация DTO (Zod), извлечение `If-Match`, вызов одного application-сервиса, маппинг в response-схему | Бизнес-логика, Prisma, вызов нескольких сервисов |
| Application | Открывать транзакцию (если нет из интерсептора), проверять объектные права (`own`-scope), вызывать домен, репозитории, публичные сервисы, писать outbox и аудит | Внешние HTTP-вызовы внутри транзакции, прямой SQL |
| Domain | Чистые функции и классы, исключения `DomainError` | Импорт `@nestjs/*`, `@prisma/*`, даты «сейчас» без `Clock` |
| Repository | Prisma/SQL, маппинг row ↔ domain, перевод ошибок PG в доменные | Решения бизнес-логики |

### 4.1. Пример полного вертикального среза: создание записи на приём

**Контракт** (`packages/contracts/src/appointments/create-appointment.ts`):

```ts
import { z } from 'zod';
import { Uuid, IsoDateTime, Money } from '../common';

export const CreateAppointmentBody = z.object({
  branch_id: Uuid,
  patient_id: Uuid.nullable(),
  doctor_id: Uuid.nullable(),
  assistant_id: Uuid.nullable().optional(),
  chair_id: Uuid.nullable().optional(),
  type: z.enum(['visit', 'block']).default('visit'),
  start: IsoDateTime,
  end: IsoDateTime,
  comment: z.string().max(2000).optional(),
  title: z.string().max(200).optional(),
  treatment_plan_id: Uuid.optional(),
  services: z.array(z.object({
    service_id: Uuid,
    tooth_numbers: z.array(z.number().int()).max(32).optional(),
    quantity: z.number().int().min(1).max(99).default(1),
    treatment_plan_item_id: Uuid.optional(),
  })).max(30).default([]),
  override_schedule: z.boolean().default(false),
}).superRefine((v, ctx) => {
  if (v.type === 'visit' && !v.patient_id) ctx.addIssue({ code: 'custom', path: ['patient_id'], message: 'required_for_visit' });
  if (new Date(v.end) <= new Date(v.start)) ctx.addIssue({ code: 'custom', path: ['end'], message: 'end_before_start' });
});
export type CreateAppointmentBody = z.infer<typeof CreateAppointmentBody>;
```

**Контроллер:**

```ts
// modules/appointments/api/appointments.controller.ts
@Controller({ path: 'appointments', version: '1' })
export class AppointmentsController {
  constructor(private readonly createAppointment: CreateAppointmentService) {}

  @Post()
  @RequirePermission('appointments.appointment.create')
  @Idempotent({ required: true })                 // api-specification §1.9
  @Audit('appointment.created')
  @ZodResponse(AppointmentResponse, 201)
  async create(@Body() body: CreateAppointmentDto) {
    return this.createAppointment.execute(body);
  }
}
```

**Application-сервис:**

```ts
// modules/appointments/application/create-appointment.service.ts
@Injectable()
export class CreateAppointmentService {
  constructor(
    private readonly ctx: TenantContext,
    private readonly repo: AppointmentsRepository,
    private readonly scope: ScopeResolver,
    private readonly patients: PatientsPublicService,
    private readonly schedule: ScheduleService,
    private readonly branches: BranchesPublicService,
    private readonly outbox: OutboxService,
    private readonly clock: Clock,
  ) {}

  async execute(input: CreateAppointmentBody): Promise<AppointmentView> {
    // 1. Филиал доступен членству (scope branch) — иначе 403 с details.scope
    await this.scope.assertBranchAccess('appointments.appointment.create', input.branch_id);
    // 2. Scope own: врач может создавать запись только к себе
    await this.scope.assertOwnIfRequired('appointments.appointment.create', { doctorId: input.doctor_id });

    if (input.patient_id) await this.patients.assertExists(input.patient_id); // 404, если чужой/архивный/слитый
    const period = Period.of(input.start, input.end);

    // 3. Рабочее время врача: вне смены — только с правом override_conflict
    if (input.doctor_id && !(await this.schedule.isWorking(input.doctor_id, period))) {
      if (!input.override_schedule) throw new OutsideScheduleError(input.doctor_id, period);
      await this.scope.assertPermission('appointments.override_conflict', input.branch_id);
    }

    // 4. Домен: инварианты (длительность 5 мин – 12 ч, не в прошлом > 24 ч для admin и т.п.)
    const appointment = Appointment.create({ ...input, period, source: this.ctx.isDoctor ? 'doctor' : 'admin' }, this.clock);

    // 5. Вставка; пересечение ловит EXCLUDE в БД → AppointmentConflictError (§8.3)
    const saved = await this.repo.insert(appointment);

    // 6. Событие в той же транзакции (TransactionInterceptor открыл её до контроллера)
    await this.outbox.append(appointmentEvents.created(saved, { branchId: saved.branchId }));
    return AppointmentMapper.toView(saved, await this.branches.timezoneOf(saved.branchId));
  }
}
```

**Домен** (фрагмент машины состояний):

```ts
// modules/appointments/domain/appointment-status.ts
export const APPOINTMENT_TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  scheduled:   ['confirmed', 'arrived', 'cancelled', 'no_show', 'rescheduled'],
  confirmed:   ['arrived', 'cancelled', 'no_show', 'rescheduled', 'scheduled'],
  arrived:     ['in_progress', 'cancelled', 'no_show'],
  in_progress: ['completed'],
  completed:   [],               // правка завершённого — только через медзапись/процедуры
  no_show:     ['scheduled'],    // «пациент всё-таки пришёл» в тот же день; иначе новая запись
  cancelled:   [],
  rescheduled: [],
} as const;

export function assertTransition(from: AppointmentStatus, to: AppointmentStatus): void {
  if (!APPOINTMENT_TRANSITIONS[from].includes(to)) {
    throw new StateConflictError('appointment', from, to, APPOINTMENT_TRANSITIONS[from]);
  }
}
```

---

## 5. Жизненный цикл HTTP-запроса

### 5.1. Последовательность

```mermaid
sequenceDiagram
  autonumber
  participant C as Клиент (SPA)
  participant MW as Middleware<br/>(request-id, pino-http, helmet, body-limit)
  participant G as Guards
  participant I as Interceptors
  participant H as Controller → Service
  participant DB as PostgreSQL (через PgBouncer)
  C->>MW: POST /api/v1/appointments + Bearer + Idempotency-Key + X-Branch-Id
  MW->>G: req.id = req_01J…
  Note over G: 1 ThrottlerGuard → 2 AuthGuard (JWT EdDSA) →<br/>3 TenantContextGuard (CLS: org, mid, branch) →<br/>4 PermissionGuard → 5 FeatureGuard → 6 SubscriptionActiveGuard
  G->>I: OK
  Note over I: 1 TelemetryInterceptor → 2 AuditInterceptor →<br/>3 IdempotencyInterceptor → 4 TransactionInterceptor
  I->>DB: BEGIN; SELECT set_config('app.organization_id', $org, true), set_config('app.membership_id', $mid, true)
  I->>H: handler()
  H->>DB: INSERT appointments … (RLS WITH CHECK + EXCLUDE)
  H->>DB: INSERT outbox_events …
  I->>DB: INSERT idempotency_keys (response) ; COMMIT
  I-->>C: 201 + ETag "v1"
  Note over I: AuditInterceptor пишет audit_logs в той же транзакции (до COMMIT)
```

### 5.2. Порядок регистрации

Порядок guards в Nest определяется порядком `APP_GUARD`-провайдеров; интерсепторы `APP_INTERCEPTOR` выполняются «снаружи внутрь» в порядке регистрации.

```ts
// app.module.ts (фрагмент)
@Module({
  imports: [CoreModule, ClsModule.forRoot(clsOptions), /* ...бизнес-модули */],
  providers: [
    { provide: APP_GUARD, useClass: RateLimitGuard },          // 1 throttler (Redis sliding window)
    { provide: APP_GUARD, useClass: AuthGuard },               // 2 JWT; @Public() пропускает
    { provide: APP_GUARD, useClass: TenantContextGuard },      // 3 CLS: org/mid/branch
    { provide: APP_GUARD, useClass: PermissionGuard },         // 4 @RequirePermission
    { provide: APP_GUARD, useClass: FeatureGuard },            // 5 @RequireFeature
    { provide: APP_GUARD, useClass: SubscriptionActiveGuard }, // 6 запись запрещена при suspended
    { provide: APP_INTERCEPTOR, useClass: TelemetryInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TransactionInterceptor },
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
export class AppModule {}
```

> Почему throttler первый: дешёвый отказ до криптографии JWT; для анонимных маршрутов (`/auth/login`, `/public/v1/booking`) ключ лимита — IP/email/телефон, для аутентифицированных лимит пользователя и организации проверяется повторно в `TenantContextGuard` после разбора токена (вторая ступень того же `RateLimitService`).

### 5.3. Контекст запроса (nestjs-cls)

```ts
// core/cls/request-context.ts
export interface RequestStore extends ClsStore {
  requestId: string;
  userId?: string;
  sessionId?: string;
  organizationId?: string;
  membershipId?: string;
  branchId?: string;           // из X-Branch-Id, проверенный на доступность
  actorType: 'user' | 'system' | 'support' | 'api_key' | 'patient' | 'platform_admin';
  impersonatedBy?: string;     // поддержка при открытом гранте (DMP-07)
  supportGrantId?: string;
  locale: 'ru' | 'kk' | 'en';
  tx?: Prisma.TransactionClient; // текущая транзакция (TransactionInterceptor / TenantTx.run)
  ip?: string;
  userAgent?: string;
}

export const clsOptions: ClsModuleOptions = {
  global: true,
  middleware: {
    mount: true,
    generateId: true,
    idGenerator: (req: Request) => (req.headers['x-request-id'] as string) ?? `req_${ulid()}`,
    setup: (cls, req: Request) => {
      cls.set('actorType', 'user');
      cls.set('locale', negotiateLocale(req.headers['accept-language']));
      cls.set('ip', req.ip);
      cls.set('userAgent', req.headers['user-agent']);
    },
  },
};
```

### 5.4. Guards

```ts
// core/security/auth.guard.ts
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtVerifier, private readonly cls: ClsService<RequestStore>,
              private readonly reflector: Reflector, private readonly sessions: SessionCache) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
    const req = ctx.switchToHttp().getRequest<Request>();
    const token = extractBearer(req);
    if (!token) throw new UnauthenticatedError();
    const claims = await this.jwt.verify(token);         // jose, EdDSA, iss/aud/exp, clockTolerance 30s
    if (await this.sessions.isRevoked(claims.sid)) throw new UnauthenticatedError('session_revoked'); // Redis set, TTL 15 мин
    this.cls.set('userId', claims.sub);
    this.cls.set('sessionId', claims.sid);
    this.cls.set('organizationId', claims.org);
    this.cls.set('membershipId', claims.mid);
    if (claims.imp) { this.cls.set('actorType', 'support'); this.cls.set('impersonatedBy', claims.imp); this.cls.set('supportGrantId', claims.sgr); }
    if (this.reflector.get<boolean>(REQUIRES_MFA, ctx.getHandler()) && !claims.amr.includes('mfa')) throw new MfaRequiredError();
    return true;
  }
}
```

```ts
// modules/tenants/tenant-context.guard.ts
@Injectable()
export class TenantContextGuard implements CanActivate {
  constructor(private readonly cls: ClsService<RequestStore>, private readonly memberships: MembershipCache,
              private readonly rate: RateLimitService, private readonly reflector: Reflector) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(SKIP_TENANT, [ctx.getHandler(), ctx.getClass()])) return true; // /auth/*, /me/organizations
    const req = ctx.switchToHttp().getRequest<Request>();
    const orgId = this.cls.get('organizationId');
    const mid = this.cls.get('membershipId');
    if (!orgId || !mid) throw new UnauthenticatedError('no_tenant_context');

    // Членство активно и организация не удалена (кэш Redis `mship:{mid}` 60 с, инвалидация membership.changed)
    const m = await this.memberships.get(mid);
    if (!m || m.organizationId !== orgId || m.status !== 'active' || m.orgStatus === 'deleted') {
      throw new UnauthenticatedError('membership_inactive');
    }
    await this.rate.consume(`u:${this.cls.get('userId')}`, 600, 60);   // api-specification §1.10
    await this.rate.consume(`o:${orgId}`, m.orgRateLimitPerMin ?? 3000, 60); // DMP-25 overrides

    const branchHeader = req.headers['x-branch-id'];
    if (typeof branchHeader === 'string') {
      if (!isUuid(branchHeader) || !m.canAccessBranch(branchHeader)) throw new ForbiddenBranchError(branchHeader);
      this.cls.set('branchId', branchHeader);
    }
    return true;
  }
}
```

```ts
// modules/permissions/permission.guard.ts
export const RequirePermission = (code: PermissionCode, opts: { scopeFrom?: 'branch_header' | 'body.branch_id' | 'none' } = {}) =>
  applyDecorators(SetMetadata(PERMISSION_META, { code, ...opts }), ApiExtension('x-permission', code));

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly evaluator: PermissionEvaluator, private readonly cls: ClsService<RequestStore>,
              private readonly reflector: Reflector, private readonly audit: AuditWriter) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const meta = this.reflector.get<PermissionMeta | undefined>(PERMISSION_META, ctx.getHandler());
    if (!meta) {
      if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()])) return true;
      if (this.reflector.get<boolean>(AUTHENTICATED_ONLY, ctx.getHandler())) return true;
      throw new Error(`Route without @RequirePermission: ${ctx.getClass().name}.${ctx.getHandler().name}`); // fail-closed на старте (тест §17.4)
    }
    const grant = await this.evaluator.effective(this.cls.get('membershipId')!, meta.code); // { scope } | null
    if (!grant) {
      await this.audit.writeDetached({ action: 'access.denied', changes: { permission: meta.code } });
      throw new ForbiddenError(meta.code);
    }
    // Scope (own/branch/org) сохраняется в CLS — сервисы и репозитории строят фильтры через ScopeResolver
    this.cls.set(`perm:${meta.code}` as any, grant.scope);
    return true;
  }
}
```

`PermissionEvaluator.effective()` читает `perm:{membership_id}` из Redis (TTL 10 мин), при промахе — SQL-объединение `membership_roles → role_permissions` с max scope (`org > branch > own`). Инвалидация — по событию `rbac.changed`/`membership.changed` (обработчик удаляет ключи и шлёт WS `rbac.changed` в `org:{org}:broadcast`, чтобы SPA перезагрузил права).

```ts
// modules/subscriptions/feature.guard.ts
export const RequireFeature = (feature: FeatureCode) =>
  applyDecorators(SetMetadata(FEATURE_META, feature), ApiExtension('x-feature', feature));

@Injectable()
export class FeatureGuard implements CanActivate {
  constructor(private readonly entitlements: EntitlementsService, private readonly reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext) {
    const feature = this.reflector.getAllAndOverride<FeatureCode>(FEATURE_META, [ctx.getHandler(), ctx.getClass()]);
    if (!feature) return true;
    if (!(await this.entitlements.has(feature))) throw new FeatureNotInPlanError(feature, await this.entitlements.minPlanFor(feature));
    return true;
  }
}

// SubscriptionActiveGuard: organizations.status IN ('suspended','cancelled') → разрешены только GET и
// маршруты с @AllowWhenSuspended() (экспорт, оплата подписки, выход) — иначе 403 SUBSCRIPTION_INACTIVE.
```

### 5.5. Интерсепторы

**TransactionInterceptor** — одна транзакция на запрос, в которой выставлен контекст RLS. Для GET — `READ ONLY`.

```ts
// core/http/transaction.interceptor.ts
@Injectable()
export class TransactionInterceptor implements NestInterceptor {
  constructor(private readonly tenantTx: TenantTx, private readonly cls: ClsService<RequestStore>, private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (this.reflector.get<boolean>(NO_TRANSACTION, ctx.getHandler())) return next.handle(); // стриминг, presign, healthchecks
    const orgId = this.cls.get('organizationId');
    if (!orgId) return next.handle();               // /auth/* — свой явный контекст в сервисе
    const req = ctx.switchToHttp().getRequest<Request>();
    const readOnly = req.method === 'GET' || req.method === 'HEAD';
    return from(this.tenantTx.run(orgId, () => lastValueFrom(next.handle(), { defaultValue: undefined }), { readOnly }));
  }
}
```

Правила транзакции запроса: `maxWait` 2 с (ожидание соединения), `timeout` 10 с (для отчётов — 30 с через `@TxTimeout(30_000)`), изоляция `READ COMMITTED`; операции, требующие строгой сериализации (распределение оплаты), используют `SELECT … FOR UPDATE` внутри неё. Никаких внешних HTTP-вызовов внутри (линтер-правило `no-external-call-in-tx`: запрет импорта `HttpService`/SDK провайдеров в `application/` вне `*.after-commit.ts`).

**IdempotencyInterceptor** (api-specification §1.9):

```ts
// modules/idempotency/idempotency.interceptor.ts
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly store: IdempotencyStore, private readonly cls: ClsService<RequestStore>, private readonly reflector: Reflector) {}

  async intercept(ctx: ExecutionContext, next: CallHandler) {
    const meta = this.reflector.get<{ required: boolean } | undefined>(IDEMPOTENT_META, ctx.getHandler());
    const req = ctx.switchToHttp().getRequest<Request>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const key = req.headers['idempotency-key'] as string | undefined;
    if (!key) { if (meta?.required) throw new ValidationError([{ field: 'Idempotency-Key', code: 'required' }]); return next.handle(); }
    if (!isUuid(key)) throw new ValidationError([{ field: 'Idempotency-Key', code: 'invalid_uuid' }]);

    const scopeOrg = this.cls.get('organizationId') ?? req.params.org_slug; // публичная запись: org из slug
    const requestHash = sha256(canonicalJson({ m: req.method, p: req.route.path, b: req.body }));

    // 1) Redis-«замок» на время обработки: SET NX EX 30
    const lock = await this.store.acquire(scopeOrg, key);
    if (!lock) throw new RequestInProgressError(); // 409 REQUEST_IN_PROGRESS + Retry-After: 1

    // 2) Был ли уже ответ (таблица idempotency_keys, вне транзакции запроса — отдельное соединение)
    const saved = await this.store.find(scopeOrg, key);
    if (saved) {
      await lock.release();
      if (!timingSafeEqual(saved.requestHash, requestHash)) throw new IdempotencyKeyReusedError();
      res.status(saved.responseStatus).setHeader('Idempotent-Replayed', 'true');
      return of(saved.responseBody);
    }
    // 3) Выполнить; ответ сохранить В ТОЙ ЖЕ транзакции, что и бизнес-изменение (TransactionInterceptor внутри)
    return next.handle().pipe(
      mergeMap(async (body) => { await this.store.saveInCurrentTx({ scopeOrg, key, requestHash, status: res.statusCode, body }); return body; }),
      finalize(() => void lock.release()),
    );
  }
}
```

Так как `TransactionInterceptor` зарегистрирован **после** `IdempotencyInterceptor`, он находится «внутри»: `saveInCurrentTx` выполняется до COMMIT (вызывается в `mergeMap` внутри `next.handle()` уровня Idempotency, но tx ещё открыта, потому что Transaction-интерсептор завершает транзакцию, когда его Observable завершится — поэтому сохранение делается в самом сервисе через хук `cls.get('afterHandler')`). Реализация: `TransactionInterceptor` перед COMMIT вызывает зарегистрированные в CLS `beforeCommit`-колбэки; `IdempotencyInterceptor` регистрирует колбэк сохранения ответа. Если COMMIT упал — ключ не сохранён, повтор безопасен.

**AuditInterceptor** — пишет `audit.audit_logs` для маршрутов с `@Audit(action)` в той же транзакции через `beforeCommit`. Изменения (`changes`) формирует сервис через `AuditContext.recordChange(entity, before, after)`; чувствительные поля маскируются по списку из контрактов (`iin`, `config_encrypted`, `password_hash` …). Чтение медданных (`@AuditRead('medical_record.viewed')`) пишется даже для GET (READ ONLY транзакция → запись аудита идёт через отдельное соединение `AuditWriter.writeDetached`, т.к. в read-only транзакции INSERT невозможен).

---

## 6. Аутентификация (кратко, детали — PRD AUTH и data-protection.md)

| Аспект | Реализация |
|---|---|
| Пароли | `@node-rs/argon2`, argon2id `m=19456, t=2, p=1` (минимум из database-design §3.1), пересчёт при входе, если параметры устарели |
| JWT | `jose`, EdDSA Ed25519, `kid` в заголовке, ротация ключей: два активных ключа, публичные — `/.well-known/jwks.json` (внутренний), TTL 15 мин |
| Refresh | 256 бит `crypto.randomBytes(32)`, в БД — SHA-256 (`refresh_tokens.token_hash`), ротация в транзакции `SELECT … FOR UPDATE` строки токена; повтор (`used_at IS NOT NULL`) → `auth_sessions.revoked_at`, `revoke_reason='reuse_detected'`, `auth_events.token_reuse_detected`, Redis `revoked:sid:{sid}` |
| MFA | TOTP (`otplib`), окно ±1 шаг, `last_used_step` против повтора; секрет — AES-256-GCM |
| Перебор | `RateLimitService` (Redis, скользящее окно) + `users.failed_login_count`/`locked_until` |
| Вход до выбора организации | `users` без RLS; список членств — через `SECURITY DEFINER` функцию `app_private.user_memberships(user_id)` (DMP-38), т.к. контекста арендатора ещё нет |
| Поддержка | Токен с claim `imp` (id сотрудника платформы) и `sgr` (id гранта) выдаётся только при активном `support_access_grants` (DMP-07); каждое действие — `audit_logs.impersonated_by` |

---

## 7. Prisma 7 + RLS

### 7.1. Почему так (D-003)

Prisma 7 даёт типобезопасный клиент и миграции, но **не умеет** RLS-политики, `EXCLUDE`, триггеры, партиции, генерируемые колонки с функциями, частичные уникальные индексы с выражениями. Поэтому: `schema.prisma` описывает модели для клиента, а DDL пишется **вручную** в `migration.sql` (Prisma migrate применяет его как есть). CI-проверка: `prisma migrate diff --from-migrations --to-schema` должен быть пустым для того, что Prisma понимает; расхождения в «непонятных» объектах фиксирует SQL-тест `test/schema/rls-coverage.spec.ts`.

### 7.2. Конфигурация

```ts
// apps/api/prisma.config.ts
import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: env('DATABASE_MIGRATION_URL') },   // роль tisi_owner, прямое соединение (не PgBouncer)
});
```

```prisma
// apps/api/prisma/schema.prisma (фрагмент)
generator client {
  provider        = "prisma-client"            // новый генератор Prisma 7 (ESM, без node_modules/.prisma)
  output          = "../src/generated/prisma"
  previewFeatures = []
}

datasource db {
  provider = "postgresql"
  schemas  = ["public", "platform", "audit", "reporting"]
}

model Appointment {
  id                  String    @id @default(dbgenerated("uuidv7()")) @db.Uuid
  organizationId      String    @map("organization_id") @db.Uuid
  branchId            String    @map("branch_id") @db.Uuid
  patientId           String?   @map("patient_id") @db.Uuid
  doctorId            String?   @map("doctor_id") @db.Uuid
  chairId             String?   @map("chair_id") @db.Uuid
  type                String
  period              Unsupported("tstzrange")
  status              String
  isActive            Boolean?  @map("is_active") // GENERATED ALWAYS — только чтение
  version             Int       @default(1)
  // ...
  @@unique([organizationId, id])
  @@map("appointments")
  @@schema("public")
}
```

> `tstzrange` — `Unsupported` в Prisma: запись и чтение `period` идут через `$queryRaw`/`$executeRaw` в репозитории (типизированные `TypedSQL`-файлы `prisma/sql/*.sql`), остальные поля — обычным клиентом. Это осознанная цена (см. ADR в system-architecture.md).

### 7.3. Клиент и пул

```ts
// core/database/prisma.service.ts
import { PrismaClient } from '../../generated/prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(config: AppConfig) {
    const adapter = new PrismaPg({
      connectionString: config.database.url,         // через PgBouncer (transaction mode), роль tisi_app / tisi_worker
      max: config.database.poolMax,                  // api: 10 на под, worker: 15 на под
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 2_000,
      statement_timeout: 15_000,                     // защита от «тяжёлых» запросов (noisy neighbor)
      application_name: `tisi-${config.processRole}`,
    });
    super({ adapter, log: [{ emit: 'event', level: 'warn' }, { emit: 'event', level: 'error' }] });
  }
  async onModuleInit() { await this.$connect(); }
  async onModuleDestroy() { await this.$disconnect(); }
}
```

### 7.4. `TenantTx` — транзакция с контекстом арендатора

```ts
// modules/tenants/tenant-tx.ts
export type Tx = Prisma.TransactionClient;

@Injectable()
export class TenantTx {
  constructor(private readonly prisma: PrismaService, private readonly cls: ClsService<RequestStore>) {}

  /** Текущая транзакция; вне её доступ к арендным таблицам запрещён (fail-closed). */
  get db(): Tx {
    const tx = this.cls.get('tx');
    if (!tx) throw new Error('TenantTx.db used outside of tenant transaction');
    return tx;
  }

  async run<T>(organizationId: string, fn: (tx: Tx) => Promise<T>, opts: { readOnly?: boolean; timeoutMs?: number } = {}): Promise<T> {
    if (!isUuid(organizationId)) throw new Error('invalid organization id');
    const existing = this.cls.get('tx');
    if (existing) {                                   // вложенный вызов — используем ту же транзакцию
      if (this.cls.get('organizationId') !== organizationId) throw new Error('tenant switch inside transaction');
      return fn(existing);
    }
    const beforeCommit: Array<() => Promise<void>> = [];
    return this.prisma.$transaction(async (tx) => {
      if (opts.readOnly) await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      // ТОЛЬКО transaction-local (третий аргумент true) — обязательно при PgBouncer transaction mode
      await tx.$executeRaw`
        SELECT set_config('app.organization_id', ${organizationId}, true),
               set_config('app.membership_id', ${this.cls.get('membershipId') ?? ''}, true),
               set_config('app.request_id', ${this.cls.get('requestId') ?? ''}, true)`;
      return this.cls.runWith({ ...this.cls.get(), organizationId, tx, beforeCommit } as RequestStore, async () => {
        const result = await fn(tx);
        for (const cb of beforeCommit) await cb();   // idempotency, audit
        return result;
      });
    }, { maxWait: 2_000, timeout: opts.timeoutMs ?? 10_000, isolationLevel: 'ReadCommitted' });
  }
}
```

`app.membership_id` и `app.request_id` используются триггерами (`created_by`/`updated_by` по `users`, корреляция в `appointment_status_history`), а не политиками RLS.

### 7.5. Prisma-расширение «tenant scope» (второй контур после RLS)

RLS — гарантия на уровне БД. Расширение — защита на уровне приложения и удобство: подставляет `organization_id` в `create` и `where`, а в dev/test **падает**, если запрос к арендной модели идёт мимо транзакции `TenantTx`.

```ts
// core/database/tenant-scope.extension.ts
import { Prisma } from '../../generated/prisma/client';
import { TENANT_MODELS } from './tenant-models.generated'; // из owned-tables.json: модели с organization_id

export const tenantScope = (getOrgId: () => string | undefined, strict: boolean) =>
  Prisma.defineExtension({
    name: 'tenant-scope',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          if (!TENANT_MODELS.has(model)) return query(args);
          const orgId = getOrgId();
          if (!orgId) {
            if (strict) throw new Error(`Tenant model ${model}.${operation} without tenant context`);
            return query(args); // в prod RLS всё равно вернёт 0 строк (fail-closed)
          }
          const a = args as any;
          switch (operation) {
            case 'create':
              a.data = { ...a.data, organizationId: orgId }; break;
            case 'createMany': case 'createManyAndReturn':
              a.data = (Array.isArray(a.data) ? a.data : [a.data]).map((d: any) => ({ ...d, organizationId: orgId })); break;
            case 'upsert':
              a.create = { ...a.create, organizationId: orgId };
              a.where = { ...a.where, organizationId: orgId }; break;
            case 'findUnique': case 'findUniqueOrThrow':
              // findUnique требует уникальный ключ; используем составной @@unique([organizationId, id])
              if (a.where?.id && !a.where.organizationId_id) a.where = { organizationId_id: { organizationId: orgId, id: a.where.id } };
              break;
            default:
              if ('where' in a || ['findMany', 'findFirst', 'findFirstOrThrow', 'count', 'aggregate', 'groupBy', 'updateMany', 'deleteMany', 'update', 'delete'].includes(operation)) {
                a.where = { AND: [a.where ?? {}, { organizationId: orgId }] };
              }
          }
          return query(a);
        },
      },
    },
  });

// core/database/database.module.ts
export const TX_CLIENT_FACTORY = {
  provide: PrismaService,
  inject: [AppConfig, ClsService],
  useFactory: (config: AppConfig, cls: ClsService<RequestStore>) =>
    new PrismaService(config).$extends(tenantScope(() => cls.get('organizationId'), config.env !== 'production')),
};
```

> Для `update`/`delete` по уникальному ключу Prisma требует `WhereUniqueInput`; составной ключ `organizationId_id` закрывает это без смены сигнатур в репозиториях. Модели без `organization_id` (`users`, `platform.*`) расширение не трогает.

### 7.6. PgBouncer (transaction mode) — ограничения и правила

| Ограничение | Правило в коде |
|---|---|
| Сессионное состояние не переживает транзакцию; соединение получает другой клиент | Только `set_config(..., true)` / `SET LOCAL` внутри транзакции. Запрещены `SET` без `LOCAL`, временные таблицы вне транзакции, `session_replication_role` |
| Сессионные advisory locks (`pg_advisory_lock`, `pg_try_advisory_lock`) бессмысленны | Лидерство `OutboxRelay` и задачи, требующие сессионного лока, используют **прямое соединение** `DATABASE_DIRECT_URL` (отдельный `pg.Client`); внутри транзакций — `pg_advisory_xact_lock` (работает) |
| `LISTEN` не работает через transaction pooling | `LISTEN outbox_new` — только на прямом соединении relay. `NOTIFY` (через триггер) работает, т.к. транзакционный |
| Подготовленные выражения | PgBouncer ≥ 1.21 с `max_prepared_statements = 200`; node-postgres по умолчанию использует безымянные выражения — совместимо. Именованные `PREPARE` в коде запрещены |
| Длинные транзакции держат серверное соединение | `timeout` 10 с у интерактивной транзакции; `idle_in_transaction_session_timeout = 15s` у роли `tisi_app`; `statement_timeout = 15s` (отчёты — отдельная роль/пул с 60 с) |
| Миграции | Через прямое соединение роли `tisi_owner` (`DATABASE_MIGRATION_URL`), никогда через PgBouncer |

Размер пулов (MVP, одна ВМ БД 8 vCPU): PgBouncer `default_pool_size = 40` на пару (db, user) для `tisi_app`, 20 для `tisi_worker`, `max_client_conn = 2000`. Под `api` × 3 по 10 клиентских соединений, `worker` × 2 по 15.

### 7.7. Миграция: шаблон арендной таблицы

```sql
-- prisma/migrations/20261206_0003_appointments/migration.sql (фрагмент)
CREATE TABLE appointments (
  id               uuid PRIMARY KEY DEFAULT uuidv7(),
  organization_id  uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  branch_id        uuid NOT NULL,
  patient_id       uuid NULL,
  doctor_id        uuid NULL,
  chair_id         uuid NULL,
  type             text NOT NULL CHECK (type IN ('visit','block','online_request_hold')),
  period           tstzrange NOT NULL,
  status           text NOT NULL CHECK (status IN ('scheduled','confirmed','arrived','in_progress','completed','no_show','cancelled','rescheduled')),
  is_active        boolean GENERATED ALWAYS AS (status NOT IN ('cancelled','rescheduled','no_show')) STORED,
  doctor_overlap_allowed boolean NOT NULL DEFAULT false,              -- DMP-13
  -- ... остальные поля database-design §8.1
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid NULL REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(), updated_by uuid NULL REFERENCES users(id),
  version integer NOT NULL DEFAULT 1,
  CONSTRAINT ux_appointments__org_id UNIQUE (organization_id, id),
  CONSTRAINT fk_appointments__branch  FOREIGN KEY (organization_id, branch_id)  REFERENCES branches  (organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_appointments__patient FOREIGN KEY (organization_id, patient_id) REFERENCES patients  (organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_appointments__doctor  FOREIGN KEY (organization_id, doctor_id)  REFERENCES employees (organization_id, id) ON DELETE RESTRICT,
  CONSTRAINT ck_appointments__period CHECK (NOT isempty(period) AND upper(period) - lower(period) BETWEEN interval '5 min' AND interval '12 hours')
);

ALTER TABLE appointments ADD CONSTRAINT ex_appointments__doctor_overlap
  EXCLUDE USING gist (organization_id WITH =, doctor_id WITH =, period WITH &&)
  WHERE (is_active AND doctor_id IS NOT NULL AND NOT doctor_overlap_allowed);
ALTER TABLE appointments ADD CONSTRAINT ex_appointments__chair_overlap
  EXCLUDE USING gist (organization_id WITH =, chair_id WITH =, period WITH &&)
  WHERE (is_active AND chair_id IS NOT NULL);
ALTER TABLE appointments ADD CONSTRAINT ex_appointments__patient_overlap
  EXCLUDE USING gist (organization_id WITH =, patient_id WITH =, period WITH &&)
  WHERE (is_active AND patient_id IS NOT NULL AND type = 'visit');

CREATE TRIGGER trg_appointments_updated BEFORE UPDATE ON appointments FOR EACH ROW EXECUTE FUNCTION set_updated_at_and_version();
CREATE TRIGGER trg_appointments_history AFTER INSERT OR UPDATE OF status, period, doctor_id, chair_id ON appointments
  FOR EACH ROW EXECUTE FUNCTION write_appointment_status_history();

ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON appointments
  USING (organization_id = current_setting('app.organization_id', true)::uuid)
  WITH CHECK (organization_id = current_setting('app.organization_id', true)::uuid);
GRANT SELECT, INSERT, UPDATE ON appointments TO tisi_app, tisi_worker;  -- DELETE только для hold (через функцию)
```

```sql
-- Общая функция: updated_at + инкремент version (database-design §1.2)
CREATE FUNCTION set_updated_at_and_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  NEW.version    := OLD.version + 1;
  NEW.updated_by := nullif(current_setting('app.user_id', true), '')::uuid;
  RETURN NEW;
END $$;
```

### 7.8. Репозиторий: optimistic locking и `tstzrange`

```ts
// modules/appointments/infrastructure/appointments.repository.ts
@Injectable()
export class AppointmentsRepository {
  constructor(private readonly t: TenantTx, private readonly pgErrors: PgErrorMapper) {}

  async insert(a: Appointment): Promise<AppointmentRow> {
    const db = this.t.db;
    await db.$executeRawUnsafe('SAVEPOINT appt_insert');        // после ошибки транзакция «отравлена» — нужен savepoint
    try {
      const [row] = await db.$queryRaw<AppointmentRow[]>`
        INSERT INTO appointments (organization_id, branch_id, patient_id, doctor_id, assistant_id, chair_id, type, period,
                                  status, source, title, comment, treatment_plan_id, doctor_overlap_allowed, created_by)
        VALUES (current_setting('app.organization_id')::uuid, ${a.branchId}::uuid, ${a.patientId}::uuid, ${a.doctorId}::uuid,
                ${a.assistantId}::uuid, ${a.chairId}::uuid, ${a.type}, tstzrange(${a.period.start}::timestamptz, ${a.period.end}::timestamptz, '[)'),
                'scheduled', ${a.source}, ${a.title}, ${a.comment}, ${a.treatmentPlanId}::uuid, ${a.doctorOverlapAllowed},
                nullif(current_setting('app.user_id', true), '')::uuid)
        RETURNING *, lower(period) AS start_at, upper(period) AS end_at`;
      await db.$executeRawUnsafe('RELEASE SAVEPOINT appt_insert');
      return row;
    } catch (e) {
      await db.$executeRawUnsafe('ROLLBACK TO SAVEPOINT appt_insert');
      const pg = this.pgErrors.extract(e);
      if (pg?.code === '23P01') throw await this.conflictError(pg.constraint, a);
      throw e;
    }
  }

  /** UPDATE с проверкой version; 0 строк → VERSION_CONFLICT с актуальным объектом */
  async update(id: string, expectedVersion: number, patch: Partial<AppointmentPatch>): Promise<AppointmentRow> {
    const res = await this.t.db.appointment.updateMany({ where: { id, version: expectedVersion }, data: toPrismaPatch(patch) });
    if (res.count === 0) {
      const current = await this.findById(id);
      if (!current) throw new NotFoundError('appointment', id);
      throw new VersionConflictError('appointment', AppointmentMapper.toApi(current));
    }
    return (await this.findById(id))!;
  }

  private async conflictError(constraint: string | undefined, a: Appointment) {
    const resource = constraint === 'ex_appointments__doctor_overlap' ? 'doctor'
                   : constraint === 'ex_appointments__chair_overlap' ? 'chair' : 'patient';
    const column = { doctor: 'doctor_id', chair: 'chair_id', patient: 'patient_id' }[resource];
    const value = { doctor: a.doctorId, chair: a.chairId, patient: a.patientId }[resource];
    const conflicts = await this.t.db.$queryRawUnsafe<{ id: string; start_at: Date; end_at: Date }[]>(
      `SELECT id, lower(period) AS start_at, upper(period) AS end_at FROM appointments
        WHERE ${column} = $1::uuid AND is_active AND period && tstzrange($2::timestamptz, $3::timestamptz, '[)') LIMIT 5`,
      value, a.period.start, a.period.end);
    return new AppointmentConflictError(conflicts.map((c) => ({ appointment_id: c.id, resource, period: [c.start_at.toISOString(), c.end_at.toISOString()] })));
  }
}
```

---

## 8. Ошибки

### 8.1. Иерархия доменных ошибок

```ts
// core/errors/domain-error.ts
export abstract class DomainError extends Error {
  abstract readonly status: number;
  abstract readonly code: ErrorCode;              // из @tisi/contracts/errors (единый enum FE/BE)
  readonly details?: Record<string, unknown>;
  readonly fieldErrors?: FieldError[];
  constructor(message?: string, opts?: { details?: Record<string, unknown>; fieldErrors?: FieldError[]; cause?: unknown }) {
    super(message, { cause: opts?.cause });
    this.details = opts?.details; this.fieldErrors = opts?.fieldErrors;
  }
}
export class NotFoundError extends DomainError { status = 404; code = 'NOT_FOUND' as const;
  constructor(entity: string, id: string) { super(`${entity} not found`, { details: { entity } }); } } // id не раскрываем
export class ForbiddenError extends DomainError { status = 403; code = 'FORBIDDEN' as const;
  constructor(permission: string, scope?: string) { super('forbidden', { details: { required_permission: permission, scope } }); } }
export class VersionConflictError extends DomainError { status = 409; code = 'VERSION_CONFLICT' as const;
  constructor(entity: string, current: unknown) { super('version conflict', { details: { entity, current } }); } }
export class AppointmentConflictError extends DomainError { status = 409; code = 'APPOINTMENT_CONFLICT' as const;
  constructor(conflicts: unknown[]) { super('appointment conflict', { details: { conflicts } }); } }
export class StateConflictError extends DomainError { status = 409; code = 'STATE_CONFLICT' as const;
  constructor(entity: string, from: string, to: string, allowed: readonly string[]) { super('invalid transition', { details: { entity, from, to, allowed } }); } }
export class BusinessRuleError extends DomainError { status = 422; code = 'BUSINESS_RULE_VIOLATION' as const;
  constructor(rule: BusinessRule, details: Record<string, unknown> = {}) { super(rule, { details: { rule, ...details } }); } }
export class FeatureNotInPlanError extends DomainError { status = 403; code = 'FEATURE_NOT_IN_PLAN' as const;
  constructor(feature: string, requiredPlan: string) { super('feature not in plan', { details: { feature, required_plan: requiredPlan } }); } }
// ... ValidationError(422), UnauthenticatedError(401), MfaRequiredError(401), LockedError(423), RateLimitedError(429),
//     IdempotencyKeyReusedError(409), RequestInProgressError(409), SubscriptionInactiveError(403)
```

### 8.2. Маппинг ошибок PostgreSQL

Prisma 7 с driver adapter оборачивает ошибки драйвера; исходный SQLSTATE достаётся из цепочки `cause`/`meta`. Маппер не полагается на конкретный класс, а ищет `code`/`originalCode` в цепочке (структура проверяется интеграционным тестом на каждый апгрейд Prisma).

```ts
// core/database/pg-error.mapper.ts
export interface PgErrorInfo { code: string; constraint?: string; table?: string; detail?: string; message?: string }

@Injectable()
export class PgErrorMapper {
  extract(e: unknown): PgErrorInfo | null {
    for (let cur: any = e, depth = 0; cur && depth < 6; cur = cur.cause ?? cur.meta?.driverAdapterError?.cause, depth++) {
      const code = cur.originalCode ?? cur.code ?? cur.meta?.code;
      if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) {
        return { code, constraint: cur.constraint ?? cur.meta?.constraint ?? parseConstraint(cur.message), table: cur.table, detail: cur.detail, message: cur.originalMessage ?? cur.message };
      }
    }
    return null;
  }

  toDomain(e: unknown): DomainError | null {
    const pg = this.extract(e);
    if (!pg) return null;
    switch (pg.code) {
      case '23P01': return new AppointmentConflictError([]);                     // детали дополняет репозиторий
      case '23505': return UNIQUE_RULES[pg.constraint ?? ''] ?? new BusinessRuleError('UNIQUE_VIOLATION', { constraint: pg.constraint });
      case '23503': return new BusinessRuleError('REFERENCED_ENTITY_MISSING', { constraint: pg.constraint }); // составной FK: чужая орг → как 404
      case '23514': return new BusinessRuleError(CHECK_RULES[pg.constraint ?? ''] ?? 'CHECK_VIOLATION', { constraint: pg.constraint });
      case '42501': return new NotFoundError('entity', '');                        // RLS WITH CHECK отказал → не раскрываем
      case 'P0001': return new BusinessRuleError(parseRaisedRule(pg.message));     // триггеры: RECORD_LOCKED, POSTED_DOCUMENT_IMMUTABLE…
      case '40001': case '40P01': return new RetryableTxError();                  // serialization/deadlock → один авто-повтор
      case '57014': return new QueryTimeoutError();                                // statement_timeout → 503 + алерт
      default: return null;
    }
  }
}

const UNIQUE_RULES: Record<string, DomainError> = {
  ux_patients__org_card_number: new BusinessRuleError('CARD_NUMBER_TAKEN'),
  ux_patients__org_iin_hash:    new BusinessRuleError('PATIENT_IIN_DUPLICATE'),
  ux_cash_shifts__open:         new BusinessRuleError('CASH_SHIFT_ALREADY_OPEN'),
  ux_treatment_plans__accepted_variant: new BusinessRuleError('PLAN_VARIANT_ALREADY_ACCEPTED'),
  ux_payments__external_ref:    new BusinessRuleError('PAYMENT_DUPLICATE_EXTERNAL_REF'),
  ux_outbound_messages__dedupe: new BusinessRuleError('MESSAGE_DUPLICATE'),
};
```

### 8.3. Фильтр RFC 9457

```ts
// core/http/problem-details.filter.ts
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(private readonly i18n: ErrorCatalog, private readonly pg: PgErrorMapper,
              private readonly cls: ClsService<RequestStore>, private readonly logger: PinoLogger, private readonly config: AppConfig) {}

  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== 'http') throw exception;           // WS и воркеры — свои обработчики
    const res = host.switchToHttp().getResponse<Response>();
    const locale = this.cls.get('locale') ?? 'ru';
    const err = this.normalize(exception);

    if (err.status >= 500) this.logger.error({ err: exception, code: err.code }, 'unhandled error');
    else this.logger.info({ code: err.code, status: err.status }, 'request rejected');

    const body: ProblemDetails = {
      type: `https://docs.tisi.kz/errors/${err.code}`,
      title: this.i18n.title(err.code, locale),
      status: err.status,
      code: err.code,
      detail: err.status >= 500 ? undefined : this.i18n.detail(err.code, locale, err.details),
      request_id: this.cls.getId(),
      errors: err.fieldErrors?.map((f) => ({ ...f, message: this.i18n.field(f.code, locale, f) })) ?? [],
      details: err.status >= 500 ? undefined : err.details,
    };
    if (err.code === 'RATE_LIMITED' || err.code === 'REQUEST_IN_PROGRESS') res.setHeader('Retry-After', String(err.details?.retry_after ?? 1));
    res.status(err.status).type('application/problem+json').json(body);
  }

  private normalize(e: unknown): DomainError {
    if (e instanceof DomainError) return e;
    if (e instanceof ZodValidationException) return new ValidationError(zodToFieldErrors(e.getZodError()));
    if (e instanceof PayloadTooLargeException) return new BadRequestError('payload_too_large');
    if (e instanceof HttpException && e.getStatus() === 404) return new RouteNotFoundError();  // без имени маршрута (в отличие от OdontoFlow)
    const mapped = this.pg.toDomain(e);
    if (mapped) return mapped;
    return new InternalError();                       // 500, только request_id; стек — в лог и Sentry (без ПДн)
  }
}
```

`zodToFieldErrors`: `issue.path.join('.') → field`, `issue.message` (машинный код из контрактов: `required_for_visit`, `invalid_phone`…) → `code`. Если Zod-сообщение не машинный код — `code = issue.code` (`too_small`, `invalid_type`).

---

## 9. Валидация и контракты (Zod → Nest → OpenAPI)

| Шаг | Инструмент |
|---|---|
| Схема | `packages/contracts/src/**` — Zod 4; общие примитивы: `Uuid`, `IsoDateTime` (обязательная зона), `LocalDate`, `Money` (строка `^\d{1,12}\.\d{2}$`), `PhoneE164` (libphonenumber-js, регион по умолчанию KZ), `I18nText` (`{ru, kk?, en?}`), `Iin` (12 цифр + контрольная сумма) |
| DTO | `nestjs-zod`: `class CreateAppointmentDto extends createZodDto(CreateAppointmentBody) {}` |
| Pipe | Глобальный `ZodValidationPipe`; неизвестные поля — `strip` (клиенты игнорируют неизвестное, сервер — тоже), кроме `organization_id`, который удаляется явно и логируется как подозрительный при присутствии |
| Ответ | `@ZodResponse(Schema)` + `ZodSerializerInterceptor` — ответ проходит `Schema.parse` (в prod — `safeParse` с логом расхождения и отдачей; в test — падение). Это гарантирует, что в ответ не утечёт поле, не описанное в контракте (например `iin` в списке) |
| OpenAPI | `@nestjs/swagger` + `cleanupOpenApiDoc` из nestjs-zod → `/api/v1/openapi.json`; расширения `x-permission`, `x-feature`, `x-audit` из декораторов; CI: `oasdiff breaking` против `main` → несовместимое изменение без `/v2` валит сборку |
| Фронтенд | `openapi-typescript` генерирует типы, `openapi-fetch` — клиент (см. frontend-architecture.md); формы используют те же Zod-схемы напрямую из `@tisi/contracts` |

```ts
// packages/contracts/src/common/money.ts
export const Money = z.string().regex(/^-?\d{1,12}\.\d{2}$/, 'invalid_money');
// Арифметика денег на бэкенде — только decimal.js (Prisma Decimal), округление ROUND_HALF_UP до 2 знаков (D-006)
export const roundMoney = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
```

---

## 10. Доменные события и transactional outbox

### 10.1. Запись события

```ts
// modules/outbox/outbox.service.ts
export interface DomainEvent<T = unknown> {
  type: DomainEventType;          // каноничные имена (system-architecture.md)
  aggregateType: string;          // 'appointment'
  aggregateId: string;
  branchId?: string;              // DMP-02 — для WS-комнат и фильтров
  payload: T;                     // только идентификаторы и не-медицинские поля; полный объект — для WS календаря
  availableAt?: Date;             // отложенная публикация (DMP-02)
}

@Injectable()
export class OutboxService {
  constructor(private readonly t: TenantTx, private readonly cls: ClsService<RequestStore>) {}

  async append(event: DomainEvent): Promise<void> {
    await this.t.db.$executeRaw`
      INSERT INTO outbox_events (organization_id, aggregate_type, aggregate_id, event_type, payload,
                                 branch_id, request_id, trace_context, available_at)
      VALUES (current_setting('app.organization_id')::uuid, ${event.aggregateType}, ${event.aggregateId}::uuid,
              ${event.type}, ${JSON.stringify(event.payload)}::jsonb, ${event.branchId ?? null}::uuid,
              ${this.cls.getId()}, ${JSON.stringify(currentTraceContext())}::jsonb, coalesce(${event.availableAt ?? null}::timestamptz, now()))`;
  }
}
```

```sql
-- Пробуждение relay без ожидания polling-интервала
CREATE FUNCTION outbox_notify() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM pg_notify('outbox_new', ''); RETURN NULL; END $$;
CREATE TRIGGER trg_outbox_notify AFTER INSERT ON outbox_events FOR EACH STATEMENT EXECUTE FUNCTION outbox_notify();
```

### 10.2. OutboxRelay (процесс `worker`)

```ts
// modules/outbox/outbox.relay.ts
@Injectable()
export class OutboxRelay implements OnApplicationBootstrap, OnApplicationShutdown {
  private client!: pg.Client;          // ПРЯМОЕ соединение (не PgBouncer): advisory lock + LISTEN; роль tisi_relay (DMP-38)
  private running = false;
  private wake = new Subject<void>();

  constructor(private readonly config: AppConfig, @InjectQueue('domain-events') private readonly events: Queue,
              private readonly emitter: RealtimeEmitter, private readonly metrics: OutboxMetrics, private readonly log: PinoLogger) {}

  async onApplicationBootstrap() {
    this.client = new pg.Client({ connectionString: this.config.database.relayDirectUrl, application_name: 'tisi-outbox-relay' });
    await this.client.connect();
    this.running = true;
    void this.leaderLoop();
  }

  private async leaderLoop() {
    while (this.running) {
      const { rows } = await this.client.query(`SELECT pg_try_advisory_lock(hashtext('outbox_relay')) AS ok`);
      if (!rows[0].ok) { await sleep(5_000); continue; }             // другой под — лидер
      this.log.info('outbox relay: became leader');
      await this.client.query('LISTEN outbox_new');
      this.client.on('notification', () => this.wake.next());
      while (this.running) {
        const n = await this.publishBatch();
        if (n === 0) await firstValueFrom(race(this.wake, timer(200)));  // polling 200 мс как страховка
      }
    }
  }

  private async publishBatch(): Promise<number> {
    await this.client.query('BEGIN');
    try {
      const { rows } = await this.client.query<OutboxRow>(`
        SELECT id, organization_id, branch_id, aggregate_type, aggregate_id, event_type, payload, request_id, trace_context, created_at
          FROM outbox_events
         WHERE published_at IS NULL AND available_at <= now()
         ORDER BY created_at, id
         LIMIT 500
         FOR UPDATE SKIP LOCKED`);
      if (rows.length === 0) { await this.client.query('COMMIT'); return 0; }

      // 1) В BullMQ: jobId = event.id → повторная публикация после сбоя не создаёт дубль
      await this.events.addBulk(rows.map((r) => ({
        name: r.event_type,
        data: toEnvelope(r),
        opts: { jobId: r.id, removeOnComplete: { age: 86_400, count: 100_000 }, removeOnFail: { age: 7 * 86_400 } },
      })));
      // 2) В WebSocket (best effort; клиент после реконнекта перечитывает данные REST-ом)
      for (const r of rows) this.emitter.emitDomainEvent(r);
      // 3) Отметка
      await this.client.query(`UPDATE outbox_events SET published_at = now(), attempts = attempts + 1 WHERE id = ANY($1::uuid[])`, [rows.map((r) => r.id)]);
      await this.client.query('COMMIT');
      this.metrics.published.add(rows.length);
      this.metrics.lagSeconds.record((Date.now() - rows[0].created_at.getTime()) / 1000);
      return rows.length;
    } catch (e) {
      await this.client.query('ROLLBACK');
      this.log.error({ err: e }, 'outbox publish failed');
      await sleep(1_000);
      return 0;
    }
  }

  async onApplicationShutdown() { this.running = false; await this.client?.end(); }
}
```

Гарантии: **at-least-once** (событие может уйти в BullMQ дважды, если упали между `addBulk` и `COMMIT`; `jobId` дедуплицирует в пределах хранения задачи, обработчики дополнительно идемпотентны через `processed_events`). Порядок: в пределах одного агрегата — по `created_at`; глобальный порядок не гарантируется, обработчики не должны на него рассчитывать (используют `version` агрегата).

Опубликованные события хранятся 30 дней (партиции по месяцам, DMP-02), затем партиция удаляется (`partitions.ensure` / `cleanup.daily`).

### 10.3. Подписчики и inbox-идемпотентность

```ts
// modules/outbox/on-domain-event.decorator.ts
export const OnDomainEvent = (...types: DomainEventType[]) => SetMetadata(DOMAIN_EVENT_HANDLER, types);

// пример подписчика
@Injectable()
export class ScheduleRemindersOnAppointmentCreated {
  constructor(private readonly automation: ReminderPlanner) {}
  @OnDomainEvent('appointment.created', 'appointment.updated')
  async handle(evt: EventEnvelope<AppointmentEventPayload>) {
    await this.automation.replan(evt.payload.appointment_id);    // отменяет старые scheduled, создаёт новые outbound_messages
  }
}
```

```ts
// modules/outbox/domain-events.processor.ts (процесс worker)
@Processor('domain-events', { concurrency: 20 })
export class DomainEventsProcessor extends TenantAwareProcessor<EventEnvelope> {
  constructor(deps: TenantProcessorDeps, private readonly registry: DomainEventHandlerRegistry) { super(deps); }

  protected async handle(job: Job<EventEnvelope>): Promise<void> {
    const handlers = this.registry.for(job.name as DomainEventType);   // собраны через DiscoveryService при старте
    const failures: unknown[] = [];
    for (const h of handlers) {
      try {
        // Каждый обработчик — отдельная транзакция с отметкой в processed_events (DMP-01).
        await this.tenantTx.run(job.data.organizationId, async (tx) => {
          const inserted = await tx.$executeRaw`
            INSERT INTO processed_events (organization_id, handler, event_id)
            VALUES (current_setting('app.organization_id')::uuid, ${h.name}, ${job.data.eventId}::uuid)
            ON CONFLICT DO NOTHING`;
          if (inserted === 0) return;                // уже обработано ранее (повтор задачи)
          await h.invoke(job.data);
        });
      } catch (e) { failures.push(e); this.log.warn({ err: e, handler: h.name, eventId: job.data.eventId }, 'event handler failed'); }
    }
    if (failures.length) throw new AggregateError(failures, `${failures.length} handler(s) failed`); // повтор — только упавшие
  }
}
```

### 10.4. События → WebSocket

`RealtimeEmitter.emitDomainEvent(row)` использует таблицу маппинга (только перечисленные события уходят в WS; payload — в формате API):

| event_type | Комната | WS-событие |
|---|---|---|
| `appointment.created/updated/status_changed/cancelled/deleted` | `org:{org}:branch:{branch}:calendar:{yyyy-mm-dd по TZ филиала}` (для переноса через дату — обе даты) | `appointment.created|updated|status_changed|deleted` |
| `booking_request.created` | `org:{org}:branch:{branch}:ops` | `booking_request.created` |
| `rbac.changed`, `subscription.changed` | `org:{org}:broadcast` | то же |
| `message.status_changed` | `org:{org}:patient:{patient}` | `outbound_message.status_changed` |
| уведомление создано (`NotifyService` пишет outbox `notification.created` как служебное событие) | `org:{org}:user:{membership}` | `notification.created` |

Фильтрация по правам на стороне сервера выполняется **при подписке** на комнату (gateway проверяет `appointments.appointment.read` и доступ к филиалу); для `hide_other_doctors_patients` relay шлёт в календарную комнату «маскированный» вариант, а полный — в комнаты `…:calendar:{date}:full`, куда пускаются только члены с правом видеть имена (детали — system-architecture.md, раздел WebSocket).

---

## 11. Фоновые процессы: worker и scheduler

Канонический список очередей, concurrency, повторов и cron — в [system-architecture.md](system-architecture.md) (раздел «Очереди» и «Cron»). Здесь — как это устроено в коде.

### 11.1. Точки входа

```ts
// main.worker.ts
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));
  app.enableShutdownHooks();                 // SIGTERM → worker.close() дожидается текущих задач (graceful 30 с)
  await startTelemetry('tisi-worker');
}
void bootstrap();

// worker.module.ts — регистрирует ТОЛЬКО процессоры, разрешённые env WORKER_QUEUES (по умолчанию все),
// чтобы в k8s разнести тяжёлые очереди (pdf-render, imports) на отдельные деплойменты.
@Module({
  imports: [CoreModule, QueueModule.forRoot(), ...businessModulesForWorker(), OutboxModule.withRelay()],
})
export class WorkerModule {}
```

```ts
// main.scheduler.ts — единственный активный экземпляр (Redis lock lock:scheduler, продление каждые 10 с)
async function bootstrap() {
  const app = await NestFactory.createApplicationContext(SchedulerModule);
  const lock = app.get(LeaderLock);
  await lock.acquireForever('lock:scheduler', { ttlMs: 30_000, renewMs: 10_000 });
  await app.get(CronRegistry).registerAll();   // upsertJobScheduler — идемпотентно, переживает рестарт
}
```

```ts
// modules/../cron.registry.ts
@Injectable()
export class CronRegistry {
  constructor(@InjectQueue('maintenance') private maintenance: Queue, @InjectQueue('automation') private automation: Queue,
              @InjectQueue('messages-dispatch-proxy') private dispatch: Queue /* см. ниже */, private readonly queues: QueueRegistry) {}

  async registerAll() {
    for (const job of CRON_JOBS) {                       // таблица из system-architecture.md
      await this.queues.get(job.queue).upsertJobScheduler(job.name, { pattern: job.cron, tz: 'UTC' }, {
        name: job.name, data: { cron: job.name }, opts: { removeOnComplete: 1000, removeOnFail: 5000 },
      });
    }
  }
}

export const CRON_JOBS = [
  { name: 'messages.dispatch-due',     cron: '* * * * *',     queue: 'maintenance' },
  { name: 'booking.expire-holds',      cron: '* * * * *',     queue: 'maintenance' },
  { name: 'automation.time-triggers',  cron: '*/5 * * * *',   queue: 'automation' },
  { name: 'automation.birthdays',      cron: '0 * * * *',     queue: 'automation' },
  { name: 'payments.poll-pending',     cron: '*/2 * * * *',   queue: 'payments' },
  { name: 'fiscal.retry-failed',       cron: '*/10 * * * *',  queue: 'fiscal' },
  { name: 'schedules.generate-shifts', cron: '0 19 * * *',    queue: 'schedules-generate' },
  { name: 'medical.autosign',          cron: '*/15 * * * *',  queue: 'domain-events' },
  { name: 'reports.nightly-recompute', cron: '0 21 * * *',    queue: 'reports-aggregate' },
  { name: 'projections.verify',        cron: '0 22 * * *',    queue: 'projections-verify' },
  { name: 'partitions.ensure',         cron: '30 0 * * *',    queue: 'maintenance' },
  { name: 'cleanup.daily',             cron: '0 23 * * *',    queue: 'maintenance' },
  { name: 'subscriptions.billing',     cron: '0 3 * * *',     queue: 'maintenance' },
  { name: 'outbox.lag-monitor',        cron: '* * * * *',     queue: 'maintenance' },
  { name: 'exports.expire',            cron: '15 * * * *',    queue: 'maintenance' },
  { name: 'tenants.purge-deleted',     cron: '0 1 * * *',     queue: 'maintenance' },
] as const;
```

> `messages.dispatch-due` логически относится к MessagingModule, но физически исполняется в `maintenance`-обработчике MessagingModule (`@Processor('maintenance')` маршрутизирует по `job.name`). Cron-задача сама по себе **кросс-арендная** (ищет «созревшие» сообщения всех организаций), поэтому использует `SECURITY DEFINER`-функцию `app_private.due_outbound_messages(limit)` (DMP-38), возвращающую только `(organization_id, id, channel)`, и далее ставит по одной задаче на сообщение в `messages-{channel}` — уже с `organizationId` в конверте.

### 11.2. Конверт задачи и базовый процессор

```ts
// core/queue/job-envelope.ts
export const JobEnvelope = z.object({
  organizationId: Uuid,                        // ОБЯЗАТЕЛЕН для всех арендных задач
  actor: z.object({ type: z.enum(['system', 'user', 'support']), userId: Uuid.optional(), membershipId: Uuid.optional() }),
  requestId: z.string().optional(),            // корреляция с исходным HTTP-запросом
  traceContext: z.record(z.string()).optional(),
  eventId: Uuid.optional(),
  data: z.unknown(),
});
export type JobEnvelopeT<T> = Omit<z.infer<typeof JobEnvelope>, 'data'> & { data: T };
```

```ts
// core/queue/tenant-aware.processor.ts
export abstract class TenantAwareProcessor<T> extends WorkerHost {
  protected readonly tenantTx: TenantTx;
  protected readonly cls: ClsService<RequestStore>;
  protected readonly log: PinoLogger;

  constructor(deps: TenantProcessorDeps) { super(); Object.assign(this, deps); }

  async process(job: Job<JobEnvelopeT<T>>): Promise<unknown> {
    const env = JobEnvelope.parse(job.data) as JobEnvelopeT<T>;         // задача без organizationId — fail
    return this.cls.run(async () => {
      this.cls.set('organizationId', env.organizationId);
      this.cls.set('actorType', env.actor.type);
      this.cls.set('userId', env.actor.userId);
      this.cls.set('membershipId', env.actor.membershipId);
      this.cls.set('requestId' as any, env.requestId ?? `job_${job.id}`);
      return withSpan(`job ${job.queueName}/${job.name}`, env.traceContext, () =>
        this.log.assign({ org: env.organizationId, job_id: job.id, queue: job.queueName }) ?? this.handle(job as Job<JobEnvelopeT<T>>));
    });
  }
  /** Реализация задачи. Работа с БД — только через this.tenantTx.run(env.organizationId, …) */
  protected abstract handle(job: Job<JobEnvelopeT<T>>): Promise<unknown>;
}
```

Пример — отправка WhatsApp:

```ts
// modules/messaging/processors/whatsapp.processor.ts
@Processor('messages-whatsapp', { concurrency: 10, limiter: { max: 70, duration: 1000 } })
export class WhatsappProcessor extends TenantAwareProcessor<{ messageId: string }> {
  constructor(deps: TenantProcessorDeps, private readonly repo: OutboundMessagesRepository,
              private readonly adapters: MessagingAdapterRegistry, private readonly outbox: OutboxService) { super(deps); }

  protected async handle(job: Job<JobEnvelopeT<{ messageId: string }>>) {
    const orgId = job.data.organizationId;
    // 1) Короткая транзакция: захват сообщения (scheduled|queued → queued), проверка согласия и тихих часов
    const msg = await this.tenantTx.run(orgId, () => this.repo.claimForSend(job.data.data.messageId));
    if (!msg) return;                                            // отменено/уже отправлено
    // 2) Внешний вызов — ВНЕ транзакции
    const adapter = await this.adapters.forChannel(msg.channelId); // WhatsAppCloudAdapter (integrations.md)
    const result = await adapter.send({ to: msg.toAddress, templateName: msg.whatsappTemplateName, locale: msg.locale, variables: msg.variables, idempotencyKey: msg.id });
    // 3) Фиксация результата + событие
    await this.tenantTx.run(orgId, async () => {
      if (result.ok) await this.repo.markSent(msg.id, result.providerMessageId, result.cost);
      else if (result.retryable && job.attemptsMade + 1 < (job.opts.attempts ?? 5)) { await this.repo.recordAttempt(msg.id, result.error); throw new RetryableSendError(result.error); }
      else await this.repo.markFailedAndCascade(msg.id, result.error);   // fallback_of_message_id → SMS (каскад)
      await this.outbox.append(messageEvents.statusChanged(msg));
    });
  }
}
```

### 11.3. Правила для задач

1. Каждая арендная задача несёт `organizationId`; кросс-арендные cron-задачи только **находят** работу через `app_private.*`-функции и **порождают** арендные задачи.
2. Идемпотентность: `jobId` = id сущности или события (`fiscal:{payment_id}`, `pdf:{document_id}`); обработчик проверяет текущее состояние перед действием.
3. Внешний вызов — между двумя короткими транзакциями (захват → вызов → фиксация).
4. Окончательно упавшие задачи (`failed` после всех попыток) — метрика `bullmq_failed_total{queue}` и алерт; для `fiscal`, `payments`, `regulatory` — ещё и уведомление `integration.error` владельцу/менеджеру и запись `integration_connections.last_error`.
5. Таймауты внешних HTTP: 10 с (мессенджеры, ККМ), 60 с (Gotenberg), 120 с (AI), через `undici` с `AbortSignal.timeout`.

---

## 12. Кэш и ключи Redis

| Ключ | Назначение | TTL | Инвалидация |
|---|---|---|---|
| `tisi:{cell}:perm:{membership_id}` | Эффективные права | 10 мин | `rbac.changed`, `membership.changed` |
| `tisi:{cell}:mship:{membership_id}` | Активность членства, филиалы, лимиты орг. | 60 с | `membership.changed` |
| `tisi:{cell}:ent:{org_id}` | Фичи и лимиты тарифа | 5 мин | `subscription.changed` |
| `tisi:{cell}:revoked:sid:{sid}` | Отозванные сессии | 15 мин (TTL access token) | — |
| `tisi:{cell}:rl:{scope}:{key}` | Rate limit (sorted set, скользящее окно) | окно | — |
| `tisi:{cell}:idem:{org}:{key}` | Замок идемпотентности | 30 с | release |
| `tisi:{cell}:lock:patient-edit:{org}:{patient_id}` | Кто редактирует карточку (`patient.locked_by`) | 60 с, продление heartbeat | unlock / disconnect |
| `tisi:{cell}:slots:{org}:{branch}:{date}` | Кэш свободных слотов онлайн-записи | 30 с | `appointment.*` для филиала/даты |
| `tisi:{cell}:bull:*` | BullMQ | — | — |

Правило: **любой** ключ с арендными данными содержит `org_id`; ключи формирует только `CacheKeys` (core), прямые строковые литералы запрещены линтером.

---

## 13. Логирование и телеметрия

```ts
// core/logging/logger.config.ts
export const loggerConfig = (cfg: AppConfig): Params => ({
  pinoHttp: {
    level: cfg.logLevel,
    genReqId: (req) => req.id,                                   // из nestjs-cls (request_id)
    customProps: () => ({ cell: cfg.cellCode, proc: cfg.processRole }),
    autoLogging: { ignore: (req) => req.url?.startsWith('/health') ?? false },
    serializers: {
      req: (req) => ({ id: req.id, method: req.method, route: req.routeOptions?.url ?? req.url?.split('?')[0], ua: req.headers['user-agent'] }),
      res: (res) => ({ status: res.statusCode }),
      err: pino.stdSerializers.err,
    },
    // Тела запросов и ответов НЕ логируются никогда. Redact — страховочная сеть для случайных полей в ctx-логах.
    redact: {
      paths: [
        'req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]',
        '*.password', '*.password_hash', '*.token', '*.refresh_token', '*.secret', '*.otp', '*.code',
        '*.iin', '*.iin_hash', '*.phone', '*.phone_primary', '*.to_address', '*.from_address', '*.email',
        '*.first_name', '*.last_name', '*.middle_name', '*.full_name', '*.birth_date', '*.address',
        '*.body', '*.content', '*.content_html', '*.answers', '*.note', '*.comment', '*.config', '*.config_encrypted',
        'err.meta.target', 'err.meta.driverAdapterError.cause.detail',   // detail в ошибках PG может содержать значения ключей
      ],
      censor: '[REDACTED]',
    },
    transport: cfg.env === 'local' ? { target: 'pino-pretty' } : undefined,   // в prod — JSON в stdout → Loki
  },
});
```

| Правило | Описание |
|---|---|
| Идентификаторы вместо ПДн | В логах — `patient_id`, `organization_id`, `membership_id`; никогда ФИО/телефон/ИИН/медтекст |
| `detail` ошибок PG | Содержит значения (`Key (iin_hash)=(…)`); вырезается сериализатором |
| Корреляция | `request_id` → в лог, в `audit_logs.request_id`, в `outbox_events.request_id`, в конверт задачи; trace id OpenTelemetry — в каждом лог-записи (`@opentelemetry/instrumentation-pino`) |
| Трейсы | `@opentelemetry/sdk-node`: http, express, pg, ioredis, undici, bullmq (`bullmq-otel`); семплинг 10 % + 100 % ошибок и медленных (> 1 с) |
| Метрики | RED по маршрутам (`http_server_duration`), длительность транзакций, ожидание пула, лаг outbox, глубина очередей, `bullmq_failed_total`, ошибки адаптеров по провайдеру, количество `APPOINTMENT_CONFLICT` |
| Sentry | Только стек и `request_id`, `beforeSend` удаляет `request.data`, `user` = `{ id }`; хостинг — self-hosted в ячейке или регион без ПДн (D-003) |
| Хранение логов | 30 дней в Loki (горячие), без ПДн — поэтому не являются «базой ПДн» с требованиями локализации; всё равно хранятся в ячейке |

---

## 14. Конфигурация

```ts
// core/config/env.schema.ts
export const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']),
  APP_ENV: z.enum(['local', 'preview', 'staging', 'prod']),
  PROCESS_ROLE: z.enum(['api', 'worker', 'scheduler']),
  CELL_CODE: z.enum(['kz1', 'uz1', 'kg1']),
  PORT: z.coerce.number().default(3000),
  PUBLIC_API_URL: z.url(), PUBLIC_APP_URL: z.url(), PUBLIC_BOOKING_URL: z.url(),

  DATABASE_URL: z.url(),                     // PgBouncer, роль tisi_app (api) / tisi_worker (worker)
  DATABASE_DIRECT_URL: z.url(),              // прямое соединение для relay (роль tisi_relay)
  DATABASE_MIGRATION_URL: z.url().optional(),// только job миграций (tisi_owner)
  DATABASE_POOL_MAX: z.coerce.number().int().min(2).max(50).default(10),
  REDIS_URL: z.url(),

  JWT_PRIVATE_KEYS: z.string().transform(parseJwkSet),   // JSON JWKS (Ed25519), первый — активный
  JWT_ISSUER: z.string().default('https://api.tisi.kz'),
  REFRESH_COOKIE_DOMAIN: z.string().optional(),

  KMS_MASTER_KEY: z.string().min(44),        // base64 32 байта (MVP); этап B — внешний KMS/HSM (KMS_PROVIDER)
  KMS_PROVIDER: z.enum(['env', 'vault']).default('env'),
  HMAC_PEPPER_SALT: z.string().min(32),

  S3_ENDPOINT: z.url(), S3_REGION: z.string(), S3_BUCKET_FILES: z.string(), S3_BUCKET_QUARANTINE: z.string(),
  S3_ACCESS_KEY_ID: z.string(), S3_SECRET_ACCESS_KEY: z.string(), S3_FORCE_PATH_STYLE: z.stringbool().default(false),

  GOTENBERG_URL: z.url(), CLAMAV_HOST: z.string(), CLAMAV_PORT: z.coerce.number().default(3310),
  SMTP_URL: z.string().optional(),
  WORKER_QUEUES: z.string().optional().transform((s) => s?.split(',').map((x) => x.trim())),

  OTEL_EXPORTER_OTLP_ENDPOINT: z.url().optional(),
  SENTRY_DSN: z.url().optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
}).superRefine((e, ctx) => {
  if (e.APP_ENV === 'prod' && e.KMS_PROVIDER === 'env' && e.CELL_CODE !== 'kz1')
    ctx.addIssue({ code: 'custom', path: ['KMS_PROVIDER'], message: 'external KMS required outside MVP cell' });
});

export const loadConfig = () => {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) { console.error(z.prettifyError(parsed.error)); process.exit(1); } // fail fast до старта Nest
  return toAppConfig(parsed.data);
};
```

Секреты — из Kubernetes Secrets / Docker secrets (MVP — файл `.env` с правами 600 на ВМ, этап B — Vault/External Secrets). Конфигурация арендатора (ключи провайдеров клиники) — **не в ENV**, а в `message_channels.config_encrypted` / `integration_connections.config_encrypted` (AES-256-GCM, DEK организации — DMP-10).

```ts
// core/security/crypto.service.ts — шифрование полей уровня приложения (database-design §15)
@Injectable()
export class CryptoService {
  constructor(private readonly keys: OrganizationKeyring) {}              // DMP-10: DEK организации, обёрнутый мастер-ключом
  async encrypt(orgId: string, plaintext: string): Promise<Buffer> {
    const { dek, version } = await this.keys.current(orgId);
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', dek, iv);
    c.setAAD(Buffer.from(orgId));                                          // привязка шифртекста к организации
    const ct = Buffer.concat([c.update(plaintext, 'utf8'), c.final()]);
    return Buffer.concat([Buffer.from([1, version]), iv, c.getAuthTag(), ct]); // формат v1|keyver|iv|tag|ct
  }
  async hmacIin(orgId: string, iin: string): Promise<Buffer> {             // patients.iin_hash
    return createHmac('sha256', await this.keys.pepper(orgId)).update(iin).digest();
  }
}
```

---

## 15. Генерация PDF

```mermaid
sequenceDiagram
  participant API as api (DocumentsModule)
  participant DB as PostgreSQL
  participant Q as BullMQ pdf-render
  participant W as worker
  participant G as Gotenberg (Chromium)
  participant S3 as S3 (РК)
  API->>DB: INSERT documents(status=generated, data_snapshot, html_hash, pdf_file_id=NULL) + outbox document.generated? (нет — после PDF)
  API->>Q: (через outbox) job pdf-render {documentId}
  W->>DB: SELECT document + template (TenantTx)
  W->>W: Handlebars.render(body_html, data_snapshot) → HTML; sha256 == html_hash?
  W->>G: POST /forms/chromium/convert/html (index.html, fonts, logo)
  G-->>W: application/pdf
  W->>S3: PUT org/{org}/2026/12/{uuid}.pdf (SSE)
  W->>DB: INSERT files(kind=document,status=ready) ; UPDATE documents.pdf_file_id ; outbox document.generated
  W-->>API: WS notification.created → SPA обновляет карточку документа
```

| Аспект | Решение |
|---|---|
| Шаблоны | `document_templates.body_html` — Handlebars в `strict` режиме, `knownHelpersOnly: true`; хелперы: `money` (KZT, `ru-KZ`/`kk-KZ`), `date` (с `branches.timezone`), `t` (i18n), `numberToWordsKz/Ru` (сумма прописью для актов), `toothChart` (SVG формулы из `tooth_states` снимка), `qr` (ссылка проверки документа) |
| Снимок | `documents.data_snapshot` формируется в api-транзакции (данные на момент генерации) — PDF воспроизводим и не меняется при правке пациента |
| Безопасность шаблонов | Клиника редактирует шаблоны → при сохранении HTML проходит санитайзер (sanitize-html, белый список тегов/атрибутов, запрет `<script>`, `<iframe>`, `on*`, внешних `url()`/`src` кроме `data:`); тройные скобки `{{{ }}}` разрешены только системным шаблонам |
| Изоляция Chromium | Gotenberg в отдельной сети **без egress** (`--chromium-deny-list=^(?!file:///tmp/).*`, `--chromium-disable-javascript=true`), лимиты CPU/памяти, `--api-timeout=60s`; ресурсы (шрифты PT Sans/Inter с казахскими глифами, логотип) передаются в multipart |
| Формат | A4, поля 15 мм, колонтитулы (номер страницы, номер документа), PDF/A-2b для документов с юридическим значением (`pdfa=PDF/A-2b`) |
| Печатные формы МЗ РК | Шаблоны `is_system=true` по приказам МЗ (стоматологическая карта и др.) — RegulatoryModule поставляет их версии; перечень уточняется (D-013) |
| Хранение | `files.kind='document'`, `retention_until` по типу документа (data-protection.md) |
| Производительность | `pdf-render` concurrency 4 на под, Gotenberg 2 реплики; p95 генерации ≤ 5 с для 3 страниц |

```ts
// modules/documents/processors/pdf-render.processor.ts (ядро)
protected async handle(job: Job<JobEnvelopeT<{ documentId: string }>>) {
  const org = job.data.organizationId;
  const { doc, tpl, assets } = await this.tenantTx.run(org, () => this.repo.loadForRender(job.data.data.documentId), { readOnly: true });
  if (doc.pdfFileId) return;                                                      // идемпотентность
  const html = this.renderer.render(tpl.bodyHtml, doc.dataSnapshot, { locale: doc.locale, timezone: assets.timezone });
  if (!timingSafeEqual(sha256(html), doc.htmlHash)) throw new Error('html hash mismatch');   // шаблон подменили после генерации
  const form = new FormData();
  form.append('files', new Blob([html], { type: 'text/html' }), 'index.html');
  for (const a of assets.files) form.append('files', new Blob([a.bytes]), a.name);
  form.append('paperWidth', '8.27'); form.append('paperHeight', '11.69');
  form.append('marginTop', '0.59'); form.append('marginBottom', '0.59');
  if (doc.legal) form.append('pdfa', 'PDF/A-2b');
  const res = await fetch(`${this.cfg.gotenbergUrl}/forms/chromium/convert/html`, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`gotenberg ${res.status}`);
  const pdf = Buffer.from(await res.arrayBuffer());
  await this.tenantTx.run(org, async () => {
    const file = await this.files.storeGenerated({ buffer: pdf, mime: 'application/pdf', kind: 'document', originalName: `${doc.number ?? doc.id}.pdf` });
    await this.repo.attachPdf(doc.id, file.id);
    await this.outbox.append(documentEvents.generated(doc, file.id));
  });
}
```

---

## 16. Файловый конвейер

```mermaid
stateDiagram-v2
  [*] --> uploading: POST /files/upload-url (files row, presigned POST policy)
  uploading --> uploading: клиент загружает в S3 напрямую
  uploading --> scanning: POST /files/{id}/complete (HEAD: size, sha256) → outbox file.uploaded
  scanning --> ready: ClamAV OK → превью, EXIF, метаданные → file.ready
  scanning --> infected: ClamAV FOUND → перенос в quarantine bucket → file.infected
  uploading --> deleted: не завершено за 24 ч (cleanup.daily)
  ready --> deleted: retention/анонимизация (deleted_at)
```

### 16.1. Presign

```ts
// modules/files/application/create-upload.service.ts
async execute(input: CreateUploadBody): Promise<UploadTicket> {
  const rule = UPLOAD_RULES[input.mime_type];                              // белый список api-specification §1.11
  if (!rule) throw new ValidationError([{ field: 'mime_type', code: 'mime_not_allowed' }]);
  if (input.size_bytes > rule.maxBytes) throw new ValidationError([{ field: 'size_bytes', code: 'too_large' }]);
  await this.quota.assertStorageAvailable(input.size_bytes);               // DMP-16 usage_counters (лимит тарифа 20/50/100 ГБ)

  const org = this.ctx.organizationId;
  const now = this.clock.now();
  const fileId = uuidv7();
  const key = `org/${org}/${format(now, 'yyyy')}/${format(now, 'MM')}/${fileId}`;   // database-design §15 — префикс арендатора
  await this.repo.create({ id: fileId, storageKey: key, bucket: this.cfg.s3.bucketFiles, originalName: sanitizeFilename(input.original_name),
                           mimeType: input.mime_type, sizeBytes: input.size_bytes, kind: input.kind, status: 'uploading', source: 'upload' });

  // Presigned POST (а не PUT): только policy POST умеет content-length-range; Content-Type зафиксирован
  const post = await createPresignedPost(this.s3, {
    Bucket: this.cfg.s3.bucketFiles, Key: key, Expires: 900,
    Conditions: [['content-length-range', 1, input.size_bytes], ['eq', '$Content-Type', input.mime_type],
                 ['eq', '$x-amz-server-side-encryption', 'AES256']],
    Fields: { 'Content-Type': input.mime_type, 'x-amz-server-side-encryption': 'AES256' },
  });
  return { file_id: fileId, upload_url: post.url, fields: post.fields, expires_at: addSeconds(now, 900).toISOString() };
}
```

> Расхождение с api-specification §1.11 («presigned PUT с content-length-range в подписи»): ограничение диапазона размера поддерживает только POST-policy S3. Предлагается поправить формулировку спецификации на «presigned POST» (или PUT с подписанным `Content-Length`, если провайдер S3 в РК не поддерживает POST-policy) — см. «Открытые вопросы». Для DICOM/CBCT ≤ 2 ГБ (этап C) — multipart upload с presigned `UploadPart`.

### 16.2. Обработка (`files-process`)

```ts
// modules/files/processors/files-process.processor.ts
protected async handle(job: Job<JobEnvelopeT<{ fileId: string }>>) {
  const org = job.data.organizationId;
  const file = await this.tenantTx.run(org, () => this.repo.get(job.data.data.fileId), { readOnly: true });
  if (file.status !== 'uploading') return;

  // 1) Антивирус: поток из S3 → clamd INSTREAM (TCP 3310), без записи на диск
  const obj = await this.s3.send(new GetObjectCommand({ Bucket: file.bucket, Key: file.storageKey }));
  const verdict = await this.clamd.scanStream(obj.Body as Readable, { timeoutMs: 60_000 });   // { clean } | { infected, signature }
  if (verdict.infected) {
    await this.storage.move(file, this.cfg.s3.bucketQuarantine);
    await this.tenantTx.run(org, async () => {
      await this.repo.markInfected(file.id, verdict.signature);
      await this.outbox.append(fileEvents.infected(file));            // → уведомление загрузившему и owner
    });
    return;
  }

  // 2) Изображения: метаданные, нормализация, превью
  let meta: Partial<FileMeta> = { scanResult: 'clean' };
  if (file.mimeType.startsWith('image/')) {
    const original = await this.storage.getBuffer(file);              // ≤ 25 МБ
    const exif = await exifr.parse(original, { pick: ['DateTimeOriginal', 'Model'] }).catch(() => null);
    meta.takenAt = exif?.DateTimeOriginal ?? null;
    const img = sharp(original, { failOn: 'error', limitInputPixels: 100_000_000 }).rotate(); // применить ориентацию

    if (file.kind === 'photo' || file.kind === 'avatar') {
      // Фото с телефона: перекодирование без метаданных (GPS, серийники). sharp по умолчанию НЕ копирует EXIF.
      const sanitized = await img.jpeg({ quality: 92, mozjpeg: true }).toBuffer({ resolveWithObject: true });
      await this.storage.overwrite(file, sanitized.data, 'image/jpeg');
      meta = { ...meta, width: sanitized.info.width, height: sanitized.info.height, sizeBytes: sanitized.data.length, sha256: sha256Hex(sanitized.data), mimeType: 'image/jpeg' };
    } else {
      // Рентген/КТ/документы: оригинал НЕ изменяется побайтно (медицинская целостность), только размеры
      const m = await img.metadata(); meta.width = m.width; meta.height = m.height;
    }
    const thumb = await sharp(original).rotate().resize(320, 320, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
    meta.thumbnailKey = `${file.storageKey}.thumb.webp`;
    await this.storage.putBuffer(meta.thumbnailKey, thumb, 'image/webp');
  } else if (file.mimeType === 'application/dicom') {
    meta.dicomStudyUid = await this.dicom.readStudyUid(file);        // dcmjs, только заголовок (этап C)
  }

  await this.tenantTx.run(org, async () => {
    await this.repo.markReady(file.id, meta);
    await this.usage.addStorage(file.organizationId, meta.sizeBytes ?? file.sizeBytes);   // DMP-16
    await this.outbox.append(fileEvents.ready(file));
  });
}
```

| Аспект | Решение |
|---|---|
| HEIC | libvips в официальных бинарниках sharp без HEVC-декодера (патенты): HEIC конвертируется на клиенте (браузер/`heic2any` в фоне) либо в отдельном образе с libheif+libde265 — решение в Открытых вопросах; пока HEIC принимается и хранится без превью |
| Скачивание | `GET /files/{id}/download-url` → presigned GET 5 мин с `ResponseContentDisposition=attachment; filename*=UTF-8''…`; аудит `file.downloaded`; права: `patients.file.read` + исключение категорий `xray/cbct` для админов при `admins_see_xray=false` |
| Шифрование | SSE на стороне S3 (AES256) + шифрование дисков провайдера; ключи клиента (SSE-C) не используем — усложняет presign |
| Квоты | `usage_counters.storage_bytes` (DMP-16) ведётся инкрементально; ночная сверка с суммой `files.size_bytes` |
| Удаление | Мягкое (`deleted_at`, `status='deleted'`), физическое — `cleanup.daily` по `retention_until`, через lifecycle-правило бакета для quarantine (30 дней) |
| Агент `tisi-bridge` (B/C) | Авторизация токеном агента (DMP-15 `device_agents.token_hash`), загрузка тем же presign-механизмом с `source='xray_bridge'`, сопоставление с пациентом по номеру карты в имени файла/DICOM PatientID → иначе «Неразобранные снимки» (integrations.md) |

---

## 17. Тестирование

Полная стратегия — [../07-development/testing-strategy.md](../07-development/testing-strategy.md). Для бэкенда:

| Уровень | Что | Инструменты | Где запускается |
|---|---|---|---|
| Unit (domain) | Машины состояний, расчёт сумм счёта/плана, распределение оплат, правила скидок, проекция зубной формулы, вычисление слотов, `scheduled_at` напоминаний с часовыми поясами | Vitest, fast-check (property-based для денег и проекции формулы) | каждый PR, < 60 с |
| Integration | Репозитории и сервисы на реальной БД: RLS, EXCLUDE, триггеры неизменяемости, нумерация, outbox | Vitest + Testcontainers (`postgres:18`, `valkey/valkey:8`), миграции применяются один раз на воркер тестов, каждый тест — в транзакции с откатом или в своей организации | каждый PR |
| API (e2e бэкенда) | HTTP через Supertest на собранном `AppModule`: guards, ошибки RFC 9457, идемпотентность, ETag/If-Match | Supertest, фикстуры через фабрики | каждый PR |
| Tenancy (кросс-арендные) | Автоматический обход **всех** маршрутов (§17.2) | собственный харнесс | каждый PR, блокирующий |
| Concurrency | Параллельные записи на один слот, параллельные распределения одной оплаты, два открытия смены, повтор refresh-токена | `Promise.all` × 50, проверка инвариантов | каждый PR |
| Contract | OpenAPI diff, совпадение ответов со схемой (ZodSerializer в strict) | oasdiff | каждый PR |
| Workers | Процессоры с MSW-моками провайдеров (`undici` MockAgent), ретраи, idempotency | Vitest + BullMQ на Testcontainers Redis | каждый PR |
| Migrations | Применение на копии staging-схемы, проверка блокировок (`lock_timeout=5s`), откат-план | squawk (линтер миграций) | PR с миграциями |
| Load | Календарь (500 одновременных пользователей филиалов), онлайн-запись, выдача номеров | k6 | nightly на staging |

### 17.1. Харнесс БД

```ts
// test/integration/setup.ts
let pg: StartedPostgreSqlContainer;
beforeAll(async () => {
  pg = await new PostgreSqlContainer('postgres:18').withDatabase('tisi').withUsername('tisi_owner').start();
  await runMigrations(pg.getConnectionUri());                    // prisma migrate deploy + seed platform.*
  process.env.DATABASE_URL = pg.getConnectionUri().replace('tisi_owner', 'tisi_app');   // тесты работают ПОД tisi_app (RLS!)
}, 120_000);

export async function withOrg<T>(fn: (org: TestOrg) => Promise<T>): Promise<T> {
  const org = await factories.organization();                    // своя организация на тест → нет взаимного влияния
  return fn(org);
}
```

### 17.2. Автоматические кросс-арендные тесты

```ts
// test/tenancy/cross-tenant.spec.ts
const routes = collectRoutes(app);                    // все маршруты Nest + метаданные @RequirePermission/@Public
const seed = await seedTwoTenants();                  // org A и org B с полным набором сущностей (фабрики для каждого ресурса)

describe.each(routes.filter((r) => !r.isPublic))('$method $path', (route) => {
  it('пользователь org B не видит и не меняет объекты org A', async () => {
    const tokenB = await seed.tokenFor('B', 'owner');  // максимальные права в своей организации
    const req = buildRequest(route, seed.idsOf('A'));  // подставляет id объектов org A во все path/query/body-параметры *_id
    const res = await http(app)[route.method](req.path).set('Authorization', `Bearer ${tokenB}`).send(req.body);
    if (route.method === 'get' && route.isList) {
      expect(res.status).toBe(200);
      expect(collectIds(res.body)).not.toIncludeAnyMembers(seed.allIdsOf('A'));
    } else {
      expect([404, 422]).toContain(res.status);       // 404 — объект; 422 REFERENCED_ENTITY_MISSING — составной FK на чужой id
      expect(JSON.stringify(res.body)).not.toMatch(seed.secretMarkersOf('A'));  // ФИО-маркеры org A не утекли в ошибку
    }
  });
});

it('каждый маршрут покрыт фабрикой (новый ресурс без фабрики валит тест)', () => {
  expect(routes.filter((r) => !seed.canBuild(r))).toEqual([]);
});
```

Плюс SQL-тесты RLS (`test/tenancy/rls.spec.ts`): для каждой таблицы с `organization_id` (список из `information_schema.columns`) проверяется `relrowsecurity AND relforcerowsecurity`, наличие политики `tenant_isolation`, что `SELECT` без `app.organization_id` возвращает 0 строк, а `INSERT` с чужим `organization_id` падает с `42501`. Таблица без RLS, не входящая в явный allowlist (`users`, `platform.*`, `auth_events`, `refresh_tokens`…), валит сборку.

### 17.3. Тест конкурентной записи

```ts
it('из 50 параллельных записей на один слот врача проходит ровно одна', async () => withOrg(async (org) => {
  const body = org.appointmentBody({ doctor_id: org.doctor.id, start: '2026-12-07T05:00:00Z', end: '2026-12-07T05:45:00Z' });
  const results = await Promise.all(Array.from({ length: 50 }, () =>
    org.api.post('/api/v1/appointments').set('Idempotency-Key', randomUUID()).send(body)));
  expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  expect(results.filter((r) => r.status === 409 && r.body.code === 'APPOINTMENT_CONFLICT')).toHaveLength(49);
}));
```

### 17.4. Архитектурные тесты

- Каждый маршрут имеет `@RequirePermission` или `@Public`/`@AuthenticatedOnly` (иначе приложение не стартует, тест это проверяет).
- Каждое `x-permission` существует в `platform.permissions` и в user-roles.md (сверка с `@tisi/contracts/permissions`).
- Нет импортов приватных частей чужих модулей; нет циклов.
- Каждая очередь из канонического списка имеет процессор и метрики; каждый cron из списка зарегистрирован.

---

## 18. Прочие сквозные механизмы

| Механизм | Реализация |
|---|---|
| Время | `Clock` (инъекция) — в тестах фиксированное; все `timestamptz` в UTC; локальные границы дня считаются через `@date-fns/tz` по `branches.timezone` (D-010) |
| Нумерация документов | `NumberingService.next(tx, key, branchId?)` → `UPDATE number_sequences … RETURNING` в транзакции документа (database-design §2.5) |
| Деньги | `Prisma.Decimal`/decimal.js; в JSON — строки; сумма счёта = сумма округлённых строк (D-006) |
| Проекции | `ToothStateProjector`, `patient_balances` (триггер), `stock_balances` — пересчёт в той же транзакции; ночная сверка `projections-verify` с алертом при расхождении |
| Блокировка карточки | `RealtimeModule`: при открытии карточки на редактирование SPA шлёт `patient.lock`; ключ Redis 60 с; другим участникам комнаты `org:{org}:patient:{id}` уходит `patient.locked_by` (информационно — запись всё равно защищена `version`) |
| Healthchecks | `live` — процесс жив; `ready` — PG (SELECT 1 через пул), Redis PING, для worker — подключение к очередям; api не «ready», пока не прогреты JWKS и каталог прав |
| Graceful shutdown | SIGTERM → перестать принимать соединения (readiness=false), дождаться активных запросов (25 с), закрыть Socket.IO с `reason: server_shutdown` (клиент переподключается к другому поду), закрыть пулы |
| Версионирование API | `app.enableVersioning({ type: VersioningType.URI })`, `/api/v1`; deprecated-маршруты помечаются декоратором `@Deprecated(sunset)` → заголовки `Deprecation`/`Sunset` |
| Безопасность HTTP | helmet (CSP для API — `default-src 'none'`), CORS только `app.tisi.kz`/`book.tisi.kz` и origin ячейки, лимит тела 1 МБ (JSON), `trust proxy` = адрес балансировщика |

---

## 19. Открытые вопросы

1. **Prisma и `tstzrange`/`EXCLUDE`**: доля raw SQL в AppointmentsModule, EmployeesModule (смены) и отчётах высока. Если после первых двух месяцев она превысит ~30 % запросов модуля — пересмотреть выбор в пользу Drizzle для этих модулей (ADR в system-architecture.md). Решение — CTO, по метрике из кода (подсчёт `$queryRaw`).
2. **Транзакция на весь запрос** удерживает соединение PgBouncer всё время обработки. Для MVP приемлемо (короткие обработчики); при росте — перевести GET-эндпоинты на «транзакцию на запрос к БД» (batch `$transaction([set_config, query])`) с замером p95.
3. **Presigned PUT vs POST** (§16.1): нужна поправка api-specification §1.11 и проверка, поддерживает ли выбранный S3-провайдер в РК POST-policy и `x-amz-checksum-sha256`.
4. **HEIC**: конвертация на клиенте или собственный образ libvips с HEVC (лицензионные вопросы кодека).
5. **Хэш-цепочка аудита** требует сериализации вставок в пределах организации (`pg_advisory_xact_lock` или DMP-39). Нужен нагрузочный замер: при > 50 записей аудита/с на организацию — асинхронное вычисление цепочки воркером.
6. **Webkassa/ReKassa API**: публичной документации в research нет; адаптер проектируется по интерфейсу integrations.md, детали — после получения доступа партнёра.
7. **Требования МЗ РК к журналированию и хранению** (ДСМ-80 с изменениями № 79 от 17.07.2026 — содержание не раскрыто, ../../research/raw-market.md §3.4) могут потребовать дополнительных полей аудита и форматов выгрузки — RegulatoryModule спроектирован как расширяемый, но объём работ неизвестен.
8. **Маскирование имён в календаре** (`hide_other_doctors_patients`) в WS требует двух вариантов события; альтернатива — слать в WS только id и `version`, а данные клиент дочитывает REST-ом (проще, но +1 запрос). Решение — после замера нагрузки календаря.
9. **Роль `tisi_relay` с доступом ко всем строкам `outbox_events`** — единственное место кросс-арендного чтения в рантайме кроме `app_private.*`-функций; требует ревью безопасности (threat-model.md).

---

## 20. Предложения к модели данных

> Изменения, которые нужны бэкенду и смежным документам серии, но отсутствуют в [database-design.md](database-design.md). Сам database-design.md этим документом не меняется; после согласования архитектором БД предложения переносятся туда. Нумерация DMP — общая для всех документов 05-architecture.

### DMP-01. `processed_events` — inbox идемпотентности обработчиков

**Зачем:** at-least-once доставка из outbox (§10.2–10.3); повтор задачи `domain-events` не должен повторно отправить сообщение или дважды начислить зарплату. **Кто:** OutboxModule, все подписчики.

```sql
CREATE TABLE processed_events (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  handler         text NOT NULL,                 -- 'messaging.ScheduleRemindersOnAppointmentCreated'
  event_id        uuid NOT NULL,                 -- outbox_events.id
  processed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (handler, event_id)
) PARTITION BY RANGE (processed_at);             -- месячные партиции, хранение 45 дней (> хранения outbox 30 дней)
-- RLS по шаблону §1.5; GRANT INSERT, SELECT TO tisi_worker
```

### DMP-02. Расширение `outbox_events`

**Зачем:** маршрутизация в WS-комнаты филиала без разбора payload, корреляция с запросом и трейсом, отложенные события, диагностика, дешёвый поиск неопубликованных. **Кто:** OutboxModule, RealtimeModule, system-architecture.md.

```sql
ALTER TABLE outbox_events
  ADD COLUMN branch_id     uuid NULL,
  ADD COLUMN request_id    text NULL,
  ADD COLUMN trace_context jsonb NULL,
  ADD COLUMN available_at  timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN last_error    text NULL;
-- Пересоздание как партиционированной по created_at (месяц); PK (id, created_at)
CREATE INDEX ix_outbox_events__unpublished ON outbox_events (available_at, created_at) WHERE published_at IS NULL;
-- RLS: tenant_isolation для tisi_app (только INSERT); отдельная политика для роли tisi_relay (DMP-38):
CREATE POLICY relay_all ON outbox_events TO tisi_relay USING (true) WITH CHECK (true);
```

### DMP-03. `call_logs` — журнал звонков (TelephonyModule, этап B)

```sql
CREATE TABLE call_logs (
  -- std
  branch_id                 uuid NULL,
  integration_connection_id uuid NOT NULL,             -- FK (organization_id, id) → integration_connections
  provider                  text NOT NULL CHECK (provider IN ('binotel','zadarma','beeline_cloud_pbx','sipuni','other')),
  provider_call_id          text NOT NULL,
  direction                 text NOT NULL CHECK (direction IN ('inbound','outbound','internal')),
  from_number               varchar(16) NOT NULL,      -- E.164
  to_number                 varchar(16) NOT NULL,
  employee_id               uuid NULL,                 -- по external_resource_mappings (внутренний номер)
  patient_id                uuid NULL,
  lead_id                   uuid NULL,
  status                    text NOT NULL CHECK (status IN ('ringing','answered','missed','busy','failed','voicemail')),
  started_at                timestamptz NOT NULL,
  answered_at               timestamptz NULL,
  ended_at                  timestamptz NULL,
  duration_sec              int NULL,
  recording_file_id         uuid NULL,                 -- запись скачивается в наше S3 (локализация), если разрешено настройкой
  recording_external_url    text NULL,                 -- если клиника хранит записи у провайдера
  click_to_call_by          uuid NULL,                 -- membership, инициировавший звонок из карточки
  task_id                   uuid NULL,                 -- задача «перезвонить» при пропущенном
  CONSTRAINT ux_call_logs__provider_call UNIQUE (organization_id, provider, provider_call_id)
);
CREATE INDEX ix_call_logs__patient ON call_logs (organization_id, patient_id, started_at DESC);
CREATE INDEX ix_call_logs__from ON call_logs (organization_id, from_number, started_at DESC);
```

### DMP-04. `regulatory_submissions`, `regulatory_exchange_log` (RegulatoryModule, REG)

**Зачем:** D-013 требует очередь отправки и журнал обмена с национальными системами; объём (ЭПЗ/ЕПС/DAMUMED) уточняется с МЗ/РЦЭЗ, поэтому структура обобщённая.

```sql
CREATE TABLE regulatory_submissions (
  -- std
  system          text NOT NULL CHECK (system IN ('epz','eps','damumed','other')),  -- список уточняется
  document_kind   text NOT NULL,              -- 'dental_card_form', 'visit_record', ... (по требованиям МЗ)
  entity_type     text NOT NULL,              -- 'medical_record','performed_procedure','patient'
  entity_id       uuid NOT NULL,
  entity_version  int NULL,                   -- версия медзаписи, которая отправлена
  patient_id      uuid NULL,
  status          text NOT NULL CHECK (status IN ('pending','sending','accepted','rejected','failed','cancelled')),
  payload_hash    bytea NOT NULL,
  signature_id    uuid NULL,                  -- ЭЦП врача/организации, если требуется
  external_id     text NULL,
  attempts        int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NULL,
  last_error      text NULL,
  accepted_at     timestamptz NULL,
  CONSTRAINT ux_regsub__entity UNIQUE (organization_id, system, entity_type, entity_id, entity_version)
);
CREATE TABLE regulatory_exchange_log (       -- std-log, append-only, партиции по месяцам
  submission_id   uuid NOT NULL,
  direction       text NOT NULL CHECK (direction IN ('request','response','callback')),
  http_status     int NULL,
  body_encrypted  bytea NULL,                 -- тело обмена содержит медданные → шифруется DEK организации
  body_hash       bytea NOT NULL,
  duration_ms     int NULL
);
```

### DMP-05. `inbound_webhook_events` — сырые входящие вебхуки

**Зачем:** API отвечает провайдеру 200 за миллисекунды, обработка — в `webhooks-inbound`; дедупликация повторов провайдера; разбор инцидентов. **Кто:** IntegrationsModule, PaymentsModule, MessagingModule, TelephonyModule.

```sql
CREATE TABLE inbound_webhook_events (
  id                        uuid PRIMARY KEY DEFAULT uuidv7(),
  organization_id           uuid NOT NULL,            -- определяется по connection_id из URL /hooks/{provider}/{connection_id}
  integration_connection_id uuid NULL,                -- или message_channels.id для мессенджеров
  message_channel_id        uuid NULL,
  provider                  text NOT NULL,
  external_event_id         text NULL,                -- id события провайдера (если есть)
  event_type                text NULL,
  signature_valid           boolean NOT NULL,
  payload                   jsonb NOT NULL,           -- может содержать ПДн (телефон) → хранение 30 дней
  received_at               timestamptz NOT NULL DEFAULT now(),
  processed_at              timestamptz NULL,
  status                    text NOT NULL DEFAULT 'received' CHECK (status IN ('received','processed','ignored','failed')),
  error                     text NULL,
  CONSTRAINT ux_iwe__dedupe UNIQUE (organization_id, provider, external_event_id)
) PARTITION BY RANGE (received_at);
```

### DMP-06. Глобальный каталог ячеек (отдельная БД `tisi_directory`, вне ячеек)

**Зачем:** маршрутизация `org slug → cell` для онлайн-записи и входа без хранения ПДн вне страны (D-005). **Кто:** multi-tenancy.md, system-architecture.md, AuthModule.

```sql
CREATE TABLE platform.cell_directory (
  organization_id uuid PRIMARY KEY,
  slug            citext NOT NULL UNIQUE,
  cell_code       text NOT NULL CHECK (cell_code IN ('kz1','uz1','kg1')),
  status          text NOT NULL CHECK (status IN ('active','suspended','deleted','migrating')),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE platform.user_directory (
  email_hmac  bytea NOT NULL,                  -- HMAC-SHA256(lower(email), directory_key); сам email не хранится
  cell_code   text NOT NULL,
  PRIMARY KEY (email_hmac, cell_code)
);
```

### DMP-07. `support_access_grants`, `support_sessions`

**Зачем:** единственное поле `organizations.support_access_until` не даёт объёма (только чтение/полный), причины, истории и отзыва; аудит требует ссылку на грант. **Кто:** PlatformAdminModule, AuthModule, AuditModule, multi-tenancy.md.

```sql
CREATE TABLE support_access_grants (
  -- std (organization_id = организация, давшая доступ)
  granted_by_membership_id uuid NOT NULL,
  scope        text NOT NULL CHECK (scope IN ('read_only','full')),
  include_medical boolean NOT NULL DEFAULT false,   -- доступ к медзаписям — отдельная явная галочка владельца
  reason       text NOT NULL,                       -- номер обращения поддержки
  expires_at   timestamptz NOT NULL CHECK (expires_at <= created_at + interval '7 days'),
  revoked_at   timestamptz NULL,
  revoked_by   uuid NULL
);
CREATE TABLE support_sessions (                     -- std-log
  grant_id        uuid NOT NULL,
  platform_user_id uuid NOT NULL,                   -- users.is_platform_admin = true
  started_at      timestamptz NOT NULL,
  ended_at        timestamptz NULL,
  ip              inet NOT NULL,
  user_agent      text
);
-- organizations.support_access_until сохраняется как денормализация max(expires_at) активных грантов
```

### DMP-08. `fiscal_devices` — облачные ККМ

**Зачем:** `cash_registers.fiscal_device_id` ссылается на несуществующую таблицу; нужны регистрационные данные ККМ и состояние смены ККМ (отличается от кассовой смены клиники). **Кто:** FiscalModule, integrations.md.

```sql
CREATE TABLE fiscal_devices (
  -- std, arch
  cash_register_id          uuid NOT NULL,
  integration_connection_id uuid NOT NULL,           -- учётные данные Webkassa/ReKassa
  provider                  text NOT NULL CHECK (provider IN ('webkassa','rekassa','other')),
  registration_number       text NOT NULL,           -- РНМ (регистрационный номер ККМ в КГД)
  factory_number            text NULL,               -- ЗНМ
  provider_cashbox_id       text NOT NULL,           -- идентификатор кассы у провайдера
  taxation_mode             text NULL,               -- режим налогообложения для чека
  vat_payer                 boolean NOT NULL DEFAULT false,
  shift_state               text NOT NULL DEFAULT 'closed' CHECK (shift_state IN ('open','closed','unknown')),
  shift_opened_at           timestamptz NULL,
  status                    text NOT NULL CHECK (status IN ('active','error','disabled')),
  last_error                text NULL,
  CONSTRAINT ux_fiscal_devices__register UNIQUE (organization_id, cash_register_id) -- одна ККМ на кассу
);
ALTER TABLE cash_registers ADD CONSTRAINT fk_cash_registers__fiscal_device
  FOREIGN KEY (organization_id, fiscal_device_id) REFERENCES fiscal_devices (organization_id, id);
ALTER TABLE fiscal_receipts ADD COLUMN fiscal_device_id uuid NULL;
```

### DMP-09. `payment_intents` — онлайн-оплата (Kaspi, эквайринг)

**Зачем:** `payments.status='pending'` смешивает «намерение оплатить» и «деньги пришли»; для Kaspi QR/счёта Kaspi/ссылки эквайринга нужен объект с QR-payload, сроком жизни и сверкой. **Кто:** PaymentsModule, integrations.md, frontend (ожидание оплаты).

```sql
CREATE TABLE payment_intents (
  -- std
  branch_id                 uuid NOT NULL,
  patient_id                uuid NOT NULL,
  invoice_id                uuid NULL,
  integration_connection_id uuid NOT NULL,
  provider                  text NOT NULL CHECK (provider IN ('kaspi_qr','kaspi_invoice','halyk_epay','forte_pay','other')),
  amount                    numeric(14,2) NOT NULL CHECK (amount > 0),
  currency                  char(3) NOT NULL,
  status                    text NOT NULL CHECK (status IN ('created','awaiting','paid','expired','cancelled','failed')),
  provider_ref              text NULL,
  qr_payload                text NULL,
  payment_url               text NULL,
  expires_at                timestamptz NOT NULL,
  paid_at                   timestamptz NULL,
  payment_id                uuid NULL,              -- созданный payments после подтверждения провайдера
  idempotency_key           text NOT NULL,
  CONSTRAINT ux_payment_intents__provider_ref UNIQUE (organization_id, provider, provider_ref),
  CONSTRAINT ux_payment_intents__idem UNIQUE (organization_id, idempotency_key)
);
```

### DMP-10. `organization_data_keys` — ключи шифрования организации

**Зачем:** database-design §15 упоминает «ключ данных организации, обёрнутый мастер-ключом» и pepper для `iin_hash`, но таблицы нет. **Кто:** CryptoService (§14), data-protection.md.

```sql
CREATE TABLE organization_data_keys (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  key_version     smallint NOT NULL,
  purpose         text NOT NULL CHECK (purpose IN ('dek','pepper')),
  wrapped_key     bytea NOT NULL,                -- зашифрован мастер-ключом (KMS)
  kms_key_id      text NOT NULL,
  status          text NOT NULL CHECK (status IN ('active','decrypt_only','destroyed')),
  created_at      timestamptz NOT NULL DEFAULT now(),
  rotated_at      timestamptz NULL,
  PRIMARY KEY (organization_id, purpose, key_version)
);
-- RLS; уничтожение ключа (crypto-shredding) — часть процедуры удаления организации (multi-tenancy.md)
```

### DMP-11. `push_subscriptions` — WebPush сотрудников

**Зачем:** `notification_preferences.push` есть, а хранить подписки браузера негде. **Кто:** NotificationsModule, frontend-architecture.md.

```sql
CREATE TABLE push_subscriptions (
  -- std
  membership_id uuid NOT NULL,
  endpoint      text NOT NULL,
  p256dh        text NOT NULL,
  auth_secret   text NOT NULL,
  user_agent    text NULL,
  last_success_at timestamptz NULL,
  failed_count  int NOT NULL DEFAULT 0,
  revoked_at    timestamptz NULL,
  CONSTRAINT ux_push_subscriptions__endpoint UNIQUE (organization_id, endpoint)
);
```

### DMP-12. Офлайн-автосохранение черновиков медзаписей

**Зачем:** frontend сохраняет черновик в IndexedDB и досылает при восстановлении сети; нужна дедупликация отправок и обнаружение конфликта (черновик основан на устаревшей версии). **Кто:** MedicalRecordsModule, frontend-architecture.md.

```sql
ALTER TABLE medical_record_versions
  ADD COLUMN client_draft_id uuid NULL,     -- uuid, сгенерированный клиентом для каждого снимка
  ADD COLUMN base_version    int  NULL;     -- версия, на которой основан снимок
CREATE UNIQUE INDEX ux_mrv__client_draft ON medical_record_versions (medical_record_id, client_draft_id)
  WHERE client_draft_id IS NOT NULL;
-- Правило: draft_snapshot с base_version < current_version и другим автором → 409 VERSION_CONFLICT, клиент показывает diff
```

### DMP-13. `appointments.doctor_overlap_allowed`

Поле упомянуто в тексте database-design §8.1, но отсутствует в таблице полей. Добавить: `doctor_overlap_allowed boolean NOT NULL DEFAULT false`; значение `true` выставляется сервисом только при настройке организации `allow_double_booking_for_doctor` и наличии ассистента/второго кресла. Используется в предикате `ex_appointments__doctor_overlap` (§7.7).

### DMP-14. Подтверждение действий ассистента врачом

**Зачем:** user-roles §3.5, сноска 10: ассистент вносит «от имени врача», запись требует подтверждения; полей нет. **Кто:** ProceduresModule, TreatmentPlansModule, DentalChartModule.

```sql
ALTER TABLE performed_procedures
  ADD COLUMN needs_doctor_confirmation boolean NOT NULL DEFAULT false,
  ADD COLUMN confirmed_by uuid NULL, ADD COLUMN confirmed_at timestamptz NULL;
ALTER TABLE treatment_plan_items
  ADD COLUMN needs_doctor_confirmation boolean NOT NULL DEFAULT false,
  ADD COLUMN confirmed_by uuid NULL, ADD COLUMN confirmed_at timestamptz NULL;
-- dental_chart_events append-only → подтверждение отдельным событием:
ALTER TABLE dental_chart_events DROP CONSTRAINT ck_dental_chart_events__event_type,
  ADD CONSTRAINT ck_dental_chart_events__event_type CHECK (event_type IN
    ('observation','diagnosis','procedure','plan','correction','import','confirmation'));
ALTER TABLE dental_chart_events ADD COLUMN confirms_event_id uuid NULL;   -- для event_type='confirmation'
-- Счёт по неподтверждённой процедуре: разрешён/запрещён настройкой organizations.settings.require_doctor_confirmation_before_invoice
```

### DMP-15. Источник файлов и агенты устройств

**Зачем:** приём снимков от рентген-ПО (папка-наблюдатель) и интраоральных камер (integrations.md), результат антивируса. **Кто:** FilesModule, integrations.md.

```sql
ALTER TABLE files
  ADD COLUMN source text NOT NULL DEFAULT 'upload'
    CHECK (source IN ('upload','xray_bridge','intraoral_camera','import','generated')),
  ADD COLUMN device_agent_id uuid NULL,
  ADD COLUMN scan_result text NULL;            -- 'clean' | сигнатура ClamAV
CREATE TABLE device_agents (
  -- std, arch
  branch_id     uuid NOT NULL,
  name          text NOT NULL,                 -- «Рентген каб. 2»
  type          text NOT NULL CHECK (type IN ('xray_bridge','camera_bridge')),
  token_hash    bytea NOT NULL UNIQUE,         -- токен агента (показывается один раз)
  watch_config  jsonb NOT NULL DEFAULT '{}',   -- маски файлов, правило сопоставления с пациентом
  agent_version text NULL,
  last_seen_at  timestamptz NULL,
  status        text NOT NULL CHECK (status IN ('active','offline','revoked'))
);
```

### DMP-16. `usage_counters` — потребление и квоты

**Зачем:** лимиты тарифа (хранилище 20/50/100 ГБ, активные врачи, D-011), пакеты сообщений, защита от noisy neighbor. **Кто:** SubscriptionsModule, FilesModule, MessagingModule, multi-tenancy.md.

```sql
CREATE TABLE usage_counters (
  organization_id uuid NOT NULL REFERENCES organizations(id),
  metric          text NOT NULL CHECK (metric IN ('storage_bytes','messages_sms','messages_whatsapp','messages_telegram',
                                                  'messages_email','active_doctors','api_calls','pdf_rendered','ai_analyses')),
  period          date NOT NULL,              -- первый день месяца; для storage_bytes — '1970-01-01' (текущее значение)
  value           bigint NOT NULL DEFAULT 0,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, metric, period)
);
-- Инкремент: INSERT … ON CONFLICT DO UPDATE SET value = usage_counters.value + EXCLUDED.value
```

### DMP-17. `accounting_exports` — выгрузки в 1С (этап B)

```sql
CREATE TABLE accounting_exports (
  -- std
  branch_id      uuid NULL,
  period_start   date NOT NULL,
  period_end     date NOT NULL,
  target         text NOT NULL CHECK (target IN ('1c_accounting_kz','csv_generic')),
  format         text NOT NULL CHECK (format IN ('enterprise_data_xml','xlsx','csv')),
  scope          text[] NOT NULL,             -- {'sales','payments','refunds','expenses','cash'}
  status         text NOT NULL CHECK (status IN ('queued','running','completed','failed')),
  file_id        uuid NULL,
  stats          jsonb NULL,                  -- количество документов, суммы — для сверки бухгалтером
  error          text NULL,
  CHECK (period_end >= period_start)
);
```

### DMP-18. `external_resource_mappings` — сопоставление внешних идентификаторов

**Зачем:** агрегаторы онлайн-записи (врач/услуга/филиал у партнёра), телефония (внутренний номер ↔ сотрудник), 1С (контрагенты, номенклатура). **Кто:** IntegrationsModule, TelephonyModule, ImportExportModule.

```sql
CREATE TABLE external_resource_mappings (
  -- std
  integration_connection_id uuid NOT NULL,
  entity_type  text NOT NULL CHECK (entity_type IN ('employee','service','branch','chair','patient','payment_method','inventory_item')),
  entity_id    uuid NOT NULL,
  external_id  text NOT NULL,
  meta         jsonb NULL,
  CONSTRAINT ux_erm__external UNIQUE (organization_id, integration_connection_id, entity_type, external_id),
  CONSTRAINT ux_erm__entity   UNIQUE (organization_id, integration_connection_id, entity_type, entity_id)
);
```

### DMP-19. `ai_analyses` (AiModule, этап C)

```sql
CREATE TABLE ai_analyses (
  -- std
  file_id           uuid NOT NULL,
  patient_id        uuid NOT NULL,
  provider          text NOT NULL CHECK (provider IN ('diagnocat','other')),
  status            text NOT NULL CHECK (status IN ('queued','sent','processing','completed','failed','cancelled')),
  external_study_id text NULL,
  result            jsonb NULL,               -- находки по зубам; в медкарту — только после явного подтверждения врачом
  report_file_id    uuid NULL,
  requested_by      uuid NOT NULL,
  consent_document_id uuid NULL,             -- согласие пациента на передачу снимка третьей стороне (если требуется)
  cost              numeric(10,2) NULL,
  error             text NULL
);
```

### DMP-20. `platform.tenant_deletions` — журнал удаления организаций

```sql
CREATE TABLE platform.tenant_deletions (
  organization_id uuid PRIMARY KEY,
  slug_hash       bytea NOT NULL,             -- без названия и ПДн
  requested_at    timestamptz NOT NULL,
  requested_by_user_id uuid NOT NULL,
  final_export_file_key text NULL,            -- путь архива, выданного владельцу (удаляется через 30 дней)
  purged_at       timestamptz NULL,
  purge_stats     jsonb NULL,                 -- {"patients": 1234, "files_bytes": …}
  keys_destroyed_at timestamptz NULL          -- crypto-shredding DMP-10
);
```

### DMP-21. `import_id` для отката импорта

database-design §17.2 пишет «импортированные строки помечены `import_id` в `meta`», но поля `meta` в таблицах нет. Добавить `import_id uuid NULL` (FK `(organization_id, import_id) → data_imports`) и частичный индекс `WHERE import_id IS NOT NULL` в: `patients`, `patient_contacts`, `appointments`, `appointment_services`, `services`, `service_categories`, `price_list_items`, `patient_ledger_entries`. Откат (`status='rolled_back'`) разрешён, только если на импортированные строки не ссылаются более поздние документы (проверка в `ImportExportModule`); для журналов откат — сторно-записями, не удалением.

### DMP-22. Внешние учётные записи каналов и подключений

```sql
ALTER TABLE integration_connections
  ADD COLUMN branch_id uuid NULL,                     -- ККМ, эквайринг, телефония часто на уровне филиала
  ADD COLUMN external_account_id text NULL,           -- Kaspi merchant id, Binotel company id
  ADD COLUMN webhook_secret_encrypted bytea NULL;
ALTER TABLE message_channels
  ADD COLUMN external_account_id text NULL,           -- WABA phone_number_id, Telegram bot id
  ADD COLUMN webhook_secret_encrypted bytea NULL,     -- verify token / app secret для проверки подписи
  ADD COLUMN quality_rating text NULL;                -- рейтинг номера WhatsApp (GREEN/YELLOW/RED)
CREATE UNIQUE INDEX ux_message_channels__external ON message_channels (channel, provider, external_account_id)
  WHERE external_account_id IS NOT NULL;               -- глобально: входящий вебхук → организация
```

### DMP-23. Ячейка и резидентность в `organizations`

```sql
ALTER TABLE organizations
  ADD COLUMN cell_code text NOT NULL DEFAULT 'kz1' CHECK (cell_code IN ('kz1','uz1','kg1')),
  ADD COLUMN data_residency_country char(2) NOT NULL DEFAULT 'KZ';
```

Значение неизменно после создания; перенос организации между ячейками — отдельная процедура (multi-tenancy.md), `cell_directory.status='migrating'`.

### DMP-24. Аудит действий платформы и поддержки

```sql
ALTER TABLE audit.audit_logs DROP CONSTRAINT ck_audit_logs__actor_type,
  ADD CONSTRAINT ck_audit_logs__actor_type CHECK (actor_type IN ('user','system','support','api_key','patient','platform_admin'));
ALTER TABLE audit.audit_logs ADD COLUMN support_grant_id uuid NULL;   -- DMP-07
```

### DMP-25. Индивидуальные лимиты арендатора (noisy neighbor)

```sql
ALTER TABLE organizations ADD COLUMN limits jsonb NOT NULL DEFAULT '{}';
-- Zod-схема OrganizationLimits: { api_rpm?: int, heavy_rpm?: int, export_per_day?: int, ws_connections?: int,
--   messages_per_hour?: int, max_parallel_imports?: int } — переопределяет значения api-specification §1.10 (Enterprise)
```

### DMP-28. `messenger_bindings` — привязка пациента к чату мессенджера

**Зачем:** Telegram-бот не может написать по номеру телефона — нужен `chat_id` после `/start` с deep-link; для WhatsApp — фиксация WA ID и окна обслуживания 24 ч. **Кто:** MessagingModule, integrations.md.

```sql
CREATE TABLE messenger_bindings (
  -- std
  channel_id        uuid NOT NULL,                    -- message_channels
  patient_id        uuid NOT NULL,
  external_user_id  text NOT NULL,                    -- Telegram user id / WhatsApp wa_id
  chat_id           text NULL,
  phone_verified    boolean NOT NULL DEFAULT false,   -- пациент поделился контактом в боте
  linked_at         timestamptz NOT NULL DEFAULT now(),
  unlinked_at       timestamptz NULL,
  last_inbound_at   timestamptz NULL,                 -- для окна обслуживания WhatsApp (24 ч)
  CONSTRAINT ux_messenger_bindings__ext UNIQUE (organization_id, channel_id, external_user_id)
);
```

### DMP-29. `organization_id`, составные FK и RLS для связующих таблиц и проекций

**Проблема:** в database-design часть связующих таблиц описана без `organization_id`, что противоречит §1.3 (составные FK) и §1.5 (RLS на каждой арендной таблице): `employee_specializations`, `employee_branches`, `patient_tag_links`, `document_signatures`, `inventory_item_warehouse_settings`, `notification_preferences`, `stock_transfer_items`, `inventory_count_items`; у `tooth_states` PK `(patient_id, tooth)` не позволяет составной FK.

**Предложение:** во всех перечисленных таблицах — `organization_id uuid NOT NULL`, составные FK `(organization_id, <fk>)`, RLS по шаблону; `tooth_states` — PK `(organization_id, patient_id, tooth)`; `patient_balances` — см. DMP-34.

### DMP-30. Поля `stock_transfer_items`

```sql
CREATE TABLE stock_transfer_items (
  -- std
  transfer_id       uuid NOT NULL,             -- FK (organization_id, transfer_id) → stock_transfers ON DELETE CASCADE (только draft)
  item_id           uuid NOT NULL,
  batch_id          uuid NULL,
  quantity          numeric(12,3) NOT NULL CHECK (quantity > 0),     -- в базовых единицах
  received_quantity numeric(12,3) NULL CHECK (received_quantity >= 0),
  unit_cost         numeric(14,4) NULL,        -- фиксируется при отправке (себестоимость партии)
  discrepancy_reason text NULL,
  sort              int NOT NULL DEFAULT 0
);
```

### DMP-31. Поля `inventory_count_items`

```sql
CREATE TABLE inventory_count_items (
  -- std
  count_id      uuid NOT NULL,                 -- FK → inventory_counts
  item_id       uuid NOT NULL,
  batch_id      uuid NULL,
  expected_qty  numeric(12,3) NOT NULL,        -- снимок stock_balances на started_at
  counted_qty   numeric(12,3) NULL,            -- NULL = ещё не посчитано
  difference    numeric(12,3) GENERATED ALWAYS AS (counted_qty - expected_qty) STORED,
  counted_by    uuid NULL,
  counted_at    timestamptz NULL,
  adjustment_movement_id uuid NULL,            -- stock_movements(inventory_adjustment) при завершении
  CONSTRAINT ux_ici__line UNIQUE NULLS NOT DISTINCT (count_id, item_id, batch_id)
);
```

### DMP-32. Поля `custom_diagnoses`

```sql
CREATE TABLE custom_diagnoses (
  -- std, arch
  icd10_code   text NULL,                      -- привязка к МКБ-10 (FK → platform.diagnosis_codes.code), если есть
  title        jsonb NOT NULL,                 -- i18n {"ru": "...", "kk": "..."}
  applies_to   text NOT NULL DEFAULT 'tooth' CHECK (applies_to IN ('tooth','surface','jaw','mouth','patient')),
  specialization_id uuid NULL,
  is_shared    boolean NOT NULL DEFAULT true,
  owner_employee_id uuid NULL,                 -- личная формулировка врача
  sort         int NOT NULL DEFAULT 0
);
```

### DMP-33. Область действия `units`

`units` описана как «глобальный + арендный справочник», что несовместимо с шаблоном RLS (`organization_id NOT NULL`). Предложение: `platform.units` (глобальные `pcs`, `ml`, `g`, `pack`, `capsule`, `carpule`; `code` PK, `name jsonb`) + арендная `units` (std, arch; `code`, `name`; `UNIQUE(organization_id, code)`); ссылки из `inventory_items.base_unit_id/purchase_unit_id` — на арендную `units`, куда при создании организации копируются глобальные (как с ролями). Это сохраняет единый шаблон RLS и составные FK.

### DMP-34. `patient_balances` — арендный ключ и разрез по филиалам

Сейчас: `patient_balances (patient_id PK, balance, debt, deposit, updated_at)` — без `organization_id`. При этом финансы ведутся по филиалам (`patient_ledger_entries.branch_id`), а отчёты филиала показывают долги «своих» пациентов.

```sql
CREATE TABLE patient_balances (
  organization_id uuid NOT NULL,
  patient_id      uuid NOT NULL,
  balance         numeric(14,2) NOT NULL DEFAULT 0,
  debt            numeric(14,2) GENERATED ALWAYS AS (GREATEST(balance, 0)) STORED,
  deposit         numeric(14,2) GENERATED ALWAYS AS (GREATEST(-balance, 0)) STORED,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, patient_id)
);
CREATE TABLE patient_branch_balances (        -- разрез для отчётов филиала; сумма по филиалам = patient_balances.balance
  organization_id uuid NOT NULL, patient_id uuid NOT NULL, branch_id uuid NOT NULL,
  balance numeric(14,2) NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, patient_id, branch_id)
);
```

### DMP-35. Уникальность номеров документов и ключи нумерации

- Добавить `UNIQUE (organization_id, number)` (или `(organization_id, branch_id, number)` при нумерации по филиалам) для `payments`, `refunds`, `treatment_plans`, `leads`, `lab_orders`, `purchase_orders`, `stock_transfers`, `documents` (где `number IS NOT NULL`) — в database-design уникальность указана только для `invoices` и `patients.card_number`.
- `number_sequences`: PK `(organization_id, sequence_key)` не допускает нумерацию по филиалам при `branch_id`; заменить на `id uuid PK` + `UNIQUE NULLS NOT DISTINCT (organization_id, sequence_key, branch_id)`.
- Расширить список `sequence_key`: + `document`, `lab_order`, `stock_transfer`, `expense`, `accounting_export`.

### DMP-36. Область уникальности `outbound_messages.dedupe_key`

`dedupe_key UNIQUE` глобально — ключ вида `rule:appointment:offset` может совпасть между организациями (uuid правила уникален, но ключи системных напоминаний без правила — нет). Заменить на `UNIQUE (organization_id, dedupe_key)` (`ux_outbound_messages__dedupe`).

### DMP-37. `immutable_unaccent` для `patients.search_vector`

`unaccent()` объявлена `STABLE`, а генерируемые колонки требуют `IMMUTABLE`-функций — DDL из database-design §6.1 не применится. Предложение:

```sql
CREATE FUNCTION public.immutable_unaccent(text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
  AS $$ SELECT public.unaccent('public.unaccent'::regdictionary, $1) $$;
-- search_vector GENERATED ALWAYS AS (to_tsvector('simple', immutable_unaccent(...))) STORED
-- то же для триграммного индекса ix_patients__org_name_trgm (выражение через immutable_unaccent)
```

### DMP-38. Роли и функции для кросс-арендного доступа

**Проблема:** ряд операций легитимно выполняется до/вне контекста арендатора: поиск организации по `slug` (онлайн-запись), список членств пользователя при входе, сопоставление входящего вебхука с организацией, cron-поиск «созревшей» работы (`messages.dispatch-due`, `booking.expire-holds`, `medical.autosign`, `tenants.purge-deleted`), relay outbox. Давать `BYPASSRLS` рантайм-ролям нельзя (D-005).

**Предложение:**

```sql
CREATE SCHEMA app_private AUTHORIZATION tisi_owner;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC;

-- Роль relay: только outbox_events, отдельная политика (DMP-02)
CREATE ROLE tisi_relay LOGIN NOBYPASSRLS;
GRANT SELECT, UPDATE (published_at, attempts, last_error) ON outbox_events TO tisi_relay;

-- Функции возвращают минимальный набор (идентификаторы), SECURITY DEFINER, фиксированный search_path
CREATE FUNCTION app_private.find_org_by_slug(p_slug citext)
  RETURNS TABLE (organization_id uuid, status text, cell_code text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id, status, cell_code FROM organizations WHERE slug = p_slug AND deleted_at IS NULL $$;

CREATE FUNCTION app_private.user_memberships(p_user_id uuid)
  RETURNS TABLE (membership_id uuid, organization_id uuid, organization_name text, status text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT m.id, o.id, o.name, m.status FROM memberships m JOIN organizations o ON o.id = m.organization_id
   WHERE m.user_id = p_user_id AND m.status IN ('active','invited') AND o.deleted_at IS NULL $$;

CREATE FUNCTION app_private.due_outbound_messages(p_limit int)
  RETURNS TABLE (organization_id uuid, id uuid, channel text)
  LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE outbound_messages SET status = 'queued'
   WHERE id IN (SELECT id FROM outbound_messages WHERE status = 'scheduled' AND scheduled_at <= now()
                 ORDER BY scheduled_at LIMIT p_limit FOR UPDATE SKIP LOCKED)
  RETURNING organization_id, id, channel $$;

-- Аналогично: app_private.expired_online_holds(limit), app_private.due_autosign_records(limit),
-- app_private.org_for_channel(external_account_id), app_private.orgs_pending_purge()
GRANT EXECUTE ON FUNCTION app_private.find_org_by_slug(citext), app_private.user_memberships(uuid) TO tisi_app;
GRANT EXECUTE ON FUNCTION app_private.due_outbound_messages(int) TO tisi_worker;
```

Каждая функция покрыта тестом «не возвращает ничего сверх перечисленных колонок» и упомянута в threat-model.md. Политики для `tisi_platform` (биллинг) на `organizations`/`subscriptions` — отдельные `CREATE POLICY platform_billing ... TO tisi_platform USING (true)` без доступа к медицинским таблицам (как в database-design §1.7).

### DMP-39. `audit.audit_chain_heads` — голова хэш-цепочки аудита

**Зачем:** хэш-цепочка «в пределах организации и партиции» (database-design §17.1) требует знать предыдущий хэш при конкурентных вставках; поиск `ORDER BY created_at DESC LIMIT 1` гоняется и неустойчив.

```sql
CREATE TABLE audit.audit_chain_heads (
  organization_id uuid NOT NULL,              -- '00000000-…' для платформенных событий
  partition_month date NOT NULL,
  last_hash       bytea NOT NULL,
  last_audit_id   uuid NOT NULL,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, partition_month)
);
-- Вставка аудита: SELECT … FOR UPDATE головы → hash = sha256(prev_hash || canonical(entry)) → INSERT audit_logs → UPDATE головы
-- (сериализация в пределах организации — см. Открытые вопросы, п. 5)
```

### DMP-40. `periodontal_chart_versions`

database-design §9.3: «версионирование — как у медзаписей», но таблицы версий нет. Предложение — `periodontal_chart_versions` (std-log; `periodontal_chart_id`, `version`, `kind` (`draft_snapshot`,`signed`,`amendment`), `data jsonb`, `content_hash`, `previous_hash`, `amendment_reason`, `signature_id`; `UNIQUE(periodontal_chart_id, version)`), а `periodontal_charts` получает `current_version`, `signed_at`, `signed_by`, `locked` по аналогии с `medical_records`.

### DMP-41. Привязка `idempotency_keys` для публичной онлайн-записи

Публичный `POST /public/v1/booking/{slug}/requests` требует `Idempotency-Key` (api-specification §1.9), но запрос анонимный: `user_id` в `idempotency_keys` отсутствует. Предложение: `user_id uuid NULL` (сейчас подразумевается NOT NULL) и `actor_fingerprint bytea NULL` (HMAC IP + User-Agent) для публичных запросов; `organization_id` берётся из `app_private.find_org_by_slug`.
