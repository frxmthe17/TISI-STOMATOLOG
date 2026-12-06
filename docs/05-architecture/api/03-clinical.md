# API — Клинический контур: зубная формула, медзаписи, процедуры, планы лечения, услуги, документы, файлы, подписи

> Версия 1.0 · 2026-12-07 · Статус: черновик для ревью (архитектор + BA).
> Требования — [../../03-product/prd/03-clinical.md](../../03-product/prd/03-clinical.md) (DENT, MED, TP, SVC, DOC, FILE). Общие соглашения — [../api-specification.md](../api-specification.md) часть 1 (§1.5 формат, §1.6 пагинация, §1.7 ошибки, §1.8 `If-Match`, §1.9 `Idempotency-Key`, §1.11 файлы, §1.14 WebSocket, §1.15 права). Модель — [../database-design.md](../database-design.md) §7, §9–§11, §15; предложения к модели — PRD §10 (DMP-CL-xx) и [../backend-architecture.md](../backend-architecture.md) §20 (DMP-xx).
> Базовый путь: `/api/v1`. Все ответы — JSON без обёртки; списки — `{data, page, meta}`; деньги — строки с 2 знаками; время — ISO 8601 (UTC `Z` в ответах).

## 1. Общие положения для клинических endpoint

| Аспект | Правило |
|---|---|
| Заголовки | `Authorization: Bearer …`, `X-Branch-Id` (филиал контекста; для формулы и медзаписей — не фильтрует данные пациента, а определяет филиал новых записей), `Accept-Language: ru|kk|en`, `If-Match: "v<version>"` для `PATCH` и переходов статусов, `Idempotency-Key` — **рекомендован** для всех `POST` этого документа и **обязателен** для `POST /patients/{id}/dental-chart/events`, `POST /performed-procedures`, `POST /appointments/{id}/complete-visit`, `POST /treatment-plans/{id}/accept`, `POST /documents/{id}/signatures` |
| Scope | `own` для врача — CL-R4 PRD: объект пациента вне scope → `404 NOT_FOUND` (а не `403`), чтобы не раскрывать существование |
| Аудит чтения | Чтение медданных (формула, медзапись, файл, документ) пишет `patient.medical_viewed` / `medical_record.viewed` / `file.viewed` с дедупликацией 15 мин (CL-R3); скачивание — `file.downloaded` без дедупликации. В OpenAPI — `x-audit` |
| Тарифы | `x-feature: documents_signature` — подпись пациента (DOC-005…DOC-007, TP-008 с подписью); иначе `403 FEATURE_NOT_IN_PLAN` |
| Real-time | Изменения публикуются в комнату `org:{org}:patient:{patient_id}`: `dental_chart.changed {patient_id, teeth[], batch_id, chart_version}`, `medical_record.updated {id, status, current_version}`, `treatment_plan.updated {id, status, current_revision}`, `document.generated|signed {id}`, `file.ready|infected {id}`, `performed_procedure.changed {appointment_id}` |
| `warnings` | Ответы изменяющих endpoint могут содержать `warnings: [{code, message, details}]` — непрерывающие предупреждения (например `required_document_missing`, `template_locale_fallback`) |

Общие ошибки (`401`, `403 FORBIDDEN`, `403 SUBSCRIPTION_INACTIVE`, `404`, `409 VERSION_CONFLICT`, `429`, `500`) у endpoint не повторяются. Ниже у каждого endpoint перечислены только специфичные; `422 BUSINESS_RULE_VIOLATION` указывается как `422 <rule>`.

### 1.1. Сводный каталог endpoint

| # | Метод | Путь | Назначение | Право (scope) | Требования |
|---|---|---|---|---|---|
| 1 | GET | `/patients/{id}/dental-chart` | Текущая формула (проекция) или на дату `?at=` / `?appointment_id=` | `dental.chart.read` | DENT-001, DENT-010 |
| 2 | GET | `/patients/{id}/dental-chart/events` | Журнал событий формулы (история зуба) | `dental.chart.read` | DENT-009 |
| 3 | POST | `/patients/{id}/dental-chart/events` | Пакет событий (осмотр, диагноз, план, процедура, конструкция) | `dental.chart.write` | DENT-003…DENT-008 |
| 4 | POST | `/dental-chart/events/{id}/void` | Аннулирование события (и пакета/конструкции) | `dental.chart.correct` | DENT-011 |
| 5 | POST | `/dental-chart/events/batches/{batchId}/undo` | Отмена пакета автором в окне отмены | автор пакета | DENT-BR-15 |
| 6 | POST | `/dental-chart/events/confirm` | Подтверждение отметок ассистента | `dental.chart.write` (own) | DENT-012 |
| 7 | GET | `/dental-chart/events` | Отметки на подтверждение (`?needs_confirmation=true`) | `dental.chart.read` | DENT-012, MED-022 |
| 8 | GET | `/patients/{id}/dental-chart/compare` | Сравнение формул на две даты | `dental.chart.read` | DENT-016 |
| 9 | POST | `/patients/{id}/dental-chart/pdf` | PDF формулы (документ `medical_extract`) | `dental.chart.read` + `documents.document.generate` | DENT-015 |
| 10 | GET | `/tooth-conditions` | Каталог состояний (глобальный) | любая клиническая роль | DENT-013, SVC-011 |
| 11 | GET | `/medical-records` | Список медзаписей | `medical.record.read` | MED-017, MED-013 |
| 12 | POST | `/medical-records` | Создать черновик | `medical.record.write` | MED-001 |
| 13 | GET | `/medical-records/{id}` | Запись с текущей версией | `medical.record.read` | MED-017 |
| 14 | PATCH | `/medical-records/{id}` | Сохранить черновик (снимок) | `medical.record.write` | MED-003, MED-008 |
| 15 | DELETE | `/medical-records/{id}` | Удалить пустой черновик (без процедур/событий) | `medical.record.write` (автор) | MED-001 |
| 16 | POST | `/medical-records/{id}/sign` | Подписать (PIN / ЭЦП) | `medical.record.sign` | MED-011, MED-012 |
| 17 | POST | `/medical-records/{id}/amend` | Исправление подписанной записи | `medical.record.amend` | MED-014 |
| 18 | POST | `/medical-records/{id}/mark-error` | «Внесено ошибочно» | `medical.record.mark_error` | MED-015 |
| 19 | POST | `/medical-records/{id}/unlock` | Разблокировать автоблокированный черновик | `medical.record.amend` | MED-013 |
| 20 | GET | `/medical-records/{id}/versions` | Список версий | `medical.record.read` | MED-016 |
| 21 | GET | `/medical-records/{id}/versions/{v}` | Версия (JSON / HTML / `cms_bundle`) | `medical.record.read` | MED-016, MED-012 |
| 22 | GET | `/medical-records/{id}/diff` | Различия двух версий | `medical.record.read` | MED-016 |
| 23 | GET | `/medical-records/{id}/verify` | Проверка хэш-цепочки | `medical.record.read` | MED-018 |
| 24 | POST | `/medical-records/{id}/pdf` | Печать записи / форма 058/у / выписка | `medical.record.read` + `documents.document.generate` | MED-019 |
| 25 | GET | `/medical-record-templates` | Шаблоны медзаписей | `medical.record.write` | MED-002 |
| 26 | POST | `/medical-record-templates` | Создать шаблон | `medical.template.manage` | MED-020 |
| 27 | GET | `/medical-record-templates/{id}` | Шаблон | `medical.record.write` | MED-020 |
| 28 | PATCH | `/medical-record-templates/{id}` | Изменить шаблон | `medical.template.manage` | MED-020 |
| 29 | POST | `/medical-record-templates/{id}/archive` | Архивировать (`/restore` — восстановить) | `medical.template.manage` | MED-020 |
| 30 | GET | `/phrase-snippets` | Быстрые фразы (`?field_key=`) | `medical.record.write` | MED-004 |
| 31 | POST | `/phrase-snippets` | Создать фразу (пакет — `/phrase-snippets/import`) | `medical.template.manage` | MED-021 |
| 32 | PATCH | `/phrase-snippets/{id}` | Изменить фразу | `medical.template.manage` | MED-021 |
| 33 | DELETE | `/phrase-snippets/{id}` | Удалить (архивировать) фразу | `medical.template.manage` | MED-021 |
| 34 | POST | `/phrase-snippets/{id}/used` | Счётчик использования (DMP-CL-09) | `medical.record.write` | MED-004 |
| 35 | GET | `/diagnosis-codes` | Поиск МКБ-10 (`?q=&dental_only=&condition_code=`) | любая клиническая роль | MED-005, DENT-004 |
| 36 | GET | `/custom-diagnoses` | Собственные диагнозы клиники | `medical.record.write` | MED-005 |
| 37 | POST | `/custom-diagnoses` | Создать | `medical.template.manage` | SVC-011 |
| 38 | PATCH | `/custom-diagnoses/{id}` | Изменить / архивировать | `medical.template.manage` | SVC-011 |
| 39 | GET | `/performed-procedures` | Реестр выполненных процедур | `procedures.performed.write` / `finance.invoice.read` | MED-027 |
| 40 | POST | `/performed-procedures` | Отметить выполненные услуги (пакет) | `procedures.performed.write` | MED-023 |
| 41 | GET | `/performed-procedures/{id}` | Процедура со связями | как #39 | MED-027 |
| 42 | POST | `/performed-procedures/{id}/void` | Аннулировать | `procedures.performed.void` | MED-024 |
| 43 | POST | `/performed-procedures/{id}/confirm` | Подтвердить процедуру ассистента (пакет — `/performed-procedures/confirm`) | `procedures.performed.write` (own) | MED-026 |
| 44 | POST | `/appointments/{id}/complete-visit` | Завершение визита врачом | `appointments.appointment.status` + `medical.record.sign` | MED-025 |
| 45 | GET | `/treatment-plans` | Реестр планов | `treatment.plan.read` | TP-020 |
| 46 | POST | `/treatment-plans` | Создать план | `treatment.plan.write` | TP-001 |
| 47 | GET | `/treatment-plans/{id}` | План с этапами, позициями, прогрессом | `treatment.plan.read` | TP-005, TP-015 |
| 48 | PATCH | `/treatment-plans/{id}` | Изменить шапку (название, врач, прайс, `valid_until`) | `treatment.plan.write` | TP-001, TP-010 |
| 49 | DELETE | `/treatment-plans/{id}` | Удалить черновик (только `draft` без ревизий) | `treatment.plan.write` | TP-001 |
| 50 | GET | `/treatment-plans/{id}/variants` | Варианты группы | `treatment.plan.read` | TP-006 |
| 51 | POST | `/treatment-plans/{id}/variants` | Создать вариант (копия) | `treatment.plan.write` | TP-006 |
| 52 | POST | `/treatment-plans/{id}/present` | Представить пациенту | `treatment.plan.present` | TP-007 |
| 53 | POST | `/treatment-plans/{id}/accept` | Принять (с подписью) | `treatment.plan.accept` | TP-008 |
| 54 | POST | `/treatment-plans/{id}/reject` | Отказ пациента | `treatment.plan.accept` | TP-009 |
| 55 | POST | `/treatment-plans/{id}/cancel` | Отмена плана | `treatment.plan.write` / `.accept` | TP-017 |
| 56 | POST | `/treatment-plans/{id}/reprice` | Обновить цены (`dry_run`) | `treatment.plan.write` | TP-018 |
| 57 | POST | `/treatment-plans/{id}/discount` | Скидка на весь план | `finance.discount.apply` / `treatment.plan.discount` | TP-004 |
| 58 | POST | `/treatment-plans/{id}/items` | Добавить позиции (пакет) | `treatment.plan.write` | TP-002 |
| 59 | PATCH | `/treatment-plan-items/{itemId}` | Изменить позицию | `treatment.plan.write` | TP-002, TP-004, TP-014 |
| 60 | DELETE | `/treatment-plan-items/{itemId}` | Удалить позицию (`draft`/`presented`, `planned`) | `treatment.plan.write` | TP-002 |
| 61 | POST | `/treatment-plan-items/{itemId}/postpone` | Отложить (`/resume` — возобновить) | `treatment.plan.write` | TP-013 |
| 62 | POST | `/treatment-plan-items/{itemId}/cancel` | Отменить позицию (остаток) | `treatment.plan.write` | TP-013 |
| 63 | POST | `/treatment-plans/{id}/stages` | Добавить этап | `treatment.plan.write` | TP-003 |
| 64 | PATCH | `/treatment-plan-stages/{stageId}` | Изменить этап / `skipped` | `treatment.plan.write` | TP-003, TP-014 |
| 65 | DELETE | `/treatment-plan-stages/{stageId}` | Удалить этап (`?move_items_to_stage_id=`) | `treatment.plan.write` | TP-003 |
| 66 | POST | `/treatment-plans/{id}/stages/reorder` | Порядок этапов и позиций | `treatment.plan.write` | TP-003 |
| 67 | GET | `/treatment-plans/{id}/revisions` | Ревизии | `treatment.plan.read` | TP-016 |
| 68 | GET | `/treatment-plans/{id}/revisions/{rev}` | Снимок ревизии (`?compare_to=`) | `treatment.plan.read` | TP-016 |
| 69 | POST | `/treatment-plans/{id}/schedule-item` | Записать позиции на приём | `appointments.appointment.create` + `treatment.plan.read` | TP-011 |
| 70 | POST | `/treatment-plans/{id}/pdf` | PDF плана (документ `treatment_plan`) | `treatment.plan.read` + `documents.document.generate` | TP-019 |
| 71 | GET | `/service-categories` | Дерево категорий | `services.price.read` | SVC-001 |
| 72 | POST | `/service-categories` | Создать категорию | `services.price.manage` | SVC-001 |
| 73 | PATCH | `/service-categories/{id}` | Изменить категорию | `services.price.manage` | SVC-001 |
| 74 | POST | `/service-categories/{id}/archive` | Архивировать (`/restore`) | `services.price.manage` | SVC-001 |
| 75 | POST | `/service-categories/reorder` | Перестроить дерево | `services.price.manage` | SVC-001 |
| 76 | GET | `/services` | Каталог услуг (с ценой на дату `?price_date=`) | `services.price.read` | SVC-002 |
| 77 | POST | `/services` | Создать услугу | `services.price.manage` | SVC-002 |
| 78 | GET | `/services/{id}` | Услуга | `services.price.read` | SVC-002 |
| 79 | PATCH | `/services/{id}` | Изменить услугу | `services.price.manage` | SVC-002 |
| 80 | POST | `/services/{id}/archive` | Архивировать (`/restore`) | `services.price.manage` | SVC-003 |
| 81 | GET | `/services/{id}/price-history` | История цен | `services.price.read` | SVC-012 |
| 82 | GET | `/services/{id}/material-norms` | Нормы материалов (B) | `inventory.item.manage` | SVC-010 |
| 83 | PUT | `/services/{id}/material-norms` | Заменить нормы (B) | `inventory.item.manage` | SVC-010 |
| 84 | POST | `/services/import-starter` | Стартовый каталог | `org.settings.update` | SVC-007 |
| 85 | GET | `/price-lists` | Прайс-листы | `services.price.read` | SVC-004 |
| 86 | POST | `/price-lists` | Создать прайс-лист | `services.price.manage` | SVC-004 |
| 87 | PATCH | `/price-lists/{id}` | Изменить | `services.price.manage` | SVC-004 |
| 88 | POST | `/price-lists/{id}/archive` | Архивировать | `services.price.manage` | SVC-004 |
| 89 | POST | `/price-lists/{id}/copy` | Копия с коэффициентом | `services.price.manage` | SVC-004 |
| 90 | GET | `/price-lists/{id}/items` | Цены на дату `?date=` | `services.price.read` | SVC-005 |
| 91 | POST | `/price-lists/{id}/items` | Новые датированные цены (пакет) | `services.price.manage` | SVC-005 |
| 92 | DELETE | `/price-list-items/{itemId}` | Удалить будущую цену | `services.price.manage` | SVC-005 |
| 93 | POST | `/price-lists/{id}/bulk-change` | Массовое изменение (`dry_run`) | `services.price.manage` | SVC-005 |
| 94 | GET | `/price-lists/resolve` | Цена на дату для услуг | `services.price.read` | SVC-006 |
| 95 | POST | `/price-lists/{id}/export` | Экспорт XLSX/PDF | `services.price.read` | SVC-009 |
| 96 | GET | `/documents` | Документы (фильтры) | `documents.document.read` | DOC-009 |
| 97 | POST | `/documents` | Сгенерировать документ | `documents.document.generate` | DOC-003 |
| 98 | GET | `/documents/{id}` | Документ (метаданные, подписи, статус PDF) | `documents.document.read` | DOC-009 |
| 99 | GET | `/documents/{id}/pdf` | Ссылка на PDF (presigned 5 мин) | `documents.document.read` | DOC-009 |
| 100 | POST | `/documents/{id}/render` | Повторить рендер PDF | `documents.document.generate` | DOC-003 |
| 101 | POST | `/documents/{id}/request-signature` | Отправить на подпись (киоск/ссылка) | `documents.document.generate` | DOC-005, DOC-007 |
| 102 | POST | `/documents/{id}/request-signature/cancel` | Отозвать запрос подписи | `documents.document.generate` | DOC-007 |
| 103 | POST | `/documents/{id}/signatures` | Добавить подпись (пациент/представитель/врач/клиника) | киоск-токен / `documents.document.generate` | DOC-005, DOC-006 |
| 104 | POST | `/documents/{id}/paper-signed` | Подписан на бумаге (скан) | `documents.document.generate` + `patients.file.upload` | DOC-011 |
| 105 | POST | `/documents/{id}/void` | Аннулировать | `documents.document.generate` | DOC-008 |
| 106 | POST | `/documents/{id}/replace` | Аннулировать и сформировать заново | `documents.document.generate` | DOC-008 |
| 107 | POST | `/documents/{id}/send` | Отправить пациенту | `documents.document.read` + `comms.message.send` | DOC-009 |
| 108 | GET | `/patients/{id}/required-documents` | Обязательные документы пациента | `documents.document.read` | DOC-010 |
| 109 | GET | `/document-templates` | Шаблоны | `documents.document.generate` | DOC-001 |
| 110 | POST | `/document-templates` | Создать | `documents.template.manage` | DOC-001 |
| 111 | GET | `/document-templates/{id}` | Шаблон | `documents.document.generate` | DOC-001 |
| 112 | PATCH | `/document-templates/{id}` | Изменить (новая версия) | `documents.template.manage` | DOC-001 |
| 113 | POST | `/document-templates/{id}/copy` | Копия (в т.ч. системного) | `documents.template.manage` | DOC-001 |
| 114 | POST | `/document-templates/{id}/archive` | Архивировать (`/restore`) | `documents.template.manage` | DOC-001 |
| 115 | GET | `/document-templates/{id}/versions` | Версии шаблона | `documents.template.manage` | DOC-001 |
| 116 | GET | `/document-templates/variables` | Каталог переменных `?type=` | `documents.template.manage` | DOC-002 |
| 117 | POST | `/document-templates/preview` | Предпросмотр HTML/PDF | `documents.template.manage` | DOC-002 |
| 118 | POST | `/files/upload-url` | Ссылка на загрузку | `patients.file.upload` | FILE-001 |
| 119 | POST | `/files/{id}/complete` | Завершить загрузку | автор | FILE-002 |
| 120 | GET | `/files/{id}` | Метаданные файла | `patients.file.read` | FILE-004 |
| 121 | PATCH | `/files/{id}` | Изменить `taken_at`, `kind` | `patients.file.upload` | FILE-BR-10 |
| 122 | GET | `/files/{id}/view-url` | Ссылка на просмотр (inline) | `patients.file.read` | FILE-006 |
| 123 | GET | `/files/{id}/download-url` | Ссылка на скачивание | `patients.file.read` | FILE-007 |
| 124 | POST | `/files/{id}/legal-hold` | Удержание от удаления | `org.settings.update` (O) | FILE-009 |
| 125 | GET | `/files/usage` | Использование хранилища | `org.subscription.manage` / `org.settings.read` | FILE-012 |
| 126 | GET | `/files` | Несопоставленные снимки агентов `?unmatched=true` (B) | `patients.file.upload` | FILE-010 |
| 127 | POST | `/files/{id}/match` | Сопоставить снимок с пациентом (B) | `patients.file.upload` | FILE-010 |
| 128 | GET | `/patients/{id}/files` | Галерея пациента | `patients.file.read` | FILE-004, FILE-005 |
| 129 | POST | `/patients/{id}/files/export` | ZIP-выгрузка файлов пациента | `patients.file.read` | FILE-007 |
| 130 | POST | `/patients/{id}/upload-sessions` | Сессия загрузки с телефона (QR) | `patients.file.upload` | FILE-011 |
| 131 | POST | `/upload-sessions/{token}/files` | Загрузка по сессии (без входа) | токен сессии | FILE-011 |
| 132 | POST | `/upload-sessions/{id}/close` | Закрыть сессию | автор | FILE-011 |
| 133 | GET | `/attachments` | Вложения сущности `?entity_type=&entity_id=` | право чтения сущности | FILE-003 |
| 134 | POST | `/attachments` | Привязать файлы (пакет) | `patients.file.upload` + запись в сущность | FILE-003, MED-009 |
| 135 | PATCH | `/attachments/{id}` | Изменить категорию, зубы, подпись | `patients.file.upload` | FILE-003 |
| 136 | POST | `/attachments/{id}/detach` | Открепить (с причиной) | `patients.file.upload` / O, M | FILE-008 |
| 137 | POST | `/attachments/{id}/restore` | Вернуть откреплённое | O, M | FILE-008 |
| 138 | POST | `/signatures/prepare` | Подготовить хэш для ЭЦП (B) | `medical.record.sign` / `documents.document.generate` | MED-012, DOC-006 |
| 139 | GET | `/signatures/{id}` | Подпись (метод, подписант, сертификат) | право чтения подписанного объекта | MED-016, DOC-009 |
| 140 | POST | `/signatures/{id}/verify` | Проверка подписи (хэш, CMS, OCSP) | то же | MED-018 |
| 141 | GET | `/public/v1/sign/{token}` | Документ по ссылке подписи (B) | токен | DOC-007 |
| 142 | POST | `/public/v1/sign/{token}/otp` | Подтверждение OTP (B) | токен | DOC-007 |
| 143 | POST | `/public/v1/sign/{token}/signatures` | Подпись по ссылке (B) | токен + OTP-сессия | DOC-007 |
| 144 | GET | `/public/v1/documents/verify/{code}` | Проверка подлинности по QR (B) | публично | DOC-012 |

Итого **144 endpoint** (из них этапа B — 9: #82, #83, #126, #127, #138, #141–#144; плюс метод `eds_ncalayer` в #16 и #103). Агентские endpoint рентген-мостов (`/agent/v1/files/*`) описаны в integrations.md.

## 2. Зубная формула (DENT)

### 2.1. `GET /patients/{id}/dental-chart` — текущая формула и формула на дату

- **Право:** `dental.chart.read` (O org, M org, A org, D own, S br). **Аудит:** `patient.medical_viewed` (`entity_type='dental_chart'`).
- **Query:** `at` (ISO 8601, ≤ now; формула на момент, DENT-010), `appointment_id` (альтернатива `at`: на момент завершения визита), `as_recorded` (`false` по умолчанию; `true` — «как было видно тогда», только O, M и авторы событий), `include` (`conditions_catalog` — вложить каталог состояний, для первого открытия).
- Без `at`/`appointment_id` читается проекция `tooth_states`; с ними — пересчёт из `dental_chart_events` (`observed_at ≤ at`, с учётом аннулирований).

```json
{
  "patient_id": "0193f0c2-6b1e-7c4a-9f1e-2d1c0a5b7e11",
  "at": null,
  "as_recorded": false,
  "dentition_view": "permanent",
  "age_years": 34,
  "chart_version": "0193f7aa-11c2-7d0e-8a90-5b2c3d4e5f60",
  "teeth": [
    {
      "tooth": 16,
      "dentition": "permanent",
      "is_present": true,
      "whole_conditions": [],
      "surface_conditions": {
        "O": [{"code": "filling", "state": "existing", "event_id": "0193f6…", "observed_at": "2026-03-12T05:10:00Z", "needs_confirmation": false}],
        "D": [{"code": "filling", "state": "existing", "event_id": "0193f6…", "observed_at": "2026-03-12T05:10:00Z", "needs_confirmation": false}]
      },
      "root_conditions": {},
      "planned": [],
      "construction": null,
      "has_files": true,
      "needs_confirmation": false,
      "last_event_at": "2026-03-12T05:10:00Z"
    },
    {
      "tooth": 36,
      "dentition": "permanent",
      "is_present": true,
      "whole_conditions": [],
      "surface_conditions": {"O": [{"code": "caries", "state": "existing", "event_id": "0193f7…"}]},
      "root_conditions": {},
      "planned": [{"code": "filling", "surfaces": ["D", "O"], "event_id": "0193f7…", "treatment_plan_item_id": "0193f8…", "plan_status": "presented"}],
      "construction": null,
      "has_files": false,
      "needs_confirmation": true,
      "last_event_at": "2026-12-07T05:20:00Z"
    }
  ],
  "summary": {"present": 30, "missing": 2, "planned_items": 3, "needs_confirmation": 1}
}
```

- **Ошибки:** `422 VALIDATION_ERROR` (`at_in_future`, `at_before_birth`, `at_and_appointment_exclusive`); `404 NOT_FOUND` (пациент или визит вне scope); `403 FORBIDDEN` (`as_recorded=true` без права — `details.required_permission: dental.chart.correct`).

### 2.2. `GET /patients/{id}/dental-chart/events` — журнал (история зуба)

- **Право:** `dental.chart.read`. **Query:** `tooth` (FDI, можно списком `16,17`), `event_type`, `state`, `condition_code`, `appointment_id`, `medical_record_id`, `include_voided` (`true` по умолчанию — аннулированные показываются с отметкой), `observed_from`/`observed_to`, `sort` (`-observed_at` по умолчанию, `created_at`), `limit`, `cursor`.

```json
{
  "data": [
    {
      "id": "0193f7c1-…",
      "batch_id": "0193f7c1-aaaa-…",
      "tooth": 36, "surfaces": ["D", "O"], "root": null, "dentition": "permanent",
      "condition_code": "filling", "condition_title": "Пломба",
      "state": "completed", "event_type": "procedure",
      "observed_at": "2026-12-07T05:40:00Z", "created_at": "2026-12-07T05:41:02Z", "late_entry": false,
      "appointment_id": "0193f6…", "medical_record_id": "0193f6…", "treatment_plan_item_id": "0193f8…", "performed_procedure_id": "0193f9…",
      "diagnosis_code": null, "supersedes_event_id": "0193f7a0-…",
      "construction_id": null, "construction_role": null,
      "note": null,
      "created_by": {"id": "…", "name": "Иванова А. С.", "role": "doctor"},
      "needs_confirmation": false, "confirmed_by": null,
      "voided": false, "voided_by_event_id": null, "void_reason": null
    }
  ],
  "page": {"next_cursor": null, "has_more": false, "limit": 50}
}
```

### 2.3. `POST /patients/{id}/dental-chart/events` — пакет событий

- **Право:** `dental.chart.write` (O org, D own, S br — события получают `needs_confirmation=true`, DMP-14). **Заголовки:** `Idempotency-Key` обязателен. **Атомарность:** весь пакет или ничего (DENT-BR-12); ≤ 200 событий.

```json
{
  "appointment_id": "0193f6a1-…",
  "medical_record_id": "0193f6a2-…",
  "observed_at": "2026-12-07T10:20:00+05:00",
  "construction": {"type": "bridge", "teeth": [14, 15, 16, 17]},
  "events": [
    {"client_event_id": "c1", "tooth": 14, "condition_code": "bridge_abutment", "state": "planned", "event_type": "plan", "construction_role": "abutment"},
    {"client_event_id": "c2", "tooth": 15, "condition_code": "bridge_pontic", "state": "planned", "event_type": "plan", "construction_role": "pontic"},
    {"client_event_id": "c3", "tooth": 16, "condition_code": "bridge_pontic", "state": "planned", "event_type": "plan", "construction_role": "pontic"},
    {"client_event_id": "c4", "tooth": 17, "condition_code": "bridge_abutment", "state": "planned", "event_type": "plan", "construction_role": "abutment"},
    {"client_event_id": "c5", "tooth": 36, "surfaces": ["O", "D"], "condition_code": "caries", "state": "existing", "event_type": "diagnosis", "diagnosis_code": "K02.1", "diagnosis_kind": "preliminary", "note": "Глубокая полость"}
  ]
}
```

Поля события: `tooth` (FDI, `CHECK` database-design §9.1), `surfaces` (подмножество `M,D,O,I,B,L,P,V,C`, допустимость по группе зуба — DENT-BR-03), `root` (DENT-BR-04), `condition_code` (`platform.tooth_conditions`), `state` (`existing|planned|completed|resolved`), `event_type` (`observation|diagnosis|procedure|plan|import`; `correction` и `confirmation` — только через #4 и #6), `observed_at` (по умолчанию из пакета, иначе `now()`; < now − 24 ч → обязательно `backdated_reason`), `supersedes_event_id`, `treatment_plan_item_id`, `performed_procedure_id`, `diagnosis_code` + `diagnosis_kind` (создаёт строку `medical_record_diagnoses` в черновике записи, DENT-004), `note` (≤ 500), `construction_role`. `dentition` вычисляется сервером.

**Ответ `201`:**

```json
{
  "batch_id": "0193f7d0-…",
  "construction_id": "0193f7d0-bbbb-…",
  "events": [{"client_event_id": "c1", "id": "0193f7d1-…"}, {"client_event_id": "c5", "id": "0193f7d5-…"}],
  "teeth": [ { "tooth": 14, "is_present": true, "planned": [{"code": "bridge_abutment", "event_id": "0193f7d1-…"}] } ],
  "diagnoses_created": [{"id": "0193f7e0-…", "medical_record_id": "0193f6a2-…", "icd10_code": "K02.1", "tooth": 36}],
  "undo_until": "2026-12-07T05:20:10Z",
  "chart_version": "0193f7d5-…",
  "warnings": []
}
```

**Ошибки:**

| HTTP | code / rule | Когда |
|---|---|---|
| 422 | `VALIDATION_ERROR`: `invalid_tooth`, `surface_not_applicable`, `condition_scope_mismatch`, `invalid_root`, `unknown_condition`, `backdated_reason_required`, `batch_too_large`, `duplicate_client_event_id` | `errors[].field = "events[2].surfaces"` |
| 422 | `TOOTH_NOT_PRESENT` | Состояние на удалённом/отсутствующем зубе (кроме `implant`, `bridge_pontic`, `missing`-типов) |
| 422 | `CONSTRUCTION_INVALID` | Мост: < 2 опор, нет промежуточной части, разные челюсти, разрыв диапазона (`details.reason`) |
| 422 | `RECORD_LOCKED` | `medical_record_id` подписан/заблокирован |
| 422 | `PLAN_ITEM_MISMATCH` | `treatment_plan_item_id` другого пациента/зуба |
| 409 | `IDEMPOTENCY_KEY_REUSED` | Повтор ключа с иным телом |

### 2.4. `POST /dental-chart/events/{id}/void` — аннулирование

- **Право:** `dental.chart.correct` (O org, D own). **Аудит:** `dental_chart.event_voided`.

```json
{
  "reason_code": "wrong_tooth",
  "reason_text": "Пломба стоит на 16, а не на 26",
  "scope": "event",
  "cascade": {"cancel_plan_item": false}
}
```

`scope`: `event` | `construction` (все события `construction_id`) | `batch`. **Ответ `200`:** `{"correction_event_ids": ["…"], "voided_event_ids": ["…"], "teeth": [ …проекция затронутых зубов… ], "plan_items_cancelled": []}`.

**Ошибки:** `409 STATE_CONFLICT` (`rule: EVENT_ALREADY_VOIDED`); `422 EVENT_HAS_DEPENDENTS` (`details.dependent_event_ids`); `422 LINKED_PROCEDURE_INVOICED` (`details.invoice_id`); `422 VALIDATION_ERROR` (`reason_text` обязателен для `other`, 5–500); `422 CORRECTION_NOT_VOIDABLE` (попытка аннулировать корректирующее событие).

### 2.5. `POST /dental-chart/events/batches/{batchId}/undo` — отмена пакета

- **Право:** автор пакета, в пределах `undo_window_seconds` (по умолчанию 10 с). Тело пустое. **Ответ `200`** — как #4. **Ошибки:** `422 UNDO_WINDOW_EXPIRED`; `403 FORBIDDEN` (не автор).

### 2.6. `POST /dental-chart/events/confirm` — подтверждение отметок ассистента

```json
{ "event_ids": ["0193f7d1-…", "0193f7d2-…"] }
```

**Ответ `200`:** `{"confirmed": 2, "confirmation_event_ids": ["…", "…"], "skipped": [{"event_id": "…", "reason": "already_confirmed"}]}`. **Ошибки:** `422 NOT_ASSISTANT_EVENT`; `422 CONFIRMER_NOT_TREATING_DOCTOR`. `GET /dental-chart/events?needs_confirmation=true&doctor_id=me` (#7) возвращает список в формате #2 с полем `patient`.

### 2.7. `GET /patients/{id}/dental-chart/compare?from=&to=`

**Ответ `200`:** `{"from": "2026-03-12T…", "to": "2026-12-07T…", "changes": [{"tooth": 46, "change": "removed", "before": {"is_present": true}, "after": {"is_present": false}}, {"tooth": 36, "surface": "O", "change": "added", "after": {"code": "filling", "state": "completed"}}]}`. **Ошибки:** `422 VALIDATION_ERROR` (`from_after_to`).

### 2.8. `POST /patients/{id}/dental-chart/pdf`

```json
{ "at": null, "locale": "kk", "include": ["legend", "conditions_table", "planned_layer"], "orientation": "landscape" }
```

**Ответ `202`:** `{"document_id": "…", "status": "generated", "pdf_status": "pending"}` → PDF по #99. **Ошибки:** как #97.

### 2.9. `GET /tooth-conditions`

- **Кэш:** `ETag` = версия каталога, `Cache-Control: private, max-age=86400`. Скрытые клиникой состояния (`dental_chart.hidden_conditions`) помечены `hidden: true`, но возвращаются (для легенды).

```json
{
  "catalog_version": "2026.11.1",
  "data": [
    {"code": "caries", "title": {"ru": "Кариес", "kk": "Тісжегі", "en": "Caries"}, "category": "pathology", "applies_to": "surface", "color_token": "chart.pathology.red", "pattern": "solid", "sort": 20, "icd10_suggestions": ["K02.0", "K02.1"], "hidden": false}
  ]
}
```

## 3. Медицинские записи (MED)

Статусы `medical_records.status`: `draft`, `signed`, `amended`, `entered_in_error`; виды версий `medical_record_versions.kind`: `draft_snapshot`, `signed`, `amendment` (+ `error_mark` — DMP-CL-06). Администратор и бухгалтер получают `403` на любое содержимое (`content`).

### 3.1. `GET /medical-records`

- **Право:** `medical.record.read` (O org, M org, D own, S br). **Query:** `patient_id`, `doctor_id` (`me`), `status`, `record_type`, `visit_date_from`/`_to`, `icd10_code`, `branch_id`, `locked`, `unsigned_older_than_hours`, `assistant_filled=true`, `sort` (`-visit_date`, `created_at`), `limit`, `cursor`. Список без `content`.

```json
{
  "data": [
    {"id": "0193f6a2-…", "patient": {"id": "…", "full_name": "Ахметова Д. Р."}, "doctor": {"id": "…", "name": "Иванова А. С."},
     "branch_id": "…", "appointment_id": "0193f6a1-…", "record_type": "visit", "visit_date": "2026-12-07",
     "status": "draft", "locked": false, "current_version": 6, "signed_at": null, "autosign_at": "2026-12-10T05:00:00Z",
     "diagnoses": [{"icd10_code": "K02.1", "tooth": 36, "kind": "preliminary"}], "attachments_count": 2,
     "assistant_filled": true, "needs_confirmation_count": 1, "version": 6}
  ],
  "page": {"next_cursor": "…", "has_more": true, "limit": 50}
}
```

### 3.2. `POST /medical-records` — черновик

```json
{ "patient_id": "…", "appointment_id": "0193f6a1-…", "doctor_id": "…", "record_type": "visit", "visit_date": "2026-12-07", "template_id": null }
```

`template_id: null` → шаблон по умолчанию (MED-002). **Ответ `201`:** объект как в #13 (`status: "draft"`, `current_version: 1`, `content` из `defaults` шаблона).
**Ошибки:** `409 STATE_CONFLICT` (`rule: RECORD_EXISTS_FOR_APPOINTMENT`, `details.medical_record_id`); `422 VALIDATION_ERROR` (`invalid_record_type`, `doctor_not_doctor`, `appointment_status_invalid`); `422 PATIENT_ARCHIVED`.

### 3.3. `GET /medical-records/{id}`

- **Query:** `version` (по умолчанию `current_version`), `expand` (`diagnoses,attachments,chart_events,procedures,signature`). **Аудит:** `medical_record.viewed`.

```json
{
  "id": "0193f6a2-…", "patient_id": "…", "branch_id": "…", "appointment_id": "0193f6a1-…", "doctor_id": "…",
  "record_type": "visit", "visit_date": "2026-12-07", "status": "signed", "locked": true,
  "current_version": 7, "template_id": "…", "signed_at": "2026-12-07T06:02:11Z", "signed_by": "…", "autosign_at": null,
  "version": 7,
  "content": {
    "complaints": "Боль от холодного в нижней челюсти слева",
    "anamnesis_morbi": "Беспокоит 2 недели",
    "objective_status": "Лицо симметрично…",
    "oral_status": "Слизистая бледно-розовая…",
    "xray_findings": "На прицельном снимке 36 — полость, связь с пульпой не определяется",
    "diagnoses": [{"tooth": 36, "surfaces": ["D", "O"], "icd10_code": "K02.1", "custom_diagnosis_id": null, "text": "Кариес дентина", "kind": "final", "dental_chart_event_id": "0193f7d5-…"}],
    "treatment_performed": "Анестезия… Пломба Filtek Z550 36 (D,O)",
    "recommendations": "Не принимать пищу 2 часа",
    "prescriptions": [{"drug": "Хлоргексидин 0,05%", "form": "раствор", "dose": "15 мл", "route": "rinse", "frequency": "2 раза в день", "duration_days": 5, "note": null}],
    "next_visit_note": "Контроль через 6 месяцев",
    "attachments": [{"file_id": "…", "sha256": "9f2c…", "category": "periapical", "tooth": 36}]
  },
  "content_hash": "b7e1…(hex)", "previous_hash": null,
  "signature": {"id": "…", "method": "simple_pin", "signed_at": "2026-12-07T06:02:11Z", "signer": "Иванова А. С."},
  "links": {"chart_events": 3, "performed_procedures": 1, "treatment_plan_items": 1},
  "assistant": {"filled_by": "Сейткали Н.", "needs_confirmation_count": 0}
}
```

### 3.4. `PATCH /medical-records/{id}` — сохранение черновика

- **Право:** `medical.record.write` (D own, S br). **Заголовки:** `If-Match` не используется — вместо него `base_version` в теле (MED-008: собственная более новая версия принимается с предупреждением).

```json
{
  "client_draft_id": "6f1d2a3e-…",
  "base_version": 5,
  "template_id": "…",
  "record_type": "visit",
  "content": { "complaints": "…", "diagnoses": [ … ], "prescriptions": [ … ] }
}
```

Поле `content` — полный объект (не частичный патч); лимиты: каждое текстовое поле ≤ 20 000 символов, `diagnoses` ≤ 30, `prescriptions` ≤ 20. **Ответ `200`:** `{"id": "…", "current_version": 6, "saved_at": "…", "warnings": []}`; повтор с тем же `client_draft_id` → тот же ответ.
**Ошибки:** `409 VERSION_CONFLICT` (`details.current` — последняя версия, `details.author`); `422 RECORD_LOCKED` (подписана или автоблокирована); `409 STATE_CONFLICT` (`from: signed|amended|entered_in_error`); `422 VALIDATION_ERROR` (`too_long`, `invalid_icd10`, `invalid_tooth`, `too_many_items`).

### 3.5. `DELETE /medical-records/{id}`

Только `draft` без связанных событий формулы, процедур, вложений и диагнозов (пустой ошибочный черновик), автор, ≤ 24 ч. Иначе `422 RECORD_HAS_LINKS` / `422 RECORD_NOT_DELETABLE`. Удаление — `archived_at` + аудит (физически не удаляется).

### 3.6. `POST /medical-records/{id}/sign`

- **Право:** `medical.record.sign` (D own; подписант = `doctor_id`). **Аудит:** `medical_record.signed`, неудачи — `signature.pin_failed`.

```json
{ "version": 6, "method": "simple_pin", "pin": "4821", "confirm_assistant_marks": true }
```

Для ЭЦП (этап B): `{"version": 6, "method": "eds_ncalayer", "prepare_id": "…", "cms": "MIAGCSqGSIb3DQEHAqCA…"}` (после #138).

**Ответ `200`:**

```json
{
  "id": "0193f6a2-…", "status": "signed", "locked": true, "current_version": 7,
  "signed_at": "2026-12-07T06:02:11Z",
  "version_record": {"version": 7, "kind": "signed", "content_hash": "b7e1…", "previous_hash": null, "signature_id": "…"},
  "confirmed_assistant_marks": {"chart_events": 3, "performed_procedures": 1}
}
```

**Ошибки:**

| HTTP | code / rule | Когда |
|---|---|---|
| 422 | `VALIDATION_ERROR` с `code: required_for_sign` | Не заполнены обязательные поля шаблона (`errors[].field = "content.diagnoses"`) |
| 422 | `SIGNING_PIN_INVALID` (`details.attempts_left`) | Неверный PIN |
| 422 | `SIGNING_PIN_NOT_SET` | PIN не задан |
| 423 | `LOCKED` (`details.rule: SIGNING_PIN_LOCKED`, `details.locked_until`) | 5 неверных подряд |
| 422 | `SIGNER_NOT_RECORD_DOCTOR` | Подписывает не `doctor_id` |
| 422 | `RECORD_LOCKED` | Уже подписана |
| 409 | `VERSION_CONFLICT` | `version` ≠ `current_version` |
| 409 | `STATE_CONFLICT` | `entered_in_error` |
| 422 | `EDS_CERT_REVOKED`, `EDS_SIGNER_MISMATCH`, `EDS_INVALID_SIGNATURE` | ЭЦП (B) |

### 3.7. `POST /medical-records/{id}/amend`

- **Право:** `medical.record.amend` (D own). **Аудит:** `medical_record.amended`.

```json
{
  "version": 7,
  "reason_code": "typo",
  "reason_text": "Опечатка: зуб 36 вместо 46 в проведённом лечении",
  "content": { "…полный новый content…": "…" },
  "sign": {"method": "simple_pin", "pin": "4821"}
}
```

**Ответ `200`:** `{"status": "amended", "current_version": 8, "version_record": {"version": 8, "kind": "amendment", "amendment_reason": "typo: Опечатка…", "previous_hash": "b7e1…", "content_hash": "c4d9…"}, "changed_fields": ["treatment_performed"]}`.
**Ошибки:** `409 STATE_CONFLICT` (`from: draft|entered_in_error`); `422 AMENDMENT_NO_CHANGES`; `422 VALIDATION_ERROR` (`reason_text` 10–1000, `too_short`); ошибки подписи — как #16.

### 3.8. `POST /medical-records/{id}/mark-error`

- **Право:** `medical.record.mark_error` (O org, D own). **Аудит:** `medical_record.marked_error`.

```json
{
  "version": 7,
  "reason_code": "wrong_patient",
  "reason_text": "Запись внесена в карту однофамильца",
  "void_chart_events": true,
  "void_uninvoiced_procedures": true,
  "pin": "4821"
}
```

**Ответ `200`:** `{"status": "entered_in_error", "locked": true, "voided_chart_events": 2, "voided_procedures": 1, "warnings": [{"code": "procedure_invoiced", "details": {"performed_procedure_id": "…", "invoice_id": "…"}}]}`.
**Ошибки:** `409 STATE_CONFLICT` (`from: entered_in_error`); `422 VALIDATION_ERROR` (`reason_text` 10–1000); ошибки PIN — как #16 (для `draft` PIN не требуется).

### 3.9. `POST /medical-records/{id}/unlock`

`{"reason": "Пациент дополнил жалобы, запись не была подписана из-за сбоя"}` (10–500). **Ответ `200`:** `{"locked": false, "autosign_at": "<now+24h>"}`. **Ошибки:** `409 STATE_CONFLICT` (не `draft` или не `locked`).

### 3.10. Версии, diff, проверка

- `GET /medical-records/{id}/versions?include_drafts=false` → `{"data": [{"version": 8, "kind": "amendment", "created_at": "…", "created_by": {…}, "amendment_reason": "typo: …", "signature": {"method": "simple_pin"}, "content_hash": "c4d9…", "previous_hash": "b7e1…"}]}`.
- `GET /medical-records/{id}/versions/{v}?format=json|html|cms_bundle` → `json`: `{version, kind, content, content_hash, previous_hash, signature}`; `html`: `content_html` (`text/html`); `cms_bundle` (B): ZIP (канонический JSON + CMS + сертификат + OCSP).
- `GET /medical-records/{id}/diff?from=7&to=8`:

```json
{
  "from": 7, "to": 8,
  "sections": [
    {"field": "treatment_performed", "status": "changed", "ops": [{"op": "equal", "text": "Пломба Filtek Z550 "}, {"op": "delete", "text": "46"}, {"op": "insert", "text": "36"}]},
    {"field": "diagnoses", "status": "unchanged"},
    {"field": "prescriptions", "status": "changed", "items": [{"key": "Хлоргексидин 0,05%", "op": "update", "changes": {"duration_days": [5, 7]}}]}
  ]
}
```

  Ошибки: `422 VALIDATION_ERROR` (`version_not_found`, `from_equals_to`).
- `GET /medical-records/{id}/verify` → `{"valid": true, "checked_versions": [7, 8], "checked_at": "…"}` или `{"valid": false, "broken_at_version": 7, "reason": "content_hash_mismatch"}`.

### 3.11. `POST /medical-records/{id}/pdf`

```json
{ "form": "form_058u", "locale": "ru", "period_from": "2026-01-01", "period_to": "2026-12-31", "version": null }
```

`form`: `visit_record` (одна запись, текущая версия или `version`), `form_058u` (карта за период по пациенту), `extract` (выписка). **Ответ `202`:** `{"document_id": "…", "type": "medical_extract", "pdf_status": "pending"}` (для `form_058u` — `type: "form_058u"` по DMP-CL-19). **Ошибки:** `422 RECORD_NOT_SIGNED` (для `visit_record` черновика — печать черновика только с водяным знаком при `allow_draft=true`).

## 4. Шаблоны медзаписей, быстрые фразы, диагнозы

### 4.1. `GET /medical-record-templates?record_type=&specialization_id=&owner=me|shared|all`

```json
{
  "data": [
    {"id": "…", "name": "Терапия — лечение кариеса", "record_type": "visit", "specialization_id": "…", "locale": "ru",
     "is_shared": true, "owner_employee_id": null, "is_default": true, "version": 3, "is_system": false,
     "schema": {"sections": [{"key": "complaints", "label": {"ru": "Жалобы", "kk": "Шағымдар"}, "required_for_sign": true, "type": "text"}, {"key": "diagnoses", "required_for_sign": true, "type": "diagnoses"}]},
     "defaults": {"objective_status": "Лицо симметрично, лимфоузлы не увеличены"}}
  ],
  "default_template_id": "…"
}
```

### 4.2. `POST /medical-record-templates`, `PATCH /medical-record-templates/{id}`

Тело: `name` (1–150), `record_type`, `specialization_id`, `locale`, `is_shared` (только O/M), `owner_employee_id` (для врача — всегда он сам, DMP-CL-08), `is_default`, `schema` (Zod `MedicalRecordTemplateSchema`: ключи разделов из фиксированного набора `content`, флаги `required_for_sign`, `visible`, порядок), `defaults`. **Ошибки:** `422 VALIDATION_ERROR` (`unknown_section_key`, `name_taken`); `422 SYSTEM_TEMPLATE_READONLY`; `403 FORBIDDEN` (врач меняет общий шаблон). Ответ — шаблон с `version+1`.

### 4.3. `/phrase-snippets`

- `GET /phrase-snippets?field_key=complaints&q=` → `{"data": [{"id": "…", "field_key": "complaints", "title": "Боль от холодного", "text": "Жалобы на кратковременную боль от холодного…", "owner_employee_id": "…", "usage_count": 41, "sort": 10}]}` (сортировка: личные → `usage_count` → `sort`).
- `POST /phrase-snippets` `{"field_key": "complaints", "title": "…", "text": "…", "owner_employee_id": null, "sort": 10}`; `POST /phrase-snippets/import` `{"field_key": "*", "lines": ["…", "…"]}` (≤ 200 строк); `PATCH`, `DELETE` (архив). `POST /phrase-snippets/{id}/used` — `204`, инкремент счётчика (не аудируется).
- **Ошибки:** `422 VALIDATION_ERROR` (`text` 1–2000, `title` ≤ 60, `unknown_field_key`).

### 4.4. `GET /diagnosis-codes?q=&dental_only=true&condition_code=caries&limit=20`

```json
{
  "data": [
    {"code": "K02.1", "title": {"ru": "Кариес дентина", "kk": "Дентин тісжегісі"}, "is_dental": true, "suggested": true},
    {"code": "K02.0", "title": {"ru": "Кариес эмали", "kk": "Кіреукенің тісжегісі"}, "is_dental": true, "suggested": true}
  ],
  "custom": [{"id": "…", "icd10_code": "K02.1", "title": "Кариес дентина (средний)"}]
}
```

`suggested` — из сопоставления `condition_code → icd10[]` (DMP-CL-15). Поиск по коду (префикс) и названию (trigram, ru/kk). **Ошибки:** `422 VALIDATION_ERROR` (`q` < 1 символа и нет `condition_code`).

### 4.5. `/custom-diagnoses`

`GET` (активные), `POST` `{"icd10_code": "K02.1", "title": "Кариес дентина (средний)", "locale": "ru"}`, `PATCH /custom-diagnoses/{id}` (`title`, `archived: true`). Поля — DMP-32. **Ошибки:** `422 VALIDATION_ERROR` (`invalid_icd10`, `title_taken`).

## 5. Выполненные процедуры и завершение визита

`performed_procedures.status`: `performed`, `voided`. Связи: визит ↔ медзапись ↔ события формулы (`performed_procedure_id`) ↔ позиция плана (`treatment_plan_item_id`) ↔ строка счёта (`invoice_item_id`).

### 5.1. `POST /performed-procedures` — пакет

- **Право:** `procedures.performed.write` (O org, D own, S br — `needs_doctor_confirmation=true`, DMP-14). **Idempotency-Key** обязателен. **Транзакция:** процедуры + события формулы (`completed`/`resolved` по `chart_effect`) + позиции плана (`completed`/`in_progress`, DMP-CL-12) + пересчёт прогресса плана + строки черновика счёта (если визит уже `completed` и включено `auto_invoice_on_visit_complete`).

```json
{
  "appointment_id": "0193f6a1-…",
  "medical_record_id": "0193f6a2-…",
  "performed_at": "2026-12-07T10:40:00+05:00",
  "items": [
    {"client_item_id": "p1", "treatment_plan_item_id": "0193f8b2-…", "quantity": 1, "doctor_id": "…", "assistant_id": "…",
     "resolve_conditions": ["caries"]},
    {"client_item_id": "p2", "service_id": "0193c0aa-…", "tooth": 36, "surfaces": null, "quantity": 1,
     "unit_price": null, "discount_amount": "0.00", "price_override_reason": null}
  ]
}
```

Для позиции плана `service_id`, `tooth`, `surfaces`, `unit_price`, скидка берутся из позиции (MED-BR-16); для услуги из прайса — `unit_price` по `PricingService.priceOn` на `performed_at` (клиентский `unit_price` допускается только с `price_override_reason` и правом `finance.discount.apply` в пределах лимита).

**Ответ `201`:**

```json
{
  "procedures": [
    {"client_item_id": "p1", "id": "0193f9a1-…", "service_id": "…", "tooth": 36, "surfaces": ["D", "O"], "quantity": "1.00",
     "unit_price": "18000.00", "discount_amount": "1800.00", "total": "16200.00", "status": "performed",
     "treatment_plan_item_id": "0193f8b2-…", "invoice_item_id": null, "needs_doctor_confirmation": false,
     "chart_event_ids": ["0193f9b0-…", "0193f9b1-…"]}
  ],
  "plan_progress": [{"plan_id": "…", "status": "in_progress", "completed_amount": "16200.00", "final_amount": "254000.00"}],
  "chart_version": "0193f9b1-…",
  "warnings": [{"code": "required_document_missing", "details": {"missing": ["informed_consent"]}}]
}
```

**Ошибки:** `422 VALIDATION_ERROR` (`tooth_required`, `tooth_not_applicable`, `surfaces_required`, `quantity_out_of_range`, `price_override_not_allowed`); `422 PLAN_ITEM_NOT_PERFORMABLE` (позиция `cancelled`/`completed`/план не `accepted`/`in_progress` — `details.item_status`); `422 QUANTITY_EXCEEDS_REMAINING`; `422 PRICE_NOT_FOUND`; `422 SERVICE_ARCHIVED`; `422 APPOINTMENT_NOT_ACTIVE` (визит не `in_progress`/`completed` ≤ 24 ч); `422 REQUIRED_DOCUMENT_MISSING` (при `documents.enforce_required=true`); `422 DISCOUNT_LIMIT_EXCEEDED`.

### 5.2. `GET /performed-procedures`

**Query:** `patient_id`, `appointment_id`, `medical_record_id`, `doctor_id`, `treatment_plan_id`, `status`, `uninvoiced=true`, `needs_confirmation=true`, `date_from`/`date_to`, `sort=-performed_at`. Для ролей без `medical.record.read` (администратор, бухгалтер) сериализатор возвращает только `service`, `tooth`, `quantity`, `unit_price`, `discount_amount`, `total`, `doctor`, `performed_at`, `invoice_item_id`, `status` (без `medical_record_id`, заметок и событий формулы).

### 5.3. `POST /performed-procedures/{id}/void`

```json
{ "reason_code": "wrong_tooth", "reason_text": "Пломба на 37, а не на 36", "void_chart_events": true }
```

**Ответ `200`:** `{"status": "voided", "invoice_item_removed": true, "chart_events_voided": 2, "plan_item": {"id": "…", "status": "scheduled"}}`. **Ошибки:** `422 PROCEDURE_INVOICED` (`details.invoice_id`, счёт проведён); `409 STATE_CONFLICT` (`from: voided`); `422 VALIDATION_ERROR` (`reason_text` 5–500 для `other`).

### 5.4. `POST /performed-procedures/{id}/confirm`, `POST /performed-procedures/confirm`

`{"ids": ["…", "…"]}` для пакета. **Ответ `200`:** `{"confirmed": 2, "added_to_invoice_id": "…"}`. **Ошибки:** `422 NOT_ASSISTANT_PROCEDURE`, `422 CONFIRMER_NOT_TREATING_DOCTOR`.

### 5.5. `POST /appointments/{id}/complete-visit`

- **Право:** `appointments.appointment.status` (own) + `medical.record.sign` (если `sign` передан). **Idempotency-Key** обязателен. Последовательность — PRD MED-025 (sequence-диаграмма).

```json
{
  "medical_record": {"action": "sign", "version": 6, "method": "simple_pin", "pin": "4821", "confirm_assistant_marks": true},
  "unperformed_items": "return_to_plan",
  "next_appointment": {"treatment_plan_item_ids": ["…"], "start_at": "2026-12-14T10:00:00+05:00", "duration_min": 60, "chair_id": "…"}
}
```

`medical_record.action`: `sign` | `keep_draft` (если `allow_complete_with_draft=true`) | `none` (запись уже подписана). `unperformed_items`: `return_to_plan` | `keep_scheduled`.

**Ответ `200`:**

```json
{
  "appointment": {"id": "0193f6a1-…", "status": "completed", "completed_at": "2026-12-07T06:05:00Z"},
  "medical_record": {"id": "0193f6a2-…", "status": "signed", "current_version": 7},
  "invoice": {"id": "0193fa00-…", "status": "draft", "total": "34200.00", "items": 2},
  "plan_progress": [{"plan_id": "…", "status": "in_progress", "completed_amount": "34200.00"}],
  "released_plan_items": ["…"],
  "next_appointment_id": "…",
  "warnings": [{"code": "required_document_missing", "details": {"missing": ["contract"]}}]
}
```

**Ошибки:** `409 STATE_CONFLICT` (визит не `in_progress`); `422 RECORD_DRAFT_NOT_ALLOWED`; все ошибки #16 (при них визит не завершается); `409 APPOINTMENT_CONFLICT` (для `next_appointment` — визит при этом **завершается**, а следующая запись не создаётся: `warnings: [{"code": "next_appointment_conflict"}]`, т.к. запись — отдельный шаг после коммита).

## 6. Планы лечения (TP)

Статусы: `treatment_plans.status` — `draft`, `presented`, `accepted`, `in_progress`, `completed`, `rejected`, `cancelled`, `superseded`; `treatment_plan_stages.status` — `pending`, `in_progress`, `completed`, `skipped`; `treatment_plan_items.status` — `planned`, `scheduled`, `in_progress`, `completed`, `cancelled`, `postponed`; `discount_type` — `none`, `percent`, `amount`. Все изменяющие запросы к планам в статусах `accepted`/`in_progress` требуют `change_reason` (5–500) и создают ревизию (`treatment_plan_revisions`). Переходы статусов — `If-Match`.

### 6.1. `GET /treatment-plans`

**Query:** `patient_id`, `status`, `doctor_id`, `branch_id`, `variant_group_id`, `presented_from`/`_to`, `valid_until_before`, `stalled=true`, `q` (номер/пациент), `sort` (`-presented_at`, `final_amount`), `limit`, `cursor`.

```json
{
  "data": [
    {"id": "…", "number": "TP-2026-00142", "patient": {"id": "…", "full_name": "Ахметова Д. Р."}, "doctor": {"id": "…", "name": "Иванова А. С."},
     "title": "Санация и протезирование", "variant_group_id": "…", "variant_label": "B", "status": "in_progress",
     "presented_at": "2026-11-20T08:00:00Z", "accepted_at": "2026-11-20T08:20:00Z", "valid_until": "2026-12-20",
     "final_amount": "254000.00", "completed_amount": "34200.00", "paid_amount": "50000.00", "currency": "KZT",
     "next_appointment_at": "2026-12-14T05:00:00Z", "stalled": false, "requires_reacceptance": false}
  ],
  "page": {"next_cursor": null, "has_more": false, "limit": 50}
}
```

### 6.2. `POST /treatment-plans`

```json
{
  "patient_id": "…",
  "branch_id": "…",
  "doctor_id": "…",
  "title": "План лечения от 07.12.2026",
  "variant_label": "A",
  "variant_group_id": null,
  "price_list_id": null,
  "source": {"type": "chart", "teeth": [36, 46], "event_ids": ["0193f7d5-…"]},
  "source_medical_record_id": "0193f6a2-…",
  "stages": [{"client_stage_id": "s1", "title": "Санация"}, {"client_stage_id": "s2", "title": "Хирургия"}],
  "items": [
    {"client_stage_id": "s1", "service_id": "…", "tooth": 36, "surfaces": ["D", "O"], "quantity": 1, "discount_type": "none"},
    {"client_stage_id": "s2", "service_id": "…", "tooth": 46, "quantity": 1, "discount_type": "percent", "discount_value": "10"}
  ]
}
```

`source.type`: `empty` | `chart` | `medical_record` | `copy` (`copy_from_plan_id`). При `chart` и пустом `items` сервер возвращает предложения позиций по `chart_effect` без создания плана, если `?suggest_only=true`.

**Ответ `201`:**

```json
{
  "id": "…", "number": "TP-2026-00143", "status": "draft", "variant_group_id": "…", "variant_label": "A",
  "price_list_id": "…", "valid_until": null, "current_revision": 0, "version": 1,
  "stages": [{"id": "…", "title": "Санация", "status": "pending", "sort": 1, "doctor_id": null, "subtotal": "18000.00"}],
  "items": [
    {"id": "…", "stage_id": "…", "service": {"id": "…", "code": "T-02", "name": "Пломба светоотверждаемая, 2 поверхности"},
     "tooth": 36, "surfaces": ["D", "O"], "quantity": "1.00", "unit_price": "18000.00", "discount_type": "none", "discount_value": "0.00",
     "total": "18000.00", "status": "planned", "doctor_id": null, "appointment_id": null, "dental_chart_event_id": "…",
     "completed_quantity": "0.00", "postponed_until": null, "needs_doctor_confirmation": false}
  ],
  "totals": {"total_amount": "43000.00", "discount_amount": "2500.00", "final_amount": "40500.00", "completed_amount": "0.00", "paid_amount": "0.00", "currency": "KZT"}
}
```

**Ошибки:** `422 VALIDATION_ERROR` (`tooth_required`, `tooth_not_applicable`, `surface_not_applicable`, `too_many_items`, `invalid_money`); `422 PRICE_NOT_FOUND` (`details.service_ids`); `422 NO_ACTIVE_PRICE_LIST`; `422 SERVICE_ARCHIVED`; `422 DISCOUNT_LIMIT_EXCEEDED` (`details.limit_percent`); `422 PATIENT_ARCHIVED`.

### 6.3. `GET /treatment-plans/{id}`, `PATCH /treatment-plans/{id}`, `DELETE /treatment-plans/{id}`

- `GET` — как ответ 6.2 + `progress` (`items_total`, `items_completed`, `stages[]`), `acceptance` (`signature_id`, `document_id`, `accepted_revision`), `rejection_reason_code`, `rejection_reason`, `cancel_reason`. `?expand=revisions_summary,appointments`.
- `PATCH` — `title`, `doctor_id`, `price_list_id` (только `draft`; в иных — через reprice), `valid_until` (≥ сегодня), `notes`, `change_reason`. Ошибки: `422 PLAN_NOT_EDITABLE` (`completed`, `rejected`, `cancelled`, `superseded`).
- `DELETE` — только `draft` без ревизий и без выполненных позиций: `204`; иначе `422 PLAN_NOT_DELETABLE` (использовать cancel). `planned`-события формулы аннулируются.

### 6.4. Варианты: `GET /treatment-plans/{id}/variants`, `POST /treatment-plans/{id}/variants`

`POST` `{"variant_label": "B", "title": "Вариант с цирконием"}` → `201` новый план (`draft`, тот же `variant_group_id`, текущие цены). `GET` → `{"variant_group_id": "…", "data": [ {план-кратко}, … ], "comparison": {"stages": [{"title": "Протезирование", "A": "120000.00", "B": "180000.00"}], "totals": {"A": "160000.00", "B": "220000.00"}}}`. **Ошибки:** `422 VARIANTS_LIMIT` (5); `422 VARIANT_SOURCE_INVALID` (из `accepted`).

### 6.5. `POST /treatment-plans/{id}/present`

```json
{ "version": 3, "variant_ids": ["…", "…"], "valid_days": 30, "send_to_patient": {"channel": "whatsapp", "with_pdf": true} }
```

**Ответ `200`:** `{"plans": [{"id": "…", "status": "presented", "presented_at": "…", "valid_until": "2027-01-06", "current_revision": 1}], "document_ids": ["…"], "message_id": "…"}`. **Ошибки:** `422 PLAN_EMPTY`; `422 PLAN_HAS_UNCONFIRMED_ITEMS`; `409 STATE_CONFLICT` (не `draft`/`presented`); `422 NO_MESSAGING_CONSENT` (для `send_to_patient`).

### 6.6. `POST /treatment-plans/{id}/accept`

- **Право:** `treatment.plan.accept`. **Feature:** `documents_signature` (если подпись требуется — TP-BR-15). **Idempotency-Key** обязателен.

```json
{
  "revision": 3,
  "document_id": "0193fb10-…",
  "signature": {"signer_role": "representative", "image_png": "iVBORw0KGgo…", "stroke_stats": {"points": 312, "length_px": 1840}, "scrolled_to_end": true, "kiosk_session_id": "…"},
  "representative_relation_id": "…"
}
```

`document_id` — документ `treatment_plan`, сформированный из этой ревизии (#70 с `purpose: acceptance`); без подписи (настройка выключена) — `signature` и `document_id` необязательны.

**Ответ `200`:** `{"id": "…", "status": "accepted", "accepted_at": "…", "accepted_variant": true, "accepted_revision": 3, "acceptance_signature_id": "…", "acceptance_document_id": "…", "superseded_plan_ids": ["…"]}`.

**Ошибки:** `422 PLAN_EXPIRED`; `422 PLAN_NOT_PRESENTED`; `409 STATE_CONFLICT` (`rule: REVISION_OUTDATED`; `rule: VARIANT_ALREADY_ACCEPTED`); `422 VALIDATION_ERROR` (`signature_empty`, `representative_required`); `422 SIGNATURE_TOO_SIMPLE`; `422 DOCUMENT_NOT_READ`; `403 FEATURE_NOT_IN_PLAN`.

### 6.7. `POST /treatment-plans/{id}/reject`, `/cancel`

- `reject`: `{"version": 2, "reason_code": "price", "rejection_reason": null}` (`reason_code`: `price`, `time`, `second_opinion`, `chose_other_clinic`, `fear`, `no_need`, `other`). Только из `presented`. Ответ `{"status": "rejected"}`.
- `cancel`: `{"version": 5, "reason_code": "patient_stopped", "reason_text": null, "cancel_future_appointments": false}` (`patient_stopped`, `moved`, `clinical_change`, `replaced_by_new_plan`, `other`). Из `draft`, `presented`, `accepted`, `in_progress`. Ответ `{"status": "cancelled", "items_cancelled": 3, "items_completed_kept": 2, "appointments_to_review": ["…"]}`.
- **Ошибки:** `409 STATE_CONFLICT` (`details.from`, `details.allowed`); `422 VALIDATION_ERROR` (текст обязателен для `other`).

### 6.8. `POST /treatment-plans/{id}/reprice`

`{"version": 4, "price_list_id": null, "dry_run": true, "change_reason": "Новый прайс с 01.01"}` → `200` `{"dry_run": true, "items": [{"item_id": "…", "unit_price_before": "18000.00", "unit_price_after": "19800.00", "total_before": "18000.00", "total_after": "19800.00"}], "totals_before": {…}, "totals_after": {…}}`; при `dry_run=false` — также `current_revision`, `valid_until: null` (для `presented`+). **Ошибки:** `422 PRICE_NOT_FOUND`; `422 PLAN_NOT_EDITABLE`.

### 6.9. `POST /treatment-plans/{id}/discount`

`{"version": 4, "discount_type": "percent", "discount_value": "10", "apply_to": "uncompleted_items", "change_reason": "Скидка постоянному пациенту"}` → итоги плана. **Ошибки:** `422 DISCOUNT_LIMIT_EXCEEDED` (`details.limit_percent`); `422 VALIDATION_ERROR` (`discount_exceeds_amount`).

### 6.10. Позиции: `POST /treatment-plans/{id}/items`, `PATCH|DELETE /treatment-plan-items/{itemId}`, `/postpone`, `/resume`, `/cancel`

- `POST` `{"version": 4, "change_reason": "Выявлен кариес 37", "items": [{"stage_id": "…", "service_id": "…", "tooth": 37, "surfaces": ["O"], "quantity": 1}]}` → `201` `{"items": [ … ], "totals": {…}, "current_revision": 4, "requires_reacceptance": true}`.
- `PATCH` (`If-Match`) — `stage_id`, `quantity`, `discount_type`, `discount_value`, `doctor_id`, `sort`, `unit_price` + `price_override_reason` (только `price_max`-диапазон или `services.price.manage`), `change_reason`. Позиции `completed`/`cancelled` неизменяемы (`422 ITEM_NOT_EDITABLE`).
- `DELETE` — только план `draft`/`presented` и позиция `planned` → `204`; иначе `422 ITEM_NOT_DELETABLE`.
- `POST …/postpone` `{"reason_code": "financial", "postponed_until": "2027-03-01", "note": null}` (`patient_request`, `financial`, `medical_contraindication`, `waiting_lab`, `other`) → `status: postponed`; если позиция была `scheduled` — снимается с записи (`appointment_services` удаляется, запись остаётся).
- `POST …/resume` → `planned`. `POST …/cancel` `{"reason_code": "done_elsewhere", "reason_text": null}` (`patient_refused`, `clinical_change`, `done_elsewhere`, `duplicate`, `other`) → `cancelled` (для `in_progress` — отменяется остаток, `quantity` фиксируется на `completed_quantity`).
- **Ошибки:** `409 STATE_CONFLICT` (недопустимый переход позиции; `details.allowed`); `422 PLAN_NOT_EDITABLE`; `422 DISCOUNT_LIMIT_EXCEEDED`; `422 VALIDATION_ERROR` (`change_reason` для `accepted`/`in_progress`).

### 6.11. Этапы: `POST /treatment-plans/{id}/stages`, `PATCH|DELETE /treatment-plan-stages/{stageId}`, `POST /treatment-plans/{id}/stages/reorder`

- `POST` `{"title": "Имплантация", "planned_start": "2027-02-01", "doctor_id": "…", "notes": null, "after_stage_id": "…"}` → `201` этап (`status: pending`).
- `PATCH` — поля + `status: "skipped"` (единственный ручной переход; из `pending`, без выполненных позиций — иначе `422 STAGE_HAS_COMPLETED_ITEMS`).
- `DELETE ?move_items_to_stage_id=` → `204`; без переноса при наличии позиций — `422 STAGE_NOT_EMPTY`.
- `reorder` `{"version": 4, "stages": [{"id": "…", "sort": 1, "item_ids": ["…", "…"]}]}` → план. Ошибки: `422 VALIDATION_ERROR` (`unknown_item`, `stages_limit` > 20).

### 6.12. Ревизии: `GET /treatment-plans/{id}/revisions`, `GET /treatment-plans/{id}/revisions/{rev}?compare_to=`

`GET …/revisions` → `{"data": [{"revision": 4, "created_at": "…", "created_by": {…}, "reason": "Выявлен кариес 37", "event": "items_added", "change_summary": {"added_items": 1, "removed_items": 0, "changed_items": 0, "final_amount_delta": "18000.00"}}]}`. `GET …/revisions/3?compare_to=4` → `{"revision": 3, "snapshot": {…план целиком…}, "diff": {"added": [{"tooth": 37, "service": "Пломба 1 пов.", "total": "18000.00"}], "removed": [], "changed": [], "final_amount_delta": "18000.00"}}`.

### 6.13. `POST /treatment-plans/{id}/schedule-item`

- **Право:** `appointments.appointment.create` + `treatment.plan.read`. **Idempotency-Key** обязателен (создаёт запись).

```json
{
  "item_ids": ["…", "…"],
  "appointment": {"start_at": "2026-12-14T10:00:00+05:00", "duration_min": 90, "doctor_id": "…", "chair_id": "…", "branch_id": "…", "comment": "Этап 1"},
  "existing_appointment_id": null
}
```

Либо `existing_appointment_id` — добавить позиции к существующей записи пациента (статусы `scheduled`/`confirmed`). Без `appointment.start_at` и с `?suggest=true` — ответ со слотами: `{"duration_min": 90, "doctor_id": "…", "slots": [{"start_at": "…", "chair_id": "…"}]}`.

**Ответ `201`:** `{"appointment_id": "…", "items": [{"id": "…", "status": "scheduled", "appointment_id": "…"}]}`. **Ошибки:** `409 APPOINTMENT_CONFLICT` (позиции остаются `planned`); `422 ITEM_NOT_SCHEDULABLE` (`details.item_status`); `422 PLAN_NOT_ACTIVE` (`rejected`/`cancelled`/`superseded`/`completed`); `warnings: ["plan_not_presented"]` для `draft`.

### 6.14. `POST /treatment-plans/{id}/pdf`

`{"purpose": "presentation|acceptance", "locale": "kk", "variant_ids": ["…"], "compare_variants": true, "include_chart": true, "revision": null}` → `202` `{"document_id": "…", "type": "treatment_plan", "revision": 3, "pdf_status": "pending"}`. **Ошибки:** `422 PLAN_NOT_PRESENTED` (для `acceptance` из `draft`); ошибки #97.

## 7. Услуги, категории, прайс-листы (SVC)

### 7.1. Категории

- `GET /service-categories?include_archived=false` → дерево: `{"data": [{"id": "…", "name": "Терапия", "color": "#2F80ED", "sort": 1, "parent_id": null, "services_count": 34, "children": [{"id": "…", "name": "Кариес", "children": []}]}]}`.
- `POST /service-categories` `{"name": "Эндодонтия", "parent_id": null, "color": "#9B51E0", "sort": 3}` → `201`. `PATCH /service-categories/{id}` (`If-Match`). `POST /service-categories/{id}/archive` `{"move_to_category_id": null}`; `/restore`. `POST /service-categories/reorder` `{"items": [{"id": "…", "parent_id": null, "sort": 1}]}`.
- **Ошибки:** `422 CATEGORY_DEPTH_EXCEEDED`; `422 CATEGORY_NOT_EMPTY`; `422 VALIDATION_ERROR` (`name_taken`, `invalid_color`, `cycle_detected`).

### 7.2. Услуги

- `GET /services?q=&category_id=&tooth_binding=&is_online_bookable=&include_archived=false&price_date=2026-12-07&branch_id=` — в ответе по каждой услуге `price` на `price_date` (SVC-006), если запрошено:

```json
{
  "data": [
    {"id": "…", "category_id": "…", "code": "T-02",
     "name": {"ru": "Пломба светоотверждаемая, 2 поверхности", "kk": "Жарықпен қатаятын пломба, 2 бет"},
     "default_duration_min": 45, "tooth_binding": "surface",
     "chart_effect": {"condition": "filling", "surfaces": true, "resolves": ["caries", "caries_secondary"]},
     "is_online_bookable": false, "requires_specialization_id": null, "vat_rate": null, "sort": 20, "archived_at": null,
     "price": {"price": "18000.00", "price_max": null, "price_list_id": "…", "valid_from": "2026-11-01", "source": "branch"},
     "version": 3}
  ],
  "page": {"next_cursor": null, "has_more": false, "limit": 50}
}
```

- `POST /services` — тело как объект выше (без `id`, `version`, `archived_at`) + необязательно `price: {"price": "18000.00", "price_max": null}` (строка в default-прайсе с `valid_from = сегодня`). `PATCH /services/{id}` (`If-Match`; ответ содержит `warnings: [{"code": "tooth_binding_changed_in_use", "details": {"plan_items": 12, "procedures": 340}}]`).
- `POST /services/{id}/archive` → `{"archived_at": "…", "warnings": [{"code": "used_in_open_plan_items", "details": {"count": 4}}]}`; `/restore`.
- **Ошибки:** `422 VALIDATION_ERROR` (`code_taken`, `invalid_code`, `name_ru_required`, `duration_invalid` — 5–720 кратно 5, `chart_effect_incompatible`, `unknown_condition`, `unknown_specialization`, `vat_rate_out_of_range`).

### 7.3. `GET /services/{id}/price-history?price_list_id=`

`{"service_id": "…", "data": [{"price_list": {"id": "…", "name": "Основной"}, "price": "20000.00", "price_max": null, "valid_from": "2027-01-01", "future": true, "item_id": "…", "created_by": {…}, "created_at": "…"}, {"price": "18000.00", "valid_from": "2026-11-01", "future": false}], "open_plan_items_with_old_price": 7}`.

### 7.4. Нормы материалов (этап B): `GET|PUT /services/{id}/material-norms`

`PUT` `{"norms": [{"inventory_item_id": "…", "quantity": "0.250", "unit_id": "…"}]}` — полная замена набора; ответ — набор. Ошибки: `422 VALIDATION_ERROR` (`unit_incompatible`, `quantity_invalid`). Детализация — API INV.

### 7.5. `POST /services/import-starter`

`{"catalog": "kz_general_v1", "category_codes": ["therapy", "endo", "surgery"], "set_prices": false}` → `202` `{"import_id": "…", "status": "running"}`; результат: `{"created_categories": 8, "created_services": 34, "skipped_existing": 0}` (по `GET /data-imports/{id}`, PRD IMP). Ошибки: `422 UNKNOWN_CATALOG`.

### 7.6. Прайс-листы

- `GET /price-lists?branch_id=&active_on=2026-12-07&include_archived=false` → `{"data": [{"id": "…", "name": "Основной", "branch_id": null, "currency": "KZT", "is_default": true, "valid_from": "2026-01-01", "valid_to": null, "items_count": 212, "version": 2}]}`.
- `POST /price-lists` `{"name": "Филиал Север", "branch_id": "…", "currency": "KZT", "is_default": true, "valid_from": "2026-12-08", "valid_to": null}`; `PATCH /price-lists/{id}`; `POST /price-lists/{id}/archive`.
- `POST /price-lists/{id}/copy` `{"name": "Филиал Север", "branch_id": "…", "multiplier": "1.10", "round_to": 100, "valid_from": "2026-12-08", "is_default": true}` → `201` новый прайс-лист со строками.
- **Ошибки:** `422 DEFAULT_PRICE_LIST_OVERLAP` (`details.conflicting_price_list_id`); `422 DEFAULT_PRICE_LIST_REQUIRED`; `422 VALIDATION_ERROR` (`valid_to_before_valid_from`, `currency_mismatch`, `multiplier_out_of_range` 0.5–2.0, `round_to_invalid` ∈ {1, 10, 100}).

### 7.7. Цены: `GET|POST /price-lists/{id}/items`, `DELETE /price-list-items/{itemId}`, `POST /price-lists/{id}/bulk-change`

- `GET /price-lists/{id}/items?date=2026-12-31&category_id=&q=` → `{"date": "2026-12-31", "data": [{"service_id": "…", "service_code": "T-02", "service_name": "…", "price": "18000.00", "price_max": null, "valid_from": "2026-11-01", "item_id": "…", "next_change": {"price": "20000.00", "valid_from": "2027-01-01"}}]}`.
- `POST /price-lists/{id}/items`:

```json
{ "items": [ {"service_id": "…", "price": "20000.00", "price_max": null, "valid_from": "2027-01-01"} ] }
```

  → `201` `{"created": 1, "items": [{"id": "…", "service_id": "…", "valid_from": "2027-01-01"}]}`. Повтор `(price_list_id, service_id, valid_from)` для будущей даты — обновляет строку (`200`), для наступившей — ошибка.
- `DELETE /price-list-items/{itemId}` — только `valid_from > сегодня` → `204`.
- `POST /price-lists/{id}/bulk-change` `{"valid_from": "2027-01-01", "category_ids": ["…"], "service_ids": null, "change": {"type": "percent", "value": "10"}, "round_to": 100, "dry_run": true}` → `{"dry_run": true, "affected": 34, "items": [{"service_id": "…", "price_before": "18000.00", "price_after": "19800.00"}]}`.
- **Ошибки:** `422 PRICE_BACKDATING_FORBIDDEN`; `409 STATE_CONFLICT` (`rule: PRICE_ROW_STARTED`); `422 VALIDATION_ERROR` (`price_max_lt_price`, `invalid_money`, `service_archived`).

### 7.8. `GET /price-lists/resolve?service_ids=a,b&date=2026-12-07&branch_id=&price_list_id=`

```json
{
  "date": "2026-12-07",
  "data": [
    {"service_id": "a", "status": "found", "price": "18000.00", "price_max": null, "price_list_id": "…", "price_list_item_id": "…", "valid_from": "2026-11-01", "source": "branch"},
    {"service_id": "b", "status": "not_found"}
  ]
}
```

`source`: `branch` | `org_fallback` | `explicit` (если передан `price_list_id`). Ошибки: `422 VALIDATION_ERROR` (`too_many_services` > 200).

### 7.9. `POST /price-lists/{id}/export`

`{"format": "xlsx", "date": "2027-01-01", "locale": "kk", "category_ids": null}` → `202` `{"file_id": "…", "status": "pending"}` → файл `kind='export'`, ссылка по #123 (24 ч). Аудит `price_list.exported`.

## 8. Документы и шаблоны (DOC)

`documents.status`: `generated`, `sent_for_signature`, `signed`, `voided`; `document_templates.type`: `informed_consent`, `contract`, `treatment_plan`, `invoice`, `act`, `receipt`, `medical_extract`, `prescription`, `anamnesis_form`, `personal_data_consent` (+ `form_058u`, `referral`, `custom` — DMP-CL-19); `requires_signature`: `none`, `patient`, `doctor`, `both`; `document_signatures.signer_role`: `patient`, `representative`, `doctor`, `clinic`.

### 8.1. `GET /documents`

**Query:** `patient_id`, `type`, `status`, `related_type`, `related_id`, `date_from`/`_to`, `needs_signature=true`, `sort=-created_at`. Бухгалтер получает только `contract`, `invoice`, `act`, `receipt`.

```json
{
  "data": [
    {"id": "…", "number": "2026-00057", "type": "contract", "title": "Договор на оказание платных медицинских услуг",
     "patient_id": "…", "related_type": null, "related_id": null, "locale": "kk", "status": "sent_for_signature",
     "signature_requirement": "patient", "signatures": [], "template_id": "…", "template_version": 4,
     "pdf_status": "ready", "created_at": "…", "created_by": {"id": "…", "name": "Ким Е."}, "signed_at": null, "voided_reason": null}
  ],
  "page": {"next_cursor": null, "has_more": false, "limit": 50}
}
```

### 8.2. `POST /documents` — генерация

- **Право:** `documents.document.generate` (A br, D own, S br, B org — только финансовые типы). **Аудит:** `document.generated`.

```json
{
  "type": "informed_consent",
  "template_id": null,
  "patient_id": "…",
  "related_type": "treatment_plan_item",
  "related_id": "…",
  "locale": null,
  "representative_relation_id": null,
  "options": {"include_chart": false}
}
```

`template_id: null` → шаблон по умолчанию для (`type`, язык). `related_type`: `treatment_plan`, `treatment_plan_item`, `invoice`, `payment`, `medical_record`, `appointment`, `patient` (по типу, PRD DOC-003).

**Ответ `201`:**

```json
{
  "id": "…", "number": null, "type": "informed_consent", "status": "generated", "locale": "kk",
  "template_id": "…", "template_version": 2, "html_hash": "5be0…", "pdf_status": "pending", "pdf_file_id": null,
  "signature_requirement": "both", "signatures": [],
  "warnings": [{"code": "template_locale_fallback", "message": "Шаблон на казахском не найден, использован русский"}]
}
```

**Ошибки:** `422 RELATED_PATIENT_MISMATCH`; `422 PLAN_NOT_PRESENTED`; `422 RECORD_NOT_SIGNED`; `422 REPRESENTATIVE_REQUIRED`; `422 VALIDATION_ERROR` (`missing_data` с `details.fields`, `template_type_mismatch`, `template_archived`); `404 NOT_FOUND` (связанный объект).

### 8.3. `GET /documents/{id}`, `GET /documents/{id}/pdf`, `POST /documents/{id}/render`

- `GET /documents/{id}` — объект 8.2 + `data_snapshot` (только при `?include=snapshot` и праве `documents.template.manage`), `signatures: [{"signature_id": "…", "signer_role": "patient", "method": "patient_tablet", "signed_at": "…", "signer_name": "Ахметова Д. Р."}]`, `replaces_document_id`, `replaced_by_document_id`, `pdf_history` (предыдущие PDF до подписи).
- `GET /documents/{id}/pdf?disposition=inline|attachment` → `{"url": "https://s3…", "expires_at": "…"}` (5 мин). Аудит `document.viewed`/`file.downloaded`. Для `voided` — PDF с водяным знаком. Ошибки: `409 STATE_CONFLICT` (`rule: PDF_NOT_READY`, `details.pdf_status`).
- `POST /documents/{id}/render` → `202` (идемпотентно, только при `pdf_status='failed'`; иначе `200` без действий).

### 8.4. `POST /documents/{id}/request-signature`, `…/request-signature/cancel`

- **Feature:** `documents_signature`.

```json
{ "channel": "kiosk", "document_ids": ["…", "…"], "device_label": "Планшет ресепшн 1" }
```

Для ссылки (B): `{"channel": "link", "send_via": "whatsapp", "phone": null}` (телефон из карточки; иной — только с `comms.message.send`).
**Ответ `200`:** `kiosk` — `{"status": "sent_for_signature", "kiosk_session": {"id": "…", "token": "ks_…", "expires_at": "…(30 мин)", "url": "/sign/…"}}`; `link` — `{"status": "sent_for_signature", "link_expires_at": "…(72 ч)", "message_id": "…"}`.
**Ошибки:** `403 FEATURE_NOT_IN_PLAN`; `409 STATE_CONFLICT` (`signed`/`voided`); `422 SIGNATURE_NOT_REQUIRED` (`requires_signature='none'`); `422 NO_MESSAGING_CONSENT`; `422 PDF_NOT_READY`.
`…/request-signature/cancel` → `{"status": "generated"}`; токены отзываются.

### 8.5. `POST /documents/{id}/signatures`

- **Авторизация:** для пациента/представителя — заголовок `X-Kiosk-Session: ks_…` (сессия на устройстве сотрудника, выданная #101) вместе с токеном сотрудника; для врача/клиники — `documents.document.generate` + подписант. **Idempotency-Key** обязателен.

Пациент/представитель:

```json
{
  "signer_role": "patient",
  "method": "patient_tablet",
  "image_png": "iVBORw0KGgoAAAANSUhEUgAAAlgAAADI…",
  "stroke_stats": {"points": 284, "length_px": 1620, "duration_ms": 2400},
  "scrolled_to_end": true,
  "consent_checkbox": true,
  "representative": null
}
```

Представитель: `"signer_role": "representative", "representative": {"relation_id": "…", "full_name": "Ахметов Р. К.", "document": "Удостоверение личности № 0xxxxxxx", "relation": "parent"}`.
Врач: `{"signer_role": "doctor", "method": "simple_pin", "pin": "4821"}`; ЭЦП (B): `{"signer_role": "doctor", "method": "eds_ncalayer", "prepare_id": "…", "cms": "MIAG…"}`.

**Ответ `201`:** `{"signature_id": "…", "document_status": "signed", "remaining_signers": [], "pdf_status": "pending"}` (PDF с блоком подписи перегенерируется).

**Ошибки:**

| HTTP | code / rule | Когда |
|---|---|---|
| 403 | `FEATURE_NOT_IN_PLAN` | Подпись пациента на тарифе Start |
| 422 | `SIGNATURE_TOO_SIMPLE` | < 20 точек или длина < 150 px |
| 422 | `DOCUMENT_NOT_READ` | `scrolled_to_end=false` |
| 422 | `KIOSK_SESSION_EXPIRED` | Сессия истекла/закрыта/не для этого документа |
| 422 | `REPRESENTATIVE_REQUIRED` | Пациент < 18 лет и `signer_role='patient'` |
| 422 | `SIGNER_ROLE_NOT_REQUIRED` | Роль не требуется документом или уже подписала |
| 422 | `SIGNER_NOT_DOCUMENT_DOCTOR` | Подписывает не врач документа |
| 422 | `SIGNING_PIN_INVALID` / 423 `LOCKED` | PIN врача |
| 422 | `VALIDATION_ERROR` (`image_too_large` > 200 КБ, `image_not_png`) | |
| 409 | `STATE_CONFLICT` | Документ `voided`/`signed` |

### 8.6. `POST /documents/{id}/paper-signed`

`{"file_id": "…", "signed_on": "2026-12-07", "signer_roles": ["patient"]}` → `200` `{"document_status": "signed", "signature_ids": ["…"]}` (`signatures.method='paper_scan'`, DMP-CL-02). **Ошибки:** `422 FILE_NOT_READY`; `422 VALIDATION_ERROR` (`signed_on_in_future`, `file_mime_not_allowed` — только PDF/JPEG/PNG).

### 8.7. `POST /documents/{id}/void`, `POST /documents/{id}/replace`

- `void` `{"reason": "Неверно указаны паспортные данные"}` (10–500) → `{"status": "voided", "voided_at": "…"}`.
- `replace` `{"reason": "…", "locale": null}` → `201` `{"voided_document_id": "…", "document": {…новый документ 8.2…}}`.
- **Ошибки:** `409 STATE_CONFLICT` (`from: voided`); `422 DOCUMENT_IN_USE` (`acceptance_document_id` плана `accepted`/`in_progress`); `422 VOID_WINDOW_EXPIRED`; `422 VALIDATION_ERROR` (`reason`).

### 8.8. `POST /documents/{id}/send`

`{"channel": "whatsapp", "message": null}` (`whatsapp`, `telegram`, `email`) → `202` `{"message_id": "…", "link_expires_at": "…(7 дней)"}`. Аудит `document.sent`. **Ошибки:** `422 NO_MESSAGING_CONSENT`; `422 CHANNEL_NOT_CONNECTED`; `422 PDF_NOT_READY`.

### 8.9. `GET /patients/{id}/required-documents`

`{"patient_id": "…", "enforce": false, "data": [{"type": "contract", "status": "signed", "document_id": "…"}, {"type": "personal_data_consent", "status": "unsigned", "document_id": "…"}, {"type": "informed_consent", "status": "missing", "for": {"service_category_id": "…", "name": "Хирургия"}}]}`.

### 8.10. Шаблоны документов

- `GET /document-templates?type=&locale=&include_system=true&include_archived=false` → `{"data": [{"id": "…", "type": "contract", "name": "Договор (стандарт)", "locale": "ru", "requires_signature": "patient", "version": 4, "is_system": false, "is_default": true, "system_code": null, "source_template_id": "…", "service_category_ids": [], "updated_at": "…"}]}` (без `body_html`; полный — в `GET /document-templates/{id}`).
- `POST /document-templates`:

```json
{
  "type": "informed_consent",
  "name": "Согласие на удаление зуба",
  "locale": "kk",
  "body_html": "<h1>{{t 'consent.title'}}</h1><p>{{patient.full_name}}, {{date document.date}}</p>{{#if representative}}<p>{{representative.full_name}}</p>{{/if}}",
  "requires_signature": "both",
  "is_default": false,
  "service_category_ids": ["…"]
}
```

  → `201` `{"id": "…", "version": 1, "warnings": [{"code": "html_sanitized", "details": {"removed": ["onclick", "<script>"]}}]}`.
- `PATCH /document-templates/{id}` (`If-Match`) → новая `version` (DMP-CL-03). `POST …/copy` `{"name": "…", "locale": "kk"}` → `201`. `POST …/archive`, `/restore`. `GET …/versions` → `{"data": [{"version": 4, "created_at": "…", "created_by": {…}, "documents_count": 57}]}`; `GET …/versions/{v}` — текст версии.
- **Ошибки:** `422 VALIDATION_ERROR` (`unknown_variable` + `details.variable`, `unknown_helper`, `triple_stash_forbidden`, `required_variable_missing` + `details.variables`, `template_syntax_error` + `details.line`, `body_too_large`, `name_taken`); `422 SYSTEM_TEMPLATE_READONLY`; `422 DEFAULT_TEMPLATE_REQUIRED` (архивирование единственного шаблона типа, используемого обязательными документами).

### 8.11. `GET /document-templates/variables?type=contract`

```json
{
  "type": "contract",
  "variables": [
    {"path": "patient.full_name", "type": "string", "required": true, "example": "Ахметова Дана Руслановна"},
    {"path": "patient.iin", "type": "string", "required": false, "sensitive": true},
    {"path": "organization.legal_name", "type": "string", "required": true},
    {"path": "document.number", "type": "string", "required": true}
  ],
  "helpers": ["money", "date", "t", "numberToWordsKz", "numberToWordsRu", "toothChart", "qr", "if", "each", "ifEquals"]
}
```

### 8.12. `POST /document-templates/preview`

`{"type": "act", "locale": "kk", "body_html": "…", "format": "html", "sample": {"patient_id": null, "related_id": null}}` → `200` `{"html": "…"}` или (`format: "pdf"`) `{"pdf_url": "…", "expires_at": "…"}`. Не создаёт `documents`. Ошибки — как 8.10; `503` (`code: PDF_RENDERER_UNAVAILABLE`) при недоступности Gotenberg.

## 9. Файлы и вложения (FILE)

`files.status`: `uploading`, `ready`, `infected`, `deleted`; `files.kind`: `photo`, `xray`, `ct`, `document`, `signature`, `avatar`, `export`, `import`, `other`; `attachments.entity_type`: `patient`, `appointment`, `medical_record`, `tooth`, `treatment_plan`, `invoice`, `expense`, `lab_order`, `lead`; `attachments.category`: `intraoral_photo`, `extraoral_photo`, `opg`, `periapical`, `cbct`, `consent`, `contract`, `other`.

### 9.1. `POST /files/upload-url`

```json
{ "original_name": "IMG_2041.HEIC", "mime_type": "image/jpeg", "size_bytes": 4823311, "kind": "photo", "sha256": "e3b0c442…", "patient_id": "…" }
```

**Ответ `201`** (presigned POST — backend-architecture §16.1):

```json
{
  "file_id": "0193fc01-…",
  "upload_url": "https://s3.kz-1.example/tisi-files",
  "fields": {"key": "org/…/2026/12/0193fc01-…", "Content-Type": "image/jpeg", "x-amz-server-side-encryption": "AES256", "policy": "…", "x-amz-signature": "…"},
  "expires_at": "2026-12-07T05:35:00Z"
}
```

**Ошибки:** `422 VALIDATION_ERROR` (`mime_not_allowed`, `too_large` + `details.max_bytes`, `kind_not_allowed`, `invalid_name`); `422 STORAGE_QUOTA_EXCEEDED` (`details.used_bytes`, `details.limit_bytes`).

### 9.2. `POST /files/{id}/complete`

`{"sha256": "e3b0c442…"}` → `202` `{"id": "…", "status": "uploading", "processing": true}`; итог — WS `file.ready` / `file.infected`. Повтор для `ready` → `200` `{"status": "ready"}`. **Ошибки:** `422 UPLOAD_INTEGRITY_FAILED` (`details.reason: size_mismatch|hash_mismatch|object_missing`); `403 FORBIDDEN` (не автор); `409 STATE_CONFLICT` (`deleted`/`infected`).

### 9.3. `GET /files/{id}`, `PATCH /files/{id}`

```json
{
  "id": "…", "kind": "xray", "status": "ready", "mime_type": "image/png", "size_bytes": 2203111, "sha256": "…",
  "original_name": "36_periapical.png", "width": 1600, "height": 1200, "taken_at": "2026-12-07T05:15:00Z",
  "thumbnail_url": "https://…(presigned 5 мин)", "source": "upload", "scan_result": "clean",
  "retention_until": "2036-12-07", "legal_hold": false,
  "attachments": [{"id": "…", "entity_type": "medical_record", "entity_id": "…", "tooth": 36, "teeth": null, "category": "periapical"}],
  "created_by": {"id": "…", "name": "Сейткали Н."}, "created_at": "…", "version": 1
}
```

`PATCH` — `taken_at` (≤ now), `kind` (между `photo`/`xray`/`ct`/`document`/`other`), `original_name`. Аудит `file.updated`. Ошибки: `422 VALIDATION_ERROR` (`taken_at_in_future`).

### 9.4. `GET /files/{id}/view-url`, `GET /files/{id}/download-url`

`?variant=original|thumbnail` → `{"url": "…", "expires_at": "…(5 мин)"}`; `view-url` — `Content-Disposition: inline`, аудит `file.viewed` (дедупликация 15 мин); `download-url` — `attachment; filename*=UTF-8''…`, аудит `file.downloaded` (каждый раз). **Ошибки:** `409 STATE_CONFLICT` (`from: uploading|infected|deleted`); `404 NOT_FOUND` (рентген для администратора при `admins_see_xray=false`).

### 9.5. `POST /files/{id}/legal-hold`

`{"on": true, "reason": "Претензия пациента № 12 от 01.12.2026"}` → `{"legal_hold": true}`. Право — владелец. Аудит `file.legal_hold_changed`.

### 9.6. `GET /files/usage`

`{"storage_bytes": 19434567890, "limit_bytes": 21474836480, "percent": 90.5, "by_kind": {"xray": 9800000000, "photo": 7200000000, "document": 2100000000, "other": 334567890}, "top_patients": [{"patient_id": "…", "bytes": 812000000}]}`.

### 9.7. Снимки агентов (этап B): `GET /files?unmatched=true`, `POST /files/{id}/match`

`GET` → файлы `source IN ('xray_bridge','intraoral_camera')` без `attachments` с `suggested_patient` (по `watch_config` или пациенту в кресле). `POST /files/{id}/match` `{"patient_id": "…", "tooth": 36, "teeth": null, "category": "periapical", "medical_record_id": null}` → `201` `{"attachments": [ … ]}`. Ошибки: `409 STATE_CONFLICT` (`rule: ALREADY_MATCHED`).

### 9.8. `GET /patients/{id}/files`

**Query:** `category` (список), `kind`, `tooth` (включает `teeth[]`), `entity_type`, `entity_id`, `appointment_id`, `date_from`/`_to` (по `taken_at`), `include_detached` (O/M), `q` (по `caption`/имени), `sort=-taken_at`, `limit` (≤ 100, по умолчанию 60), `cursor`. При `tooth` ответ делится на `data` (снимки зуба) и `general` (ОПТГ/КТ пациента без зубов).

```json
{
  "data": [
    {"file_id": "…", "attachment_id": "…", "category": "periapical", "kind": "xray", "taken_at": "2026-12-07T05:15:00Z",
     "tooth": 36, "teeth": null, "caption": "До лечения", "thumbnail_url": "…", "status": "ready",
     "related": {"appointment_id": "…", "medical_record_id": "…", "chart_event_ids": ["…"]}, "created_by": {"name": "Сейткали Н."}}
  ],
  "general": [{"file_id": "…", "category": "opg", "taken_at": "2026-03-12T04:00:00Z", "thumbnail_url": "…"}],
  "page": {"next_cursor": null, "has_more": false, "limit": 60},
  "counts": {"opg": 2, "periapical": 7, "intraoral_photo": 14}
}
```

### 9.9. `POST /patients/{id}/files/export`

`{"file_ids": null, "category": ["opg", "periapical"], "date_from": null, "date_to": null}` → `202` `{"export_file_id": "…", "status": "pending"}`; по готовности WS `file.ready`, ссылка — #123 (24 ч). Лимит архива 500 МБ (`422 EXPORT_TOO_LARGE`). Аудит `patient.files_exported` + `file.downloaded` на каждый файл.

### 9.10. Загрузка с телефона: `POST /patients/{id}/upload-sessions`, `POST /upload-sessions/{token}/files`, `POST /upload-sessions/{id}/close`

- `POST /patients/{id}/upload-sessions` `{"default_category": "intraoral_photo", "tooth": null, "max_files": 30}` → `201` `{"id": "…", "qr_url": "https://app.tisi.kz/u/…", "expires_at": "…(10 мин)", "patient_label": "А*** Д., карта 1234"}` (DMP-CL-20).
- `POST /upload-sessions/{token}/files` (без JWT, токен в пути; rate limit 30/10 мин) `{"original_name": "…", "mime_type": "image/jpeg", "size_bytes": 3100000, "sha256": "…"}` → ответ как 9.1; завершение — `POST /upload-sessions/{token}/files/{fileId}/complete`. Вложение создаётся автоматически (`entity_type='patient'`, категория сессии).
- `POST /upload-sessions/{id}/close` → `204`.
- **Ошибки:** `401 UNAUTHENTICATED` (сессия закрыта/истекла); `422 UPLOAD_SESSION_LIMIT`; ошибки 9.1.

### 9.11. Вложения: `GET|POST /attachments`, `PATCH /attachments/{id}`, `POST /attachments/{id}/detach|restore`

- `GET /attachments?entity_type=medical_record&entity_id=…` → `{"data": [{"id": "…", "file_id": "…", "category": "periapical", "tooth": 36, "teeth": null, "caption": null, "detached_at": null, "file": {"status": "ready", "thumbnail_url": "…"}}]}`.
- `POST /attachments`:

```json
{
  "items": [
    {"file_id": "…", "entity_type": "medical_record", "entity_id": "0193f6a2-…", "patient_id": "…", "category": "periapical", "tooth": 36, "caption": "До лечения"},
    {"file_id": "…", "entity_type": "tooth", "entity_id": "<patient_id>", "patient_id": "…", "category": "periapical", "teeth": [36, 37]}
  ]
}
```

  → `201` `{"attachments": [{"id": "…"}, {"id": "…"}], "retention_until": {"<file_id>": "2036-12-07"}}`.
- `PATCH /attachments/{id}` — `category`, `tooth`, `teeth`, `caption` (запрещено для вложений подписанной записи — `422 FILE_IN_SIGNED_RECORD`).
- `POST /attachments/{id}/detach` `{"reason": "Фото другого пациента"}` (5–500) → `{"detached_at": "…"}`; `POST /attachments/{id}/restore` (O/M) → `{"detached_at": null}`.
- `DELETE /attachments/{id}` в клиентском API нет (`405 Method Not Allowed`): открепление — только `detach` с причиной (FILE-BR-06, MED-009).
- **Ошибки:** `422 FILE_NOT_READY`; `422 RELATED_PATIENT_MISMATCH`; `422 RECORD_LOCKED` (прикрепление к подписанной записи); `422 FILE_IN_SIGNED_RECORD`; `422 FILE_IN_SIGNED_DOCUMENT`; `422 DETACH_WINDOW_EXPIRED`; `422 VALIDATION_ERROR` (`required_for_category` — зуб для `periapical`, `invalid_tooth`, `too_many_teeth` > 16, `entity_not_found`).

## 10. Подписи

`signatures.method`: `simple_pin`, `eds_ncalayer`, `egov_mobile`, `patient_tablet` (+ `paper_scan` — DMP-CL-02). Подписи создаются только внутри операций объектов (#16, #17, #18, #53, #103, #104, #143); отдельного `POST /signatures` нет.

### 10.1. `POST /signatures/prepare` (этап B, ЭЦП)

```json
{ "object_type": "medical_record", "object_id": "0193f6a2-…", "version": 6 }
```

`object_type`: `medical_record` | `document`. **Ответ `200`:** `{"prepare_id": "…", "payload_base64": "<канонический JSON версии / HTML документа>", "hash_sha256": "b7e1…", "expires_at": "…(10 мин)", "ncalayer": {"module": "kz.gov.pki.knca.basics", "method": "sign", "storage": "PKCS12|AKKaztokenStore", "profile": "SIGNATURE"}}`. Клиент подписывает в NCALayer (`wss://127.0.0.1:13579`) и передаёт CMS в #16/#103. **Ошибки:** `409 VERSION_CONFLICT`; `409 STATE_CONFLICT`; `403 FEATURE_NOT_IN_PLAN` (`feature: eds_signature`).

### 10.2. `GET /signatures/{id}`, `POST /signatures/{id}/verify`

`GET` → `{"id": "…", "method": "eds_ncalayer", "signer": {"user_id": "…", "employee_id": "…", "name": "Иванова А. С."}, "signed_at": "…", "signed_payload_hash": "b7e1…", "certificate_info": {"serial": "…", "subject_cn": "ИВАНОВА АЙГУЛЬ", "iin_hash": "…", "valid_from": "…", "valid_to": "…", "issuer": "НУЦ РК", "ocsp_status": "good", "tsp_time": "…"}, "image_url": null, "ip": "…", "user_agent": "…"}`. Для `patient_tablet` — `image_url` (presigned 5 мин), `certificate_info: null`. Право — чтение подписанного объекта; `ip`/`user_agent` — только O/M.
`POST …/verify` → `{"valid": true, "checks": {"hash_matches_object": true, "cms_valid": true, "chain_valid": true, "ocsp_at_signing": "good"}}`.

### 10.3. Публичная подпись по ссылке (этап B)

- `GET /public/v1/sign/{token}` → `{"clinic": {"name": "…", "logo_url": "…"}, "document": {"title": "Договор…", "locale": "kk"}, "otp_required": true, "phone_masked": "+7 7** *** 12 34"}` (без содержимого до OTP).
- `POST /public/v1/sign/{token}/otp` `{"action": "send"}` → `204`; `{"action": "verify", "code": "482911"}` → `{"session": "ps_…", "document_html_url": "…", "expires_at": "…(30 мин)"}`. Ошибки: `422 OTP_INVALID` (`details.attempts_left`), `423 LOCKED` (3 неверных — 30 мин), `410 GONE` (`code: SIGN_LINK_EXPIRED`).
- `POST /public/v1/sign/{token}/signatures` (заголовок `X-Public-Session: ps_…`) — тело как 8.5 для пациента → `{"document_status": "signed", "pdf_url": "…(7 дней)"}`.
- `GET /public/v1/documents/verify/{code}` → `{"clinic": "…", "type": "contract", "number": "2026-00057", "date": "2026-12-07", "status": "signed", "patient_masked": "А*** Д.", "html_hash": "5be0…"}`; `404` для неизвестного кода. Rate limit 60/мин на IP.

## 11. Сводка специфичных кодов `details.rule` / `code`

| rule / code | HTTP | Endpoint |
|---|---|---|
| `TOOTH_NOT_PRESENT`, `CONSTRUCTION_INVALID`, `PLAN_ITEM_MISMATCH` | 422 | #3 |
| `EVENT_ALREADY_VOIDED` | 409 | #4 |
| `EVENT_HAS_DEPENDENTS`, `LINKED_PROCEDURE_INVOICED`, `CORRECTION_NOT_VOIDABLE` | 422 | #4 |
| `UNDO_WINDOW_EXPIRED` | 422 | #5 |
| `NOT_ASSISTANT_EVENT`, `NOT_ASSISTANT_PROCEDURE`, `CONFIRMER_NOT_TREATING_DOCTOR` | 422 | #6, #43 |
| `RECORD_EXISTS_FOR_APPOINTMENT` | 409 | #12 |
| `RECORD_LOCKED` | 422 | #3, #14, #16, #134 |
| `RECORD_HAS_LINKS`, `RECORD_NOT_DELETABLE` | 422 | #15 |
| `SIGNING_PIN_INVALID`, `SIGNING_PIN_NOT_SET`, `SIGNER_NOT_RECORD_DOCTOR` | 422 | #16–#18, #44 |
| `SIGNING_PIN_LOCKED` | 423 | #16–#18, #44, #103 |
| `EDS_CERT_REVOKED`, `EDS_SIGNER_MISMATCH`, `EDS_INVALID_SIGNATURE` | 422 | #16, #103 (B) |
| `AMENDMENT_NO_CHANGES` | 422 | #17 |
| `RECORD_NOT_SIGNED` | 422 | #24, #97 |
| `SYSTEM_TEMPLATE_READONLY` | 422 | #28, #112 |
| `PLAN_ITEM_NOT_PERFORMABLE`, `QUANTITY_EXCEEDS_REMAINING`, `APPOINTMENT_NOT_ACTIVE` | 422 | #40 |
| `PRICE_NOT_FOUND`, `NO_ACTIVE_PRICE_LIST`, `SERVICE_ARCHIVED` | 422 | #40, #46, #56, #58 |
| `DISCOUNT_LIMIT_EXCEEDED` | 422 | #40, #46, #57, #58, #59 |
| `REQUIRED_DOCUMENT_MISSING` | 422 | #40, #44 |
| `PROCEDURE_INVOICED` | 422 | #42 |
| `RECORD_DRAFT_NOT_ALLOWED` | 422 | #44 |
| `PLAN_NOT_EDITABLE`, `PLAN_NOT_DELETABLE`, `ITEM_NOT_EDITABLE`, `ITEM_NOT_DELETABLE` | 422 | #48, #49, #56, #58–#60 |
| `VARIANTS_LIMIT`, `VARIANT_SOURCE_INVALID` | 422 | #51 |
| `PLAN_EMPTY`, `PLAN_HAS_UNCONFIRMED_ITEMS` | 422 | #52 |
| `PLAN_EXPIRED`, `PLAN_NOT_PRESENTED` | 422 | #53, #70, #97 |
| `REVISION_OUTDATED`, `VARIANT_ALREADY_ACCEPTED` | 409 | #53 |
| `STAGE_NOT_EMPTY`, `STAGE_HAS_COMPLETED_ITEMS` | 422 | #64, #65 |
| `ITEM_NOT_SCHEDULABLE`, `PLAN_NOT_ACTIVE` | 422 | #69 |
| `CATEGORY_DEPTH_EXCEEDED`, `CATEGORY_NOT_EMPTY` | 422 | #72–#74 |
| `DEFAULT_PRICE_LIST_OVERLAP`, `DEFAULT_PRICE_LIST_REQUIRED` | 422 | #86–#88 |
| `PRICE_BACKDATING_FORBIDDEN` | 422 | #91, #93 |
| `PRICE_ROW_STARTED` | 409 | #91, #92 |
| `RELATED_PATIENT_MISMATCH` | 422 | #97, #134 |
| `REPRESENTATIVE_REQUIRED` | 422 | #53, #97, #103 |
| `PDF_NOT_READY` | 409/422 | #99, #101, #107 |
| `SIGNATURE_NOT_REQUIRED`, `NO_MESSAGING_CONSENT`, `CHANNEL_NOT_CONNECTED` | 422 | #52, #101, #107 |
| `SIGNATURE_TOO_SIMPLE`, `DOCUMENT_NOT_READ`, `KIOSK_SESSION_EXPIRED`, `SIGNER_ROLE_NOT_REQUIRED`, `SIGNER_NOT_DOCUMENT_DOCTOR` | 422 | #53, #103 |
| `DOCUMENT_IN_USE`, `VOID_WINDOW_EXPIRED` | 422 | #105, #106 |
| `STORAGE_QUOTA_EXCEEDED` | 422 | #118, #131 |
| `UPLOAD_INTEGRITY_FAILED` | 422 | #119 |
| `FILE_NOT_READY` | 422 | #104, #134 |
| `FILE_IN_SIGNED_RECORD`, `FILE_IN_SIGNED_DOCUMENT`, `DETACH_WINDOW_EXPIRED` | 422 | #135, #136 |
| `EXPORT_TOO_LARGE` | 422 | #129 |
| `UPLOAD_SESSION_LIMIT` | 422 | #131 |
| `ALREADY_MATCHED` | 409 | #127 |
| `OTP_INVALID` / `SIGN_LINK_EXPIRED` | 422 / 410 | #142 |

## 12. Открытые вопросы API

| ID | Вопрос | Предложение |
|---|---|---|
| API-CL-Q1 | Presigned POST (policy с `content-length-range`) vs PUT — расхождение api-specification §1.11 и backend-architecture §16.1 | POST-policy; поправить §1.11 (FILE-Q3 PRD) |
| API-CL-Q2 | `PATCH /medical-records/{id}` использует `base_version` в теле вместо `If-Match` (из-за офлайн-досылки и правила «своя версия») | Оставить как исключение, отметить в OpenAPI `x-concurrency: base_version` |
| API-CL-Q3 | Новые коды `rule`, выходящие за пример списка api-specification §1.7 (таблица §11) | Добавить в общий реестр кодов ошибок (`errors.yaml`) |
| API-CL-Q4 | `410 GONE` для истёкших публичных ссылок не входит в общий перечень §1.7 | Добавить `410 GONE` в общие коды |
| API-CL-Q5 | Фича-флаг `eds_signature` для ЭЦП (этап B) не определён в тарифах | Решение продукта при запуске REG |
