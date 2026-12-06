# API — Запись, лист ожидания, онлайн-запись, пациенты, уведомления (CAL, WL, BOOK, PAT, NOTIF)

> Версия 1.0 · 2026-12-07 · Часть 2 [API Specification](../api-specification.md), группа 02.
> Общие правила (аутентификация, контекст арендатора, формат ошибок, пагинация, `If-Match`, `Idempotency-Key`, rate limiting, WebSocket) — **только** в [api-specification.md](../api-specification.md), часть 1; здесь не повторяются. Бизнес-логика, проверки и критерии приёмки — [PRD 02-scheduling-patients](../../03-product/prd/02-scheduling-patients.md) (ссылки вида CAL-007). Имена полей и статусов — [database-design.md](../database-design.md) §6, §8, §14 и предложения DMP-SP-xx из PRD §7. Права — [user-roles.md](../../03-product/user-roles.md).

## 0. Соглашения группы

- Базовые URL: кабинет — `https://api.tisi.kz/api/v1`; публичная онлайн-запись — `https://api.tisi.kz/public/v1/booking/{org_slug}`; вебхуки — `https://api.tisi.kz/hooks/{provider}/{connection_id}` (часть 1, §1.2). В таблицах ниже пути кабинета указаны без префикса `/api/v1`.
- Время: запросы — ISO 8601 с зоной; ответы — UTC (`Z`) + `timezone` филиала. Интервал записи в JSON — пара `start`/`end` (в БД — `period tstzrange [start, end)`).
- Ошибки бизнес-правил — `422 BUSINESS_RULE_VIOLATION` с `details.rule` из каталога PRD §0.3; в описаниях ниже указывается только `rule` (например, «`PATIENT_ARCHIVED`» = `422 BUSINESS_RULE_VIOLATION`, `details.rule='PATIENT_ARCHIVED'`). Ошибки `401 UNAUTHENTICATED`, `403 SUBSCRIPTION_INACTIVE`, `429 RATE_LIMITED`, `500 INTERNAL` возможны у всех endpoint и не перечисляются.
- Мягкие предупреждения — массив `warnings: [{ "code", "message" }]` в теле успешного ответа (коды — PRD §0.3).
- Колонка «Аудит» — значение `x-audit` (действие в `audit.audit_logs`); «—» — не пишется.
- Scope прав: `org` / `branch` / `own` по матрице user-roles.md; объект вне scope → `404 NOT_FOUND` (RBAC-T01).

### 0.1. Объект `Appointment`

```json
{
  "id": "0193f0c2-6a1e-7c3d-9a10-3b5b8c1d2e01",
  "version": 4,
  "branch_id": "0193e000-0000-7000-8000-000000000b01",
  "timezone": "Asia/Almaty",
  "type": "visit",
  "status": "confirmed",
  "start": "2026-12-08T05:00:00Z",
  "end": "2026-12-08T05:45:00Z",
  "patient": { "id": "0193f0aa-…", "display_name": "Ахметова А. С.", "card_number": "000412", "phone_primary": "+77011234567", "age": 34, "has_medical_alerts": true, "has_debt": false },
  "masked": false,
  "doctor": { "id": "0193e111-…", "display_name": "Иванов А. П.", "color": "#2E7D32" },
  "assistant_id": null,
  "chair": { "id": "0193e222-…", "name": "Кресло 2" },
  "services": [
    { "id": "…", "service_id": "…", "name_localized": "Лечение кариеса", "tooth_numbers": [16], "quantity": 1, "planned_price": "25000.00", "currency": "KZT", "treatment_plan_item_id": null, "sort": 1 }
  ],
  "source": "admin",
  "title": null,
  "comment": "Просит утреннее время",
  "color": null,
  "reminders_enabled": true,
  "doctor_overlap_allowed": false,
  "series_id": null,
  "treatment_plan_id": null,
  "rescheduled_from_id": null,
  "cancel_reason_code": null,
  "cancel_comment": null,
  "confirmed_at": "2026-12-07T09:12:00Z",
  "confirmed_via": "whatsapp_reply",
  "arrived_at": null, "started_at": null, "completed_at": null,
  "lead_id": null, "booking_request_id": null, "waitlist_entry_id": null, "medical_record_id": null,
  "out_of_schedule": false,
  "created_at": "2026-12-06T10:00:00Z", "created_by": "0193e333-…",
  "updated_at": "2026-12-07T09:12:00Z", "updated_by": null
}
```

При `hide_other_doctors_patients=true` для врача чужая запись отдаётся с `"masked": true`, `"patient": null`, `"services": []`, `"comment": null` (CAL-026).

### 0.2. Объект `Patient` (краткий и полный)

Краткий (`PatientRef`, в списках и `expand`): `id`, `card_number`, `display_name`, `last_name`, `first_name`, `middle_name`, `birth_date`, `age`, `sex`, `phone_primary`, `has_medical_alerts`, `archived_at`, `merged_into_patient_id`. Полный (`GET /patients/{id}`):

```json
{
  "id": "0193f0aa-1111-7000-8000-000000000001",
  "version": 7,
  "card_number": "000412",
  "last_name": "Ахметова", "first_name": "Айгерим", "middle_name": "Серикқызы",
  "birth_date": "1992-04-15", "age": 34, "sex": "female",
  "iin_masked": "920415******", "has_iin": true,
  "phone_primary": "+77011234567", "email": "aigerim@example.kz", "address": "Алматы, ул. Абая, 10",
  "preferred_locale": "kk", "preferred_channel": "whatsapp",
  "source": { "id": "…", "name": "Instagram", "code": "instagram" },
  "referred_by": null,
  "primary_doctor": { "id": "…", "display_name": "Иванов А. П." },
  "home_branch_id": "0193e000-…",
  "photo_url": null,
  "has_medical_alerts": true,
  "notes": "Удобно звонить после 18:00",
  "tags": [ { "id": "…", "name": "VIP", "color": "#C62828" } ],
  "last_visit_at": "2026-11-20T06:00:00Z", "next_appointment_at": "2026-12-08T05:00:00Z",
  "processing_restricted_at": null, "archived_at": null, "archive_reason": null, "merged_into_patient_id": null,
  "created_at": "2025-02-01T08:00:00Z", "updated_at": "2026-12-01T10:00:00Z"
}
```

ИИН в открытом виде — только `GET /patients/{id}?reveal=iin` (аудит `patient.iin_revealed`, PAT-003).

## 1. Каталог endpoint

| № | Метод и путь | Назначение | Право (scope) / feature | Аудит | PRD |
|---|---|---|---|---|---|
| **Записи (CAL)** ||||||
| 1 | `GET /appointments/calendar` | Сетка календаря: ресурсы, записи, смены, перерывы, отсутствия, нерабочие дни | `appointments.appointment.read`; слои графиков — `staff.schedule.read` | — | CAL-001…006 |
| 2 | `GET /appointments/calendar/summary` | Загрузка по дням месяца | `appointments.appointment.read` | — | CAL-003 |
| 3 | `GET /appointments` | Список записей с фильтрами | `appointments.appointment.read` | — | CAL-025, CAL-027 |
| 4 | `POST /appointments` | Создание записи / блокировки (`Idempotency-Key`) | `appointments.appointment.create`; `block` — `appointments.block.manage`; обход — `appointments.override_conflict` | `appointment.created` | CAL-007, CAL-022 |
| 5 | `GET /appointments/{id}` | Запись | `appointments.appointment.read` | — | CAL-014 |
| 6 | `PATCH /appointments/{id}` | Ассистент, услуги, комментарий, цвет, план, напоминания, пациент | `appointments.appointment.update` | `appointment.updated` | CAL-014 |
| 7 | `DELETE /appointments/{id}` | Удаление блокировки без истории (CAL-BR-17) | `appointments.block.manage` | `appointment.deleted` | CAL-022 |
| 8 | `POST /appointments/{id}/move` | Перенос / изменение длительности / смена врача или кресла | `appointments.appointment.update` | `appointment.moved` | CAL-012, CAL-013 |
| 9 | `POST /appointments/{id}/cancel` | Отмена с причиной | `appointments.appointment.cancel` | `appointment.cancelled` | CAL-017 |
| 10 | `POST /appointments/{id}/status` | Переход статуса (`confirmed`, `scheduled`, `arrived`, `in_progress`, `completed`, `no_show`) | `appointments.appointment.status`; `no_show` — `appointments.appointment.cancel` | `appointment.status_changed` | CAL-015, CAL-016, CAL-018 |
| 11 | `GET /appointments/{id}/history` | Журнал `appointment_status_history` | `appointments.appointment.read` | — | CAL-019 |
| 12 | `POST /appointments/{id}/repeat` | Повторная запись / серия | `appointments.appointment.create` | `appointment.created` (на каждую) | CAL-020 |
| 13 | `GET /appointments/free-slots` | Поиск свободных окон (PRD §1.5) | `appointments.appointment.read` | — | CAL-021 |
| **Лист ожидания (WL)** ||||||
| 14 | `GET /waitlist` | Список заявок листа ожидания | `appointments.waitlist.manage` | — | WL-002 |
| 15 | `POST /waitlist` | Добавить | `appointments.waitlist.manage` | `waitlist_entry.created` | WL-001 |
| 16 | `GET /waitlist/{id}` | Заявка с историей предложений | `appointments.waitlist.manage` | — | WL-002 |
| 17 | `PATCH /waitlist/{id}` | Изменить пожелания, приоритет | `appointments.waitlist.manage` | `waitlist_entry.updated` | WL-002 |
| 18 | `POST /waitlist/{id}/cancel` | Закрыть заявку | `appointments.waitlist.manage` | `waitlist_entry.cancelled` | WL-002 |
| 19 | `GET /waitlist/matches` | Кандидаты на освободившееся окно | `appointments.waitlist.manage` | — | WL-003 |
| 20 | `POST /waitlist/{id}/offers` | Отправить предложение окна вручную | `appointments.waitlist.manage` + `comms.message.send` | `waitlist_offer.sent` | WL-004 |
| **Онлайн-запись — кабинет (BOOK)** ||||||
| 21 | `GET /booking-settings` | Настройки организации | `booking.settings.manage`; feature `online_booking` | — | BOOK-001 |
| 22 | `PUT /booking-settings` | Изменить настройки организации | `booking.settings.manage` | `booking.settings_changed` | BOOK-001 |
| 23 | `GET /booking-settings/branches/{branch_id}` | Настройки филиала (переопределения) | `booking.settings.manage` | — | BOOK-001 |
| 24 | `PUT /booking-settings/branches/{branch_id}` | Изменить настройки филиала | `booking.settings.manage` | `booking.settings_changed` | BOOK-001 |
| 25 | `GET /booking-requests` | Очередь заявок | `booking.request.manage` | — | BOOK-010 |
| 26 | `GET /booking-requests/{id}` | Заявка с кандидатами-пациентами | `booking.request.manage` | — | BOOK-010 |
| 27 | `POST /booking-requests/{id}/confirm` | Подтвердить (привязать/создать пациента) | `booking.request.manage` (+ `patients.patient.create` для нового) | `booking_request.confirmed` | BOOK-010 |
| 28 | `POST /booking-requests/{id}/reject` | Отклонить | `booking.request.manage` | `booking_request.rejected` | BOOK-010 |
| **Онлайн-запись — публичные (без авторизации)** ||||||
| 29 | `GET /public/v1/booking/{org_slug}/config` | Клиника, филиалы, тексты, тема | публично | — | BOOK-002 |
| 30 | `GET …/branches/{branch_id}/services` | Услуги для онлайн-записи | публично | — | BOOK-003 |
| 31 | `GET …/branches/{branch_id}/doctors` | Врачи (по услуге) | публично | — | BOOK-004 |
| 32 | `GET …/slots` | Свободные слоты | публично | — | BOOK-005 |
| 33 | `POST …/holds` | Удержание слота на 10 мин | публично + captcha | — | BOOK-006 |
| 34 | `DELETE …/holds/{hold_id}` | Снять удержание | `hold_token` | — | BOOK-006 |
| 35 | `POST …/otp` | Отправить код | `hold_token` | — | BOOK-008 |
| 36 | `POST …/otp/verify` | Проверить код | `hold_token` | — | BOOK-008 |
| 37 | `POST …/requests` | Создать заявку/запись (`Idempotency-Key`) | `hold_token` (+ `verification_token`) | `booking_request.created` | BOOK-009 |
| 38 | `GET …/manage/{token}` | Запись по ссылке пациента | токен ссылки | — | BOOK-011 |
| 39 | `POST …/manage/{token}/confirm` | Пациент подтверждает | токен ссылки | `appointment.status_changed` | BOOK-011 |
| 40 | `POST …/manage/{token}/cancel` | Пациент отменяет | токен ссылки | `appointment.cancelled` | BOOK-011 |
| 41 | `POST …/manage/{token}/reschedule` | Пациент переносит | токен ссылки + `hold_token` | `appointment.rescheduled` | BOOK-011 |
| 42 | `GET …/waitlist-offers/{token}` | Предложение окна из листа ожидания | токен предложения | — | WL-004 |
| 43 | `POST …/waitlist-offers/{token}/accept` | Принять предложение | токен предложения | `waitlist_offer.accepted` | WL-004 |
| 44 | `POST …/waitlist-offers/{token}/decline` | Отказаться | токен предложения | `waitlist_offer.declined` | WL-004 |
| **Пациенты (PAT)** ||||||
| 45 | `GET /patients` | Поиск и список | `patients.patient.read` | — | PAT-011 |
| 46 | `POST /patients` | Создание (`Idempotency-Key` рекомендован) | `patients.patient.create` | `patient.created` (+ `patient.duplicate_override`) | PAT-001 |
| 47 | `GET /patients/{id}` | Карточка | `patients.patient.read` | `patient.viewed` (`patient.iin_revealed` при `reveal=iin`) | PAT-002, PAT-003 |
| 48 | `PATCH /patients/{id}` | Изменение профиля | `patients.patient.update` | `patient.updated` | PAT-002 |
| 49 | `POST /patients/{id}/photo` | Установить фото (`file_id`) | `patients.patient.update` | `patient.updated` | PAT-002 |
| 50 | `GET /patients/{id}/summary` | Сводка визитов, лечения, денег | `patients.patient.read` (+ права разделов) | — | PAT-012 |
| 51 | `GET /patients/{id}/timeline` | Лента событий | `patients.patient.read` (+ права типов) | — | PAT-013 |
| 52 | `GET /patients/{id}/audit` | История изменений карточки | `org.audit.read` | — | PAT-019 |
| 53 | `POST /patients/export` | Экспорт списка в XLSX (фоново) | `patients.patient.export` | `patient.exported` | PAT-011 |
| 54 | `POST /patients/duplicates/check` | Скоринг дублей по введённым данным | `patients.patient.create` или `patients.patient.update` | — | PAT-014 |
| 55 | `GET /patients/duplicates` | Реестр пар | `patients.patient.merge` | — | PAT-015 |
| 56 | `POST /patients/duplicates/{pair_id}/dismiss` | «Не дубль» | `patients.patient.merge` | `patient.duplicate_dismissed` | PAT-015 |
| 57 | `GET /patients/merge-preview` | Предпросмотр объединения | `patients.patient.merge` | — | PAT-016 |
| 58 | `POST /patients/merge` | Объединение | `patients.patient.merge` | `patient.merged` (×2) | PAT-016 |
| 59 | `POST /patients/{id}/archive` | Архив | `patients.patient.archive` | `patient.archived` | PAT-017 |
| 60 | `POST /patients/{id}/restore` | Восстановление | `patients.patient.archive` | `patient.restored` | PAT-017 |
| 61 | `POST /patients/{id}/erasure-requests` | Регистрация запроса на удаление | `patients.patient.erase` | `patient.erasure_requested`, `patient.processing_restricted` | PAT-018 |
| 62 | `GET /patients/{id}/erasure-requests` | Запросы на удаление пациента | `patients.patient.erase` | — | PAT-018 |
| 63 | `POST /patient-erasure-requests/{id}/execute` | Анонимизация | `patients.patient.erase` | `patient.anonymized` | PAT-018 |
| 64 | `POST /patient-erasure-requests/{id}/cancel` | Отзыв запроса | `patients.patient.erase` | `patient.erasure_cancelled` | PAT-018 |
| 65 | `GET /patients/{id}/contacts` | Контакты | `patients.patient.read` | — | PAT-004 |
| 66 | `POST /patients/{id}/contacts` | Добавить контакт | `patients.patient.update` | `patient.contact_changed` | PAT-004 |
| 67 | `PATCH /patients/{id}/contacts/{contact_id}` | Изменить контакт / сделать основным | `patients.patient.update` | `patient.contact_changed` | PAT-004 |
| 68 | `DELETE /patients/{id}/contacts/{contact_id}` | Удалить контакт | `patients.patient.update` | `patient.contact_changed` | PAT-004 |
| 69 | `GET /patients/{id}/relations` | Связи и представители | `patients.patient.read` | — | PAT-005 |
| 70 | `POST /patients/{id}/relations` | Добавить связь | `patients.patient.update` | `patient.relation_changed` | PAT-005 |
| 71 | `PATCH /patients/{id}/relations/{relation_id}` | Изменить связь | `patients.patient.update` | `patient.relation_changed` | PAT-005 |
| 72 | `DELETE /patients/{id}/relations/{relation_id}` | Удалить связь | `patients.patient.update` | `patient.relation_changed` | PAT-005 |
| 73 | `GET /patients/{id}/alerts` | Предупреждения и аллергии | `patients.patient.read` (кроме роли B) | — | PAT-006 |
| 74 | `POST /patients/{id}/alerts` | Добавить | `patients.alert.manage` | `patient.alert_added` | PAT-006 |
| 75 | `PATCH /patients/{id}/alerts/{alert_id}` | Изменить | `patients.alert.manage` | `patient.alert_changed` | PAT-006 |
| 76 | `POST /patients/{id}/alerts/{alert_id}/archive` | Снять (архив) | `patients.alert.manage` | `patient.alert_archived` | PAT-006 |
| 77 | `GET /patients/{id}/anamnesis` | Текущая версия анамнеза | `patients.anamnesis.read` | `patient.medical_viewed` | PAT-007 |
| 78 | `GET /patients/{id}/anamnesis/versions` | Список версий | `patients.anamnesis.read` | — | PAT-007 |
| 79 | `GET /patients/{id}/anamnesis/versions/{version}` | Версия | `patients.anamnesis.read` | `patient.medical_viewed` | PAT-007 |
| 80 | `POST /patients/{id}/anamnesis` | Новая версия | `patients.anamnesis.update` | `patient.anamnesis_saved` | PAT-007 |
| 81 | `GET /patients/{id}/consents` | Согласия: текущие + журнал | `patients.patient.read` | — | PAT-008 |
| 82 | `POST /patients/{id}/consents` | Зафиксировать согласие/отказ | `patients.consent.manage` | `patient.consent_changed` | PAT-008 |
| 83 | `PUT /patients/{id}/tags` | Заменить набор тегов | `patients.patient.update` | `patient.updated` | PAT-009 |
| 84 | `GET /patients/{id}/files` | Галерея файлов пациента | `patients.file.read` | — | PAT-021 |
| 85 | `POST /patients/{id}/messenger-links` | Ссылка привязки Telegram | `comms.message.send` | `patient.messenger_link_created` | NOTIF-018 |
| 86 | `GET /patients/{id}/messenger-bindings` | Привязки мессенджеров | `patients.patient.read` | — | NOTIF-018 |
| 87 | `DELETE /patients/{id}/messenger-bindings/{binding_id}` | Отвязать | `comms.message.send` | `patient.messenger_unlinked` | NOTIF-018 |
| **Справочники пациентов** ||||||
| 88 | `GET /patient-tags` | Теги | `patients.patient.read` | — | PAT-009 |
| 89 | `POST /patient-tags` | Создать тег | `org.settings.update` | `patient_tag.created` | PAT-009 |
| 90 | `PATCH /patient-tags/{id}` | Изменить тег | `org.settings.update` | `patient_tag.updated` | PAT-009 |
| 91 | `DELETE /patient-tags/{id}` | Удалить тег (снимается со всех пациентов) | `org.settings.update` | `patient_tag.deleted` | PAT-009 |
| 92 | `GET /acquisition-sources` | Источники привлечения | `patients.patient.read` | — | PAT-010 |
| 93 | `POST /acquisition-sources` | Создать | `org.settings.update` | `acquisition_source.created` | PAT-010 |
| 94 | `PATCH /acquisition-sources/{id}` | Изменить | `org.settings.update` | `acquisition_source.updated` | PAT-010 |
| 95 | `POST /acquisition-sources/{id}/archive` | Архивировать | `org.settings.update` | `acquisition_source.archived` | PAT-010 |
| 96 | `POST /acquisition-sources/{id}/restore` | Восстановить | `org.settings.update` | `acquisition_source.restored` | PAT-010 |
| **Сообщения (NOTIF)** ||||||
| 97 | `GET /messages` | Журнал исходящих | `comms.message.read` | — | NOTIF-015 |
| 98 | `POST /messages` | Ручная отправка (`Idempotency-Key`) | `comms.message.send` | `message.sent_manually` | NOTIF-014 |
| 99 | `GET /messages/{id}` | Сообщение, события доставки, цепочка фолбэка | `comms.message.read` | — | NOTIF-015 |
| 100 | `POST /messages/{id}/cancel` | Отменить запланированное | `comms.message.send` | `message.cancelled` | NOTIF-015 |
| 101 | `POST /messages/{id}/retry` | Повторить неотправленное | `comms.message.send` | `message.retried` | NOTIF-013 |
| 102 | `GET /messages/stats` | Сводка по каналам и стоимости | `comms.message.read` (`org`/`branch`) | — | NOTIF-015 |
| 103 | `GET /inbound-messages` | Входящие ответы | `comms.message.read` | — | NOTIF-012 |
| 104 | `POST /inbound-messages/{id}/handle` | Отметить обработанным / переинтерпретировать | `comms.message.send` (+ `appointments.appointment.status`/`.cancel` для действия) | `inbound_message.handled` | NOTIF-012 |
| 105 | `GET /message-templates` | Шаблоны | `comms.template.manage` или `comms.message.send` (только активные `service`) | — | NOTIF-003 |
| 106 | `POST /message-templates` | Создать | `comms.template.manage` | `messaging.template_created` | NOTIF-003 |
| 107 | `GET /message-templates/{id}` | Шаблон | `comms.template.manage` | — | NOTIF-003 |
| 108 | `PATCH /message-templates/{id}` | Изменить | `comms.template.manage` | `messaging.template_updated` | NOTIF-003 |
| 109 | `POST /message-templates/{id}/archive` | Архивировать | `comms.template.manage` | `messaging.template_archived` | NOTIF-003 |
| 110 | `POST /message-templates/{id}/restore` | Восстановить | `comms.template.manage` | `messaging.template_restored` | NOTIF-003 |
| 111 | `POST /message-templates/{id}/reset` | Сбросить системный к стандартному | `comms.template.manage` | `messaging.template_reset` | NOTIF-003 |
| 112 | `POST /message-templates/{id}/preview` | Предпросмотр (рендер, сегменты, стоимость) | `comms.template.manage` или `comms.message.send` | — | NOTIF-003 |
| 113 | `GET /message-templates/variables` | Переменные по контекстам | `comms.template.manage` | — | NOTIF-003 |
| 114 | `POST /message-templates/{id}/whatsapp-submit` | Отправить на модерацию Meta | `comms.template.manage` | `messaging.template_submitted` | NOTIF-004 |
| 115 | `GET /message-channels` | Каналы | `org.integrations.manage`; краткий список применимых — `comms.message.send` | — | NOTIF-001 |
| 116 | `POST /message-channels` | Подключить SMS/Telegram/email | `org.integrations.manage` | `messaging.channel_connected` | NOTIF-001 |
| 117 | `POST /message-channels/whatsapp/embedded-signup` | Подключить WhatsApp (Meta Embedded Signup) | `org.integrations.manage` | `messaging.channel_connected` | NOTIF-001 |
| 118 | `GET /message-channels/{id}` | Канал | `org.integrations.manage` | — | NOTIF-001 |
| 119 | `PATCH /message-channels/{id}` | Изменить | `org.integrations.manage` | `messaging.channel_updated` | NOTIF-001 |
| 120 | `POST /message-channels/{id}/test` | Тестовое сообщение | `org.integrations.manage` | `messaging.channel_tested` | NOTIF-001, NOTIF-013 |
| 121 | `POST /message-channels/{id}/disable` | Отключить | `org.integrations.manage` | `messaging.channel_disabled` | NOTIF-001 |
| 122 | `POST /message-channels/{id}/enable` | Включить | `org.integrations.manage` | `messaging.channel_enabled` | NOTIF-001 |
| 123 | `PUT /message-channels/priority` | Порядок каскада | `org.integrations.manage` | `messaging.channel_priority_changed` | NOTIF-002 |
| 124 | `POST /message-channels/{id}/sync-templates` | Синхронизировать статусы шаблонов WhatsApp | `comms.template.manage` | — | NOTIF-004 |
| 125 | `GET /automation-rules` | Правила | `comms.automation.manage` | — | NOTIF-005, NOTIF-006 |
| 126 | `POST /automation-rules` | Создать правило | `comms.automation.manage`; feature `automations` | `automation.rule_created` | NOTIF-006 |
| 127 | `GET /automation-rules/{id}` | Правило | `comms.automation.manage` | — | NOTIF-006 |
| 128 | `PATCH /automation-rules/{id}` | Изменить | `comms.automation.manage` (условия — feature `automations`) | `automation.rule_updated` | NOTIF-005, NOTIF-006 |
| 129 | `POST /automation-rules/{id}/enable` | Включить | `comms.automation.manage` | `automation.rule_enabled` | NOTIF-005 |
| 130 | `POST /automation-rules/{id}/disable` | Выключить | `comms.automation.manage` | `automation.rule_disabled` | NOTIF-005 |
| 131 | `POST /automation-rules/{id}/archive` | Архивировать (не системное) | `comms.automation.manage` | `automation.rule_archived` | NOTIF-006 |
| 132 | `POST /automation-rules/{id}/restore` | Восстановить | `comms.automation.manage` | `automation.rule_restored` | NOTIF-006 |
| 133 | `POST /automation-rules/{id}/dry-run` | Пробный прогон без отправки | `comms.automation.manage` | — | NOTIF-006 |
| **Внутренние уведомления** ||||||
| 134 | `GET /notifications` | Мои уведомления | собственные | — | NOTIF-016 |
| 135 | `GET /notifications/unread-count` | Счётчик непрочитанных | собственные | — | NOTIF-016 |
| 136 | `POST /notifications/{id}/read` | Прочитано | собственные | — | NOTIF-016 |
| 137 | `POST /notifications/read-all` | Прочитать все | собственные | — | NOTIF-016 |
| 138 | `GET /notification-preferences` | Мои настройки (матрица) | собственные | — | NOTIF-017 |
| 139 | `PUT /notification-preferences` | Изменить настройки | собственные | `notification_preferences.updated` | NOTIF-017 |
| 140 | `POST /push-subscriptions` | Зарегистрировать WebPush (DMP-11) | собственные | — | NOTIF-016 |
| 141 | `DELETE /push-subscriptions/{id}` | Удалить подписку | собственные | — | NOTIF-016 |
| **Входящие вебхуки провайдеров** ||||||
| 142 | `GET /hooks/whatsapp_cloud/app` | Верификация подписки Meta (`hub.challenge`) | `hub.verify_token` | — | NOTIF-001 |
| 143 | `POST /hooks/whatsapp_cloud/app` | Статусы, входящие, статусы шаблонов WhatsApp | `X-Hub-Signature-256` | — | NOTIF-002, NOTIF-004, NOTIF-012 |
| 144 | `POST /hooks/telegram_bot/{channel_id}` | Обновления Telegram-бота | `X-Telegram-Bot-Api-Secret-Token` | — | NOTIF-012, NOTIF-018 |
| 145 | `POST /hooks/{mobizon\|smsc\|kazinfoteh}/{channel_id}` | DLR и входящие SMS | секрет в пути + allowlist IP | — | NOTIF-002, NOTIF-012 |
| 146 | `POST /hooks/smtp/{channel_id}` | Bounce/complaint email (ESP или разбор ящика) | секрет в пути | — | NOTIF-013 |

Итого: 146 REST-endpoint (125 кабинета, 16 публичных онлайн-записи, 5 вебхуков; WS-события — §9).

## 2. Записи (CAL)

### 2.1. `GET /appointments/calendar`

Оптимизирован для сетки: один запрос на видимый диапазон, без пагинации, только поля, нужные для отрисовки (полная запись — `GET /appointments/{id}`). Сервер читает `appointments` по индексу `ix_appointments__branch_period` (GiST, `period && [from, to)`), смены/перерывы/отсутствия — одним запросом на тип; ответ кэшируется в TanStack Query клиента, сервер — без кэша (данные меняются часто, инвалидация по WS).

Query: `branch_id` (обязателен; по умолчанию — `X-Branch-Id`), `date_from`, `date_to` (даты филиала; диапазон ≤ 42 дня), `resource` (`doctors` | `chairs` | `branches`), `doctor_ids`, `chair_ids`, `specialization_ids`, `include_cancelled` (по умолчанию — `calendar.show_cancelled`), `include` (`shifts,breaks,absences,closures` — по умолчанию все, на которые есть право).

```json
{
  "branch": { "id": "0193e000-…", "timezone": "Asia/Almaty", "working_hours": { "1": [["09:00","20:00"]], "6": [["10:00","16:00"]], "7": [] } },
  "range": { "date_from": "2026-12-07", "date_to": "2026-12-07" },
  "resources": [
    { "type": "doctor", "id": "0193e111-…", "display_name": "Иванов А. П.", "color": "#2E7D32", "specialization_ids": ["…"], "default_chair_id": "0193e222-…" },
    { "type": "doctor", "id": "0193e112-…", "display_name": "Сейткали Д. М.", "color": "#1565C0", "specialization_ids": ["…"], "default_chair_id": null }
  ],
  "appointments": [
    {
      "id": "0193f0c2-…", "version": 4, "type": "visit", "status": "confirmed",
      "start": "2026-12-07T04:00:00Z", "end": "2026-12-07T04:45:00Z",
      "doctor_id": "0193e111-…", "chair_id": "0193e222-…",
      "patient": { "id": "0193f0aa-…", "short_name": "Ахметова А.", "age": 34, "has_medical_alerts": true, "has_debt": false, "is_new": false },
      "masked": false,
      "services_short": ["Лечение кариеса", "Анестезия"], "services_more": 0,
      "source": "online_booking", "color": null, "out_of_schedule": false, "doctor_overlap_allowed": false, "title": null
    }
  ],
  "shifts": [ { "employee_id": "0193e111-…", "start": "2026-12-07T04:00:00Z", "end": "2026-12-07T13:00:00Z", "chair_id": "0193e222-…" } ],
  "breaks": [ { "employee_id": "0193e111-…", "start": "2026-12-07T08:00:00Z", "end": "2026-12-07T08:30:00Z", "title": "Обед" } ],
  "absences": [ { "employee_id": "0193e112-…", "date_from": "2026-12-07", "date_to": "2026-12-14", "type_name": "Отпуск", "status": "approved" } ],
  "closures": [],
  "generated_at": "2026-12-07T03:59:58Z"
}
```

Ошибки: `403 FORBIDDEN` (филиал вне scope; `details.required_permission`), `422 VALIDATION_ERROR` (`date_to` — `range_too_large`, `date_from_after_date_to`; `resource` — `invalid_enum`). Без `staff.schedule.read` ключи `shifts`, `breaks`, `absences` отсутствуют (AC-CAL-006-3). p95 ≤ 400 мс для 15 врачей × 7 дней (NFR-003).

### 2.2. `GET /appointments/calendar/summary`

Query: `branch_id`, `month` (`YYYY-MM`), `doctor_ids`. Ответ — по дням: `{ "days": [ { "date": "2026-12-07", "appointments": 42, "booked_minutes": 1890, "shift_minutes": 3600, "load": 0.53, "closed": false, "doctors_absent": 1 } ] }`. Ошибки: `403`, `422 VALIDATION_ERROR` (`month`).

### 2.3. `GET /appointments`

Курсорный список (часть 1, §1.6). Фильтры: `branch_id`, `date_from`/`date_to` (≤ 366 дней), `status` (множ.), `doctor_id`, `chair_id`, `patient_id`, `source`, `type`, `confirmed` (`true`/`false`), `out_of_schedule=true` (CAL-027), `booking_request_id`, `series_id`, `q` (ФИО/телефон пациента). Сортировка: `start` (по умолч.), `-start`, `created_at`. `expand=patient,doctor,services`. Ответ — `{ data: Appointment[], page }`. Ошибки: `400 BAD_REQUEST` (сортировка), `403`, `422 VALIDATION_ERROR`.

### 2.4. `POST /appointments`

Заголовки: `Idempotency-Key` (обязателен), `X-Branch-Id`.

```json
{
  "branch_id": "0193e000-0000-7000-8000-000000000b01",
  "type": "visit",
  "patient_id": "0193f0aa-1111-7000-8000-000000000001",
  "doctor_id": "0193e111-…",
  "assistant_id": null,
  "chair_id": "0193e222-…",
  "start": "2026-12-08T10:00:00+05:00",
  "end": "2026-12-08T10:45:00+05:00",
  "services": [ { "service_id": "…", "tooth_numbers": [16], "quantity": 1, "treatment_plan_item_id": null } ],
  "comment": "Просит утреннее время",
  "treatment_plan_id": null,
  "waitlist_entry_id": null,
  "reminders_enabled": true,
  "color": null,
  "override_schedule": false,
  "override_comment": null,
  "allow_doctor_overlap": false
}
```

`201 Created`, `ETag: "v1"`, тело — `Appointment` (§0.1) + `warnings`:

```json
{ "id": "0193f0c2-…", "version": 1, "status": "scheduled", "start": "2026-12-08T05:00:00Z", "end": "2026-12-08T05:45:00Z", "…": "…",
  "warnings": [ { "code": "PATIENT_HAS_DEBT", "message": "Долг пациента 12 000 ₸" }, { "code": "MEDICAL_ALERTS", "message": "Аллергия: лидокаин (высокая)" } ] }
```

Блокировка времени: `type='block'`, `patient_id` отсутствует, `title` 1–100 (право `appointments.block.manage`). `type='online_request_hold'` → `422 VALIDATION_ERROR`.

Ошибки (CAL-007, CAL-009, CAL-011):

| HTTP | code / rule | Когда |
|---|---|---|
| 409 | `APPOINTMENT_CONFLICT` | Нарушено `ex_appointments__doctor_overlap` / `__chair_overlap` / `__patient_overlap`; `details.conflicts[]` (`appointment_id`, `resource`, `period`, `patient_display`) |
| 422 | `OUTSIDE_SCHEDULE`, `DOCTOR_ON_BREAK`, `DOCTOR_ABSENT`, `BRANCH_CLOSED` | Вне графика; `details.can_override` |
| 422 | `NOT_A_DOCTOR`, `DOCTOR_NOT_IN_BRANCH`, `CHAIR_NOT_BOOKABLE` | Неверный ресурс |
| 422 | `PATIENT_ARCHIVED`, `PATIENT_MERGED` (`details.survivor_patient_id`), `PATIENT_PROCESSING_RESTRICTED` | Состояние пациента |
| 422 | `APPOINTMENT_IN_PAST` | Раньше `now − past_edit_hours` |
| 422 | `DOCTOR_OVERLAP_NOT_ALLOWED`, `DOCTOR_PARALLEL_LIMIT` | Параллельная работа (CAL-010) |
| 422 | `VALIDATION_ERROR` | Поля: `end_before_start`, `duration_out_of_range`, `required_for_visit`, `invalid_tooth_number` |
| 403 | `FORBIDDEN` | Нет права / `scope='own'` и чужой врач / `override_schedule` без `appointments.override_conflict` |
| 409 | `IDEMPOTENCY_KEY_REUSED`, `REQUEST_IN_PROGRESS` | Идемпотентность |

Конкурентность: два администратора одновременно создают запись на одно время к одному врачу — оба запроса доходят до `INSERT`, EXCLUDE пропускает первый, второй получает `409 APPOINTMENT_CONFLICT` с `details.conflicts[0].appointment_id` первой записи (AC-CAL-009-1). Явных блокировок нет.

### 2.5. `GET /appointments/{id}` и `PATCH /appointments/{id}`

`GET` — `Appointment` с `expand=history_preview,messages_preview` (последние 5 событий истории и сообщений). `PATCH` (`If-Match`) принимает только: `assistant_id`, `services` (полная замена), `comment`, `color`, `treatment_plan_id`, `reminders_enabled`, `patient_id` (только `scheduled`/`confirmed`), `title` (для `block`). Время/врач/кресло → `422 VALIDATION_ERROR` (`code=use_move_endpoint`).

```json
{ "services": [ { "service_id": "…", "quantity": 1, "tooth_numbers": [16] }, { "service_id": "…", "quantity": 1 } ], "comment": "Добавлена анестезия", "reminders_enabled": false }
```

`200` + `Appointment`. Ошибки: `409 VERSION_CONFLICT` (`details.current`), `422 PATIENT_CHANGE_FORBIDDEN`, `422 APPOINTMENT_IMMUTABLE` (конечный статус), `409 APPOINTMENT_CONFLICT` (смена пациента на занятого в это время), `403`, `404`.

### 2.6. `DELETE /appointments/{id}`

Только `type='block'`, созданные автором < 10 минут назад (CAL-BR-17); иначе `422 VALIDATION_ERROR` (`code=delete_not_allowed`, используйте `/cancel`). `204 No Content`. WS `appointment.deleted`.

### 2.7. `POST /appointments/{id}/move`

`If-Match` обязателен.

```json
{
  "start": "2026-12-08T11:00:00+05:00",
  "end": "2026-12-08T11:45:00+05:00",
  "doctor_id": "0193e111-…",
  "chair_id": "0193e223-…",
  "track_as_reschedule": false,
  "reason_code": "clinic",
  "comment": null,
  "notify_patient": true,
  "override_schedule": false,
  "override_comment": null,
  "allow_doctor_overlap": false
}
```

- `track_as_reschedule=false` — изменение текущей записи; `200`, `Appointment` (новая `version`; при `confirmed` и `reset_confirmation_on_move` — `status='scheduled'`).
- `track_as_reschedule=true` (CAL-013, `reason_code` обязателен при `calendar.require_cancel_reason`): старая запись → `rescheduled`, новая создаётся с `rescheduled_from_id`; `201`:

```json
{ "previous": { "id": "0193f0c2-…", "status": "rescheduled", "version": 5 }, "appointment": { "id": "0193f0d9-…", "status": "scheduled", "rescheduled_from_id": "0193f0c2-…", "version": 1, "…": "…" }, "warnings": [] }
```

Ошибки: как `POST /appointments` + `409 VERSION_CONFLICT`, `409 STATE_CONFLICT` (перенос `in_progress`/конечных), `422 APPOINTMENT_IMMUTABLE`. Перенос в «занятое» время двумя пользователями одновременно — второй `409 APPOINTMENT_CONFLICT`; перенос одной записи двумя пользователями — второй `409 VERSION_CONFLICT`.

### 2.8. `POST /appointments/{id}/cancel`

```json
{ "cancel_reason_code": "patient_request", "cancel_comment": "Заболела", "notify_patient": true, "add_to_waitlist": { "preferred_dates": "[2026-12-10,2026-12-20)", "preferred_time_from": "17:00", "preferred_time_to": "20:00" } }
```

`cancel_reason_code ∈ {patient_request, patient_ill, doctor_unavailable, clinic, duplicate, other}`; `other` требует `cancel_comment` 3–500. `200`: `{ "appointment": Appointment, "waitlist_entry_id": "…|null", "messages_cancelled": 2 }`. Ошибки: `409 STATE_CONFLICT` (`details.from`, `details.allowed`), `409 VERSION_CONFLICT`, `422 APPOINTMENT_HAS_PROCEDURES`, `422 VALIDATION_ERROR` (`cancel_reason_code` — `required`), `403`.

### 2.9. `POST /appointments/{id}/status`

```json
{ "to": "confirmed", "confirmed_via": "call", "comment": null }
```

`to ∈ {scheduled, confirmed, arrived, in_progress, completed, no_show}` (отмена и перенос — отдельные endpoint). Доп. поля: `confirmed_via` (для `confirmed`: `call`, `whatsapp_reply`, `sms_link`, `telegram`, `online`; из кабинета — только `call`), `reason_code` (для `no_show`, необязателен). `200`:

```json
{ "id": "0193f0c2-…", "version": 6, "status": "arrived", "arrived_at": "2026-12-08T04:58:12Z", "medical_record_id": null, "warnings": [] }
```

Для `in_progress` ответ содержит `medical_record_id` (черновик MED); для `completed` — `warnings: [{"code":"NO_PROCEDURES"}]`, если нет `performed_procedures`. Ошибки: `409 STATE_CONFLICT` (`details.from`, `details.to`, `details.allowed`), `409 VERSION_CONFLICT`, `409 APPOINTMENT_CONFLICT` (`no_show → scheduled`, окно занято), `422 VALIDATION_ERROR` (`doctor_id` — `required` для `in_progress`), `422 APPOINTMENT_HAS_PROCEDURES` (`no_show`), `403`.

### 2.10. `GET /appointments/{id}/history`

```json
{
  "data": [
    { "id": "…", "changed_at": "2026-12-07T09:12:00Z", "actor": { "type": "system", "display_name": "Ответ пациента (WhatsApp)" },
      "from_status": "scheduled", "to_status": "confirmed", "reason_code": null, "comment": null,
      "period_before": null, "period_after": null, "doctor_before": null, "doctor_after": null, "chair_before": null, "chair_after": null },
    { "id": "…", "changed_at": "2026-12-06T10:30:00Z", "actor": { "type": "user", "membership_id": "…", "display_name": "Жанар К." },
      "from_status": "scheduled", "to_status": "scheduled", "reason_code": "clinic",
      "period_before": ["2026-12-08T04:00:00Z", "2026-12-08T04:45:00Z"], "period_after": ["2026-12-08T05:00:00Z", "2026-12-08T05:45:00Z"],
      "doctor_before": null, "doctor_after": null, "chair_before": "0193e222-…", "chair_after": "0193e223-…" }
  ],
  "page": { "next_cursor": null, "has_more": false, "limit": 50 }
}
```

Ошибки: `403`, `404`.

### 2.11. `POST /appointments/{id}/repeat`

```json
{ "mode": "series", "rule": { "freq": "weekly", "interval": 1, "count": 8, "weekdays": [2] }, "keep_time": true, "keep_doctor": true, "keep_chair": true, "keep_services": true, "atomic": true }
```

`mode ∈ {single, series}`; для `single` — `start`/`end` (и опционально `doctor_id`, `chair_id`). `count` ≤ 52 (`SERIES_LIMIT`); `until` (дата) — альтернатива `count`. `201`:

```json
{ "series_id": "0193f100-…", "created": [ { "id": "…", "start": "2026-12-15T05:00:00Z" } ], "skipped": [ { "start": "2026-12-29T05:00:00Z", "reason": "BRANCH_CLOSED" } ] }
```

При `atomic=true` и хотя бы одном конфликте — ничего не создаётся: `409 APPOINTMENT_CONFLICT` с `details.conflicts[]` по всем датам или `422` с `details.rule` первой причины и `details.failures[]`. Требует `Idempotency-Key`.

### 2.12. `GET /appointments/free-slots`

Query: `branch_id` (обяз.), `service_ids` или `duration_min` (5–720), `doctor_ids` | `specialization_id` | без них — любой, `chair_id`, `date_from` (по умолч. сегодня), `date_to` (≤ 31 день), `weekdays` (`1,2,3,4,5`), `time_from`/`time_to` (`HH:MM`), `patient_id` (исключить занятость), `allow_doctor_overlap` (bool), `limit` (по умолч. 50, ≤ 200).

```json
{
  "duration_min": 45,
  "step_minutes": 15,
  "timezone": "Asia/Almaty",
  "days": [
    { "date": "2026-12-08", "slots": [
      { "start": "2026-12-08T12:00:00Z", "end": "2026-12-08T12:45:00Z", "doctor_id": "0193e111-…", "chair_id": "0193e222-…" },
      { "start": "2026-12-08T12:15:00Z", "end": "2026-12-08T13:00:00Z", "doctor_id": "0193e111-…", "chair_id": "0193e222-…" } ] }
  ],
  "truncated": false
}
```

Слот — подсказка; создание записи может вернуть `409 APPOINTMENT_CONFLICT`. Ошибки: `422 VALIDATION_ERROR` (`range_too_large`, `duration_out_of_range`, `time_from_after_time_to`, `invalid_weekday`), `403`.

## 3. Лист ожидания (WL)

Объект `WaitlistEntry`: `id`, `version`, `branch_id`, `patient` (PatientRef), `doctor_id`, `service_id`, `duration_min`, `preferred_dates` (`"[2026-12-10,2026-12-24)"`), `preferred_time_from`, `preferred_time_to`, `preferred_weekdays`, `priority` (`normal`, `urgent`), `status` (`waiting`, `offered`, `booked`, `cancelled`, `expired`), `appointment_id`, `comment`, `expires_at`, `offers` (только в `GET /waitlist/{id}`: `[{ id, period, status, expires_at, channel }]`), `created_at`.

### 3.1. `POST /waitlist`

```json
{
  "branch_id": "0193e000-…",
  "patient_id": "0193f0aa-…",
  "doctor_id": "0193e111-…",
  "service_id": null,
  "duration_min": 60,
  "preferred_dates": "[2026-12-08,2026-12-22)",
  "preferred_time_from": "17:00",
  "preferred_time_to": "20:00",
  "preferred_weekdays": [1, 2, 3, 4, 5],
  "priority": "normal",
  "comment": "Может прийти за 1 час",
  "expires_at": null
}
```

`201`: `WaitlistEntry` + `available_slots` (до 5 уже свободных окон, формат `free-slots`). Ошибки: `422 WAITLIST_DUPLICATE` (`details.entry_id`), `422 PATIENT_ARCHIVED`/`PATIENT_MERGED`/`PATIENT_PROCESSING_RESTRICTED`, `422 VALIDATION_ERROR` (`preferred_dates` — `range_too_long`, `start_in_past`; `preferred_time_from` — `time_from_after_time_to`), `403`, `404`.

### 3.2. `GET /waitlist`, `GET /waitlist/{id}`, `PATCH /waitlist/{id}`, `POST /waitlist/{id}/cancel`

- `GET /waitlist` — фильтры `branch_id`, `status` (по умолч. `waiting,offered`), `doctor_id`, `service_id`, `priority`, `patient_id`, `q`; сортировка `-priority,created_at` (по умолч.), `expires_at`.
- `PATCH` (`If-Match`) — поля из `POST`, кроме `branch_id`, `patient_id`; только в `waiting`. Ошибки: `409 STATE_CONFLICT`, `409 VERSION_CONFLICT`.
- `POST /waitlist/{id}/cancel` — `{ "reason": "patient_declined" | "booked_elsewhere" | "other", "comment": "…" }` → `200`, `status='cancelled'`; активные предложения отзываются. Ошибки: `409 STATE_CONFLICT` (уже `booked`/`cancelled`/`expired`).

### 3.3. `GET /waitlist/matches`

Query: `branch_id`, `doctor_id`, `start`, `end` (освободившееся окно). Ответ — до 5 кандидатов по WL-BR-04/05:

```json
{ "window": { "start": "2026-12-08T12:00:00Z", "end": "2026-12-08T13:00:00Z", "doctor_id": "0193e111-…", "chair_id": "0193e222-…" },
  "candidates": [ { "entry_id": "…", "patient": { "id": "…", "display_name": "Сапарова Г. Т.", "phone_primary": "+77012223344" }, "priority": "urgent", "waiting_since": "2026-11-28T09:00:00Z", "fits_duration": true, "has_service_consent": true } ] }
```

### 3.4. `POST /waitlist/{id}/offers`

Ручная отправка предложения окна (шаблон `waitlist_offer`): `{ "start": "…", "end": "…", "doctor_id": "…", "chair_id": "…", "ttl_minutes": 30 }`. `201`: `{ "offer_id": "…", "expires_at": "…", "message_id": "…" }`. Ошибки: `422 NO_CONSENT`, `422 CHANNEL_NOT_CONFIGURED`, `409 APPOINTMENT_CONFLICT` (окно уже занято), `409 STATE_CONFLICT` (заявка не `waiting`). Автоматические предложения (WL-004) создаются воркером тем же сервисом.

## 4. Онлайн-запись (BOOK)

### 4.1. `GET/PUT /booking-settings`, `GET/PUT /booking-settings/branches/{branch_id}`

```json
{
  "version": 3,
  "enabled": true,
  "min_lead_minutes": 120,
  "max_days_ahead": 30,
  "slot_step_minutes": 15,
  "require_sms_otp": true,
  "auto_confirm": false,
  "services_mode": "selected",
  "selected_service_ids": ["…", "…"],
  "show_prices": false,
  "allow_any_doctor": true,
  "max_active_bookings_per_phone": 2,
  "patient_cancel_min_minutes": 120,
  "patient_reschedule_enabled": true,
  "captcha_mode": "auto",
  "require_birth_date": false,
  "welcome_text": { "ru": "Запишитесь онлайн за 1 минуту", "kk": "Бір минутта онлайн жазылыңыз" },
  "theme": { "primary_color": "#0B6E4F" },
  "public_url": "https://book.tisi.kz/smile-almaty",
  "qr_url": "https://api.tisi.kz/public/v1/booking/smile-almaty/qr.svg"
}
```

Филиальные настройки — те же поля (кроме `public_url`), `null` = наследовать организационные; ответ филиала содержит `effective` (итоговые значения). `PUT` — `If-Match`. Ошибки: `422 VALIDATION_ERROR` (`min_lead_minutes` 0–10080, `max_days_ahead` 1–180, `slot_step_minutes` ∈ {5,10,15,20,30,60}, `selected_service_ids` — `required_for_selected`/`not_online_bookable`), `403 FEATURE_NOT_IN_PLAN` (`details.feature='online_booking'`), `409 VERSION_CONFLICT`.

### 4.2. `GET /booking-requests`, `GET /booking-requests/{id}`

Фильтры: `branch_id`, `status` (по умолч. `pending`), `date_from`/`date_to` (по `requested_period`), `created_from`/`created_to`. Элемент:

```json
{
  "id": "0193f200-…", "version": 1, "status": "pending", "branch_id": "…",
  "doctor_id": "0193e111-…", "service_id": "…", "start": "2026-12-09T09:00:00Z", "end": "2026-12-09T09:30:00Z",
  "full_name": "Нурланов Ерлан", "phone": "+77075556677", "phone_verified_at": "2026-12-07T08:01:10Z",
  "birth_date": null, "comment": "Болит зуб", "is_for_child": false,
  "patient_id": null, "matched_by": null, "appointment_id": "0193f201-…",
  "utm": { "source": "instagram", "campaign": "dec" }, "created_at": "2026-12-07T08:01:15Z",
  "candidates": [ { "patient_id": "…", "display_name": "Нурланов Е. К.", "score": 85, "level": "likely", "reasons": ["phone", "name_exact"] } ]
}
```

`candidates` — только в `GET /booking-requests/{id}`. `ip`, `user_agent` — только для O/M.

### 4.3. `POST /booking-requests/{id}/confirm`

```json
{ "patient_mode": "link", "patient_id": "0193f0aa-…", "new_patient": null, "start": null, "end": null, "doctor_id": null, "chair_id": null, "notify_patient": true }
```

`patient_mode ∈ {link, create}`; при `create` — `new_patient` (поля `POST /patients`, предзаполненные из заявки) и право `patients.patient.create`; `start`/`end`/`doctor_id`/`chair_id` — при изменении слота. `If-Match` обязателен. `200`: `{ "booking_request": {…, "status": "confirmed"}, "appointment": Appointment, "patient_created": false }`. Ошибки: `409 STATE_CONFLICT` (не `pending`), `409 VERSION_CONFLICT` (второй администратор), `409 APPOINTMENT_CONFLICT` (новое время занято), `422 DUPLICATE_SUSPECTED` (при `create` и скоринге ≥ 80 без `confirm_not_duplicate`), `422 PATIENT_*`.

### 4.4. `POST /booking-requests/{id}/reject`

`{ "rejected_reason": "no_slot", "rejected_comment": "Врач заболел", "notify_patient": true }` → `200`, удержание удалено. Ошибки: `409 STATE_CONFLICT`, `409 VERSION_CONFLICT`, `422 VALIDATION_ERROR` (`rejected_reason` — `invalid_enum`; `other` без комментария).

### 4.5. Публичные endpoint `/public/v1/booking/{org_slug}/…`

Общее: без авторизации; `org_slug` не найден, онлайн-запись выключена или подписка неактивна → `404 NOT_FOUND` / `422 BOOKING_DISABLED` (страница показывает телефон); `Accept-Language` выбирает язык текстов; лимиты — часть 1, §1.10 (60 чтений/мин на IP, 5 заявок/час на IP, 3/сутки на телефон, OTP 3/10 мин). Ответы не содержат ПДн других пациентов и внутренних идентификаторов сотрудников, кроме `doctor_id` для выбора.

**`GET /config`** →

```json
{ "organization": { "name": "Smile Dental", "logo_url": "https://…", "default_locale": "ru", "locales": ["ru", "kk"] },
  "branches": [ { "id": "0193e000-…", "name": "Smile на Абая", "address": "Алматы, пр. Абая, 52", "phone": "+77272223344", "timezone": "Asia/Almaty", "map": { "lat": 43.238, "lng": 76.889 }, "enabled": true } ],
  "settings": { "require_sms_otp": true, "show_prices": false, "allow_any_doctor": true, "max_days_ahead": 30, "captcha_site_key": "…", "captcha_required": false },
  "welcome_text": "Запишитесь онлайн за 1 минуту", "theme": { "primary_color": "#0B6E4F" },
  "consent_text": { "version": "2026-11-01", "url": "https://book.tisi.kz/smile-almaty/consent?v=2026-11-01" } }
```

**`GET /branches/{branch_id}/services`** → `{ "categories": [ { "name": "Терапия", "services": [ { "id": "…", "name": "Консультация терапевта", "duration_min": 30, "price_from": null, "price_to": null, "currency": "KZT" } ] } ], "allow_consultation": true }` (цены — только при `show_prices`).

**`GET /branches/{branch_id}/doctors?service_id=`** → `{ "doctors": [ { "id": "…", "display_name": "Иванов Алексей", "specializations": ["Терапевт"], "photo_url": "…", "bio": "…", "nearest_slot": "2026-12-08T12:00:00Z" } ], "any_doctor_available": true }`.

**`GET /slots`** — query `branch_id`, `service_id` (или `consultation=true`), `doctor_id` (или `any`), `date_from`, `date_to` (≤ 7 дней). Ответ:

```json
{ "timezone": "Asia/Almaty", "duration_min": 30,
  "days": [ { "date": "2026-12-08", "slots": [ { "start": "2026-12-08T12:00:00Z", "doctor_id": "0193e111-…" }, { "start": "2026-12-08T12:15:00Z", "doctor_id": "0193e112-…" } ] } ],
  "next_available_date": "2026-12-08" }
```

`chair_id` не раскрывается; подбирается при удержании. Ошибки: `422 VALIDATION_ERROR` (`range_too_large`, `date_in_past`), `422 BOOKING_HORIZON`.

**`POST /holds`**

```json
{ "branch_id": "0193e000-…", "service_id": "…", "doctor_id": "0193e111-…", "start": "2026-12-08T17:00:00+05:00", "captcha_token": "…", "previous_hold_id": null }
```

`201`: `{ "hold_id": "0193f300-…", "hold_token": "hT9…(43 символа)", "expires_at": "2026-12-07T08:11:00Z", "start": "2026-12-08T12:00:00Z", "end": "2026-12-08T12:30:00Z", "doctor": { "id": "…", "display_name": "Иванов Алексей" } }`. Создаёт `appointments` `type='online_request_hold'` (EXCLUDE гарантирует уникальность). Необязательные поля: `manage_token` (перенос по ссылке BOOK-011), `waitlist_offer_token` не используется — предложения листа ожидания уже держат окно. Ошибки: `409 APPOINTMENT_CONFLICT` (слот занят — `details.conflicts` без ПДн; клиент обновляет слоты), `422 CAPTCHA_FAILED`, `422 BOOKING_LEAD_TIME`, `422 BOOKING_HORIZON`, `422 OUTSIDE_SCHEDULE`/`DOCTOR_ON_BREAK`/`DOCTOR_ABSENT`/`BRANCH_CLOSED`, `429 RATE_LIMITED` (> 2 удержаний на IP). Конкурентность: два пациента одновременно удерживают один слот — второй `409 APPOINTMENT_CONFLICT` (AC-BOOK-006).

**`DELETE /holds/{hold_id}`** — заголовок `X-Hold-Token`; `204`. Неверный токен → `404`.

**`POST /otp`** — `{ "hold_id": "…", "hold_token": "…", "phone": "+77075556677", "channel": "sms" }` (`channel ∈ {sms, whatsapp}`, по наличию каналов). `202`: `{ "otp_id": "…", "expires_at": "…", "resend_after": 60, "length": 4 }` — одинаковый ответ для любых номеров. Ошибки: `422 HOLD_EXPIRED`, `422 VALIDATION_ERROR` (`invalid_phone`), `429 RATE_LIMITED`.

**`POST /otp/verify`** — `{ "otp_id": "…", "code": "4821" }` → `200`: `{ "verification_token": "eyJ…", "expires_at": "…" }`. Ошибки: `422 OTP_INVALID` (`details.attempts_left`), `422 OTP_EXPIRED`, `422 OTP_ATTEMPTS_EXCEEDED`.

**`POST /requests`** (`Idempotency-Key` обязателен; ключ привязан к `hold_id`, DMP-41)

```json
{
  "hold_id": "0193f300-…", "hold_token": "hT9…", "verification_token": "eyJ…",
  "last_name": "Нурланов", "first_name": "Ерлан", "middle_name": null,
  "phone": "+77075556677", "birth_date": null, "email": null, "comment": "Болит зуб",
  "is_for_child": false, "child": null,
  "consents": { "personal_data": true, "consent_text_version": "2026-11-01", "service_messages": ["whatsapp", "sms"], "marketing": false },
  "locale": "ru",
  "utm": { "source": "instagram", "medium": "bio", "campaign": "dec" },
  "website": ""
}
```

`201`:

```json
{ "request_id": "0193f200-…", "status": "pending",
  "appointment": { "start": "2026-12-08T12:00:00Z", "end": "2026-12-08T12:30:00Z", "timezone": "Asia/Almaty", "doctor_name": "Иванов Алексей", "branch_name": "Smile на Абая", "address": "Алматы, пр. Абая, 52" },
  "manage_url": "https://book.tisi.kz/smile-almaty/manage/mT4…", "ics_url": "https://api.tisi.kz/public/v1/booking/smile-almaty/manage/mT4…/event.ics" }
```

`status='confirmed'` при `auto_confirm=true` и подтверждённом телефоне. Ошибки: `422 HOLD_EXPIRED`, `422 OTP_INVALID` (нет/неверный `verification_token` при `require_sms_otp`), `422 BOOKING_LIMIT_PER_PHONE`, `422 BOOKING_LEAD_TIME`, `422 VALIDATION_ERROR` (`consents.personal_data` — `must_be_true`; `last_name` — `invalid_chars`), `409 IDEMPOTENCY_KEY_REUSED`, `429 RATE_LIMITED`. Заполненный honeypot `website` → `201` с фиктивным `request_id`, заявка не создаётся.

**`GET /manage/{token}`** → `{ "status": "scheduled", "can_confirm": true, "can_cancel": true, "can_reschedule": true, "cancel_deadline": "2026-12-08T10:00:00Z", "appointment": { "start": "…", "end": "…", "doctor_name": "…", "branch_name": "…", "address": "…", "phone": "…" } }`. Ошибки: `422 MANAGE_LINK_EXPIRED` (без деталей записи).

**`POST /manage/{token}/confirm`** → `200` `{ "status": "confirmed" }` (`confirmed_via='sms_link'`). **`POST /manage/{token}/cancel`** — `{ "reason": "patient_request", "comment": "…" }` → `200` `{ "status": "cancelled" }`; `422 PATIENT_CANCEL_TOO_LATE` (`details.branch_phone`). **`POST /manage/{token}/reschedule`** — `{ "hold_id": "…", "hold_token": "…" }` (новый слот, удержанный через `POST /holds` с полем `manage_token` — тогда занятость самой переносимой записи пациента не учитывается, а лимит `BOOKING_LIMIT_PER_PHONE` не применяется) → `201` `{ "status": "rescheduled", "new_appointment": {…}, "manage_url": "…" }`; `409 APPOINTMENT_CONFLICT`, `422 HOLD_EXPIRED`. Общие: `409 STATE_CONFLICT` (запись уже начата/отменена), `422 MANAGE_LINK_EXPIRED`.

**`GET /waitlist-offers/{token}`** → `{ "status": "sent", "expires_at": "…", "slot": { "start": "…", "end": "…", "doctor_name": "…", "branch_name": "…" } }`; **`POST …/accept`** → `201` `{ "status": "accepted", "appointment": {…}, "manage_url": "…" }` (создание записи; при занятом окне — `422 OFFER_TAKEN`); **`POST …/decline`** → `200` `{ "status": "declined" }`. Истёкшее — `422 OFFER_EXPIRED`.

## 5. Пациенты (PAT)

### 5.1. `GET /patients`

Query: `q` (ФИО, телефон в любом формате — нормализуется к E.164, номер карты, ИИН — только полные 12 цифр через `iin_hash`), `branch_id`, `primary_doctor_id`, `tag_ids`, `source_id`, `sex`, `age_from`/`age_to`, `birthday_from`/`birthday_to` (`MM-DD`), `last_visit_before`/`last_visit_after`, `has_debt` (при `finance.invoice.read`), `has_alerts`, `created_from`/`created_to`, `archived` (`false` по умолч. | `true` | `all`), `include_merged=false`. Сортировка: `relevance` (при `q`), `last_name`, `-last_visit_at`, `-created_at`, `card_number`. `fields`, `limit` (≤ 200), `include_total`.

```json
{ "data": [ { "id": "0193f0aa-…", "card_number": "000412", "display_name": "Ахметова Айгерим Серикқызы", "age": 34, "phone_primary": "+77011234567",
    "last_visit_at": "2026-11-20T06:00:00Z", "next_appointment_at": "2026-12-08T05:00:00Z", "primary_doctor": { "id": "…", "display_name": "Иванов А. П." },
    "balance": { "amount": "-12000.00", "currency": "KZT" }, "tags": [ { "id": "…", "name": "VIP" } ], "has_medical_alerts": true, "archived_at": null } ],
  "page": { "next_cursor": "eyJ…", "has_more": true, "limit": 50 } }
```

`balance` — только при `finance.invoice.read`. Ошибки: `400` (сортировка), `422 VALIDATION_ERROR`. p95 ≤ 300 мс на 30 000 пациентов (NFR-005).

### 5.2. `POST /patients`

```json
{
  "last_name": "Ахметова", "first_name": "Айгерим", "middle_name": "Серикқызы",
  "phone": "+77011234567", "birth_date": "1992-04-15", "sex": "female",
  "iin": "920415450123", "email": null, "address": null,
  "source_id": "…", "referred_by_patient_id": null, "primary_doctor_id": null,
  "preferred_locale": "kk", "preferred_channel": "whatsapp",
  "card_number": null, "notes": null, "tag_ids": [],
  "consents": [ { "channel": "whatsapp", "purpose": "service", "granted": true, "source": "verbal_admin" } ],
  "confirm_not_duplicate": false, "duplicate_override_reason": null
}
```

`201` + `Patient` + `warnings`. Ошибки (PAT-001): `422 VALIDATION_ERROR` (`errors[].code`: `required`, `too_long`, `invalid_chars`, `invalid_phone`, `invalid_date`, `invalid_enum`, `invalid_email`, `not_found`, `not_a_doctor`), `IIN_INVALID`, `PATIENT_IIN_DUPLICATE` (`details.patient_id` — если пациент виден пользователю), `CARD_NUMBER_TAKEN`, `DUPLICATE_SUSPECTED`:

```json
{ "type": "https://docs.tisi.kz/errors/BUSINESS_RULE_VIOLATION", "title": "Похоже, такой пациент уже есть", "status": 422, "code": "BUSINESS_RULE_VIOLATION",
  "request_id": "req_01JF…", "errors": [],
  "details": { "rule": "DUPLICATE_SUSPECTED", "candidates": [ { "patient_id": "0193f0aa-…", "display_name": "Ахметова А. С.", "birth_date": "1992-04-15", "phone_masked": "+7 701 *** ** 67", "score": 95, "level": "likely", "reasons": ["phone", "name_exact", "birth_date"] } ] } }
```

Конкурентность: два администратора одновременно создают пациента с одним ИИН — второй получает `PATIENT_IIN_DUPLICATE` (уникальный индекс `ux_patients__org_iin_hash`); без ИИН — оба создаются, пара попадает в реестр дублей (PAT-015).

### 5.3. `GET /patients/{id}`, `PATCH /patients/{id}`, `POST /patients/{id}/photo`

`GET` → `Patient` (§0.2); `?reveal=iin` → добавляет `iin` (аудит). Поглощённая карточка → `200` с `merged_into_patient_id` (клиент перенаправляет), `PATCH` по ней → `PATIENT_MERGED`. `PATCH` (`If-Match`): поля `POST /patients`, кроме `consents`, `tag_ids`, `phone` (контакты — §5.8), `card_number` (только `manual_allowed`). Изменение ФИО/даты рождения/ИИН повторно проверяет дубли (`DUPLICATE_SUSPECTED` при ≥ 80 без `confirm_not_duplicate`). `POST /photo` — `{ "file_id": "…" }` (файл `ready`, изображение) → `200` `{ "photo_url": "…" }`. Ошибки: `409 VERSION_CONFLICT` (`details.current`, `details.updated_by`), `422 …` как `POST`, `404`.

### 5.4. `GET /patients/{id}/summary`

```json
{ "visits": { "completed": 14, "no_show": 1, "cancelled": 2, "first_visit_at": "2025-02-03T05:00:00Z", "last_visit_at": "2026-11-20T06:00:00Z" },
  "next_appointment": { "id": "…", "start": "2026-12-08T05:00:00Z", "doctor_name": "Иванов А. П.", "status": "confirmed" },
  "treatment_plans": { "active": 1, "accepted_amount": "480000.00", "completed_amount": "210000.00", "currency": "KZT" },
  "finance": { "balance": "-12000.00", "deposit": "0.00", "debt": "12000.00", "paid_total": "640000.00", "currency": "KZT" },
  "open_tasks": 1, "alerts": [ { "type": "allergy", "title": "Лидокаин", "severity": "high" } ] }
```

Блоки без права (`finance`, `treatment_plans`) отсутствуют.

### 5.5. `GET /patients/{id}/timeline`

Query: `types` (`appointments,medical,finance,communications,documents,profile,tasks`), `branch_id`, `date_from`/`date_to`, `cursor`, `limit` (≤ 100, по умолч. 50).

```json
{ "data": [
    { "id": "ash:0193f5…", "occurred_at": "2026-12-07T09:12:00Z", "type": "appointment.status_changed", "group": "appointments",
      "title": "Запись подтверждена пациентом (WhatsApp)", "actor": { "type": "system" }, "branch_id": "…",
      "entity": { "type": "appointment", "id": "0193f0c2-…" }, "data": { "from": "scheduled", "to": "confirmed" }, "source_patient_id": "0193f0aa-…" },
    { "id": "pay:0193f6…", "occurred_at": "2026-11-20T07:10:00Z", "type": "payment.completed", "group": "finance",
      "title": "Оплата 25 000 ₸ (Kaspi QR)", "actor": { "type": "user", "display_name": "Жанар К." }, "entity": { "type": "payment", "id": "…" }, "data": { "amount": "25000.00", "currency": "KZT" }, "source_patient_id": "0193f0aa-…" } ],
  "page": { "next_cursor": "eyJ…", "has_more": true, "limit": 50 } }
```

`source_patient_id` ≠ `id` пациента — событие из поглощённой карточки. События без права на группу не возвращаются.

### 5.6. `GET /patients/{id}/audit`

Обёртка над `audit.audit_logs` по `patient_id`: `{ data: [ { id, created_at, action, actor, changes: { field: [old, new] }, ip_masked } ], page }`; ИИН и медданные в `changes` маскированы. Фильтры `action`, `date_from`/`date_to`.

### 5.7. Дубли и объединение

**`POST /patients/duplicates/check`**

```json
{ "last_name": "Ахметова", "first_name": "Айгерим", "middle_name": null, "birth_date": "1992-04-15", "sex": "female", "iin": null, "phones": ["87011234567"], "email": null, "exclude_patient_id": null }
```

`200`: `{ "candidates": [ { "patient_id": "…", "display_name": "Ахметова А. С.", "birth_date": "1992-04-15", "phone_masked": "+7 701 *** ** 67", "score": 95, "level": "likely", "reasons": [ { "code": "phone", "points": 40 }, { "code": "name_exact", "points": 30 }, { "code": "birth_date", "points": 25 } ], "restricted": false } ] }` (до 5; `restricted=true` — кандидат вне scope, данные скрыты). p95 ≤ 200 мс.

**`GET /patients/duplicates`** — фильтры `status` (`open` по умолч.), `level`, `score_from`; элемент `{ pair_id, score, level, reasons, status, detected_at, patient_a: PatientRef, patient_b: PatientRef }`. **`POST /patients/duplicates/{pair_id}/dismiss`** — `{ "comment": "Близнецы" }` → `200` `{ "status": "dismissed" }`; `409 STATE_CONFLICT`, если пара уже `merged`.

**`GET /patients/merge-preview?survivor_id=…&merged_id=…`**

```json
{ "survivor": { "id": "…", "version": 7 }, "merged": { "id": "…", "version": 2 },
  "fields": [ { "field": "last_name", "survivor": "Ахметова", "merged": "Ахметова", "equal": true },
              { "field": "birth_date", "survivor": null, "merged": "1992-04-15", "equal": false, "default": "merged" },
              { "field": "iin", "survivor": "920415******", "merged": null, "equal": false, "default": "survivor" } ],
  "counts": { "appointments": { "survivor": 12, "merged": 3 }, "medical_records": { "survivor": 10, "merged": 1 }, "invoices": { "survivor": 9, "merged": 2 }, "payments": { "survivor": 11, "merged": 2 }, "attachments": { "survivor": 25, "merged": 4 }, "documents": { "survivor": 6, "merged": 1 }, "outbound_messages": { "survivor": 40, "merged": 6 } },
  "conflicts": [ { "code": "both_dental_charts_non_empty" }, { "code": "different_primary_doctor" } ],
  "blocking": [] }
```

`blocking` — `MERGE_IIN_MISMATCH`, `MERGE_ALREADY_MERGED`, `MERGE_SAME_PATIENT` (тогда `POST /patients/merge` вернёт ту же ошибку).

**`POST /patients/merge`**

```json
{ "survivor_patient_id": "…", "merged_patient_id": "…", "survivor_version": 7, "merged_version": 2,
  "field_resolution": { "birth_date": "merged", "iin": "survivor", "notes": "concat", "phone_primary_contact_id": "…" },
  "reason": "Одна пациентка, карточка создана при онлайн-записи", "confirm_last_name": "Ахметова" }
```

`200`: `{ "patient": Patient, "merge_id": "…", "moved_counts": { "appointments": 3, "invoices": 2, "…": 0 }, "tasks_created": ["…"], "mode": "sync" }`; при > 20 000 связанных строк — `202 Accepted` `{ "merge_id": "…", "mode": "async" }` (обе карточки заблокированы на время выполнения — `GET /patients/{id}` возвращает `merge_in_progress: true`, изменения отклоняются `409 STATE_CONFLICT`; завершение — уведомление инициатору и WS `patient.merged`). Ошибки: `MERGE_SAME_PATIENT`, `MERGE_ALREADY_MERGED`, `MERGE_IIN_MISMATCH`, `409 VERSION_CONFLICT`, `422 VALIDATION_ERROR` (`reason` < 5 символов, `confirm_last_name` не совпадает, неизвестное поле в `field_resolution`), `403`.

### 5.8. Контакты, связи, предупреждения, анамнез, согласия, теги, файлы

| Endpoint | Тело запроса (пример) | Ответ | Ошибки |
|---|---|---|---|
| `POST /patients/{id}/contacts` | `{ "type": "phone", "value": "8 701 123 45 67", "label": "мобильный", "is_primary": true }` | `201` `{ id, type, value, value_normalized: "+77011234567", label, is_primary, verified_at: null, whatsapp_unavailable_at: null }` | `422 VALIDATION_ERROR` (`invalid_phone`, `duplicate_contact`), `warnings: PHONE_SHARED` (номер у другого пациента) |
| `PATCH /patients/{id}/contacts/{contact_id}` | `{ "is_primary": true }` | `200` контакт; `phone_primary` пересчитан | `409 VERSION_CONFLICT` |
| `DELETE /patients/{id}/contacts/{contact_id}` | — | `204` | `422 VALIDATION_ERROR` (`code=last_required_phone` при `required_fields ∋ phone`) |
| `POST /patients/{id}/relations` | `{ "related_patient_id": null, "full_name": "Ахметов Серик", "phone": "+77019998877", "relation": "parent", "is_legal_representative": true, "is_payer": true, "receives_messages": true }` | `201` связь | `422 VALIDATION_ERROR` (`relation` — `invalid_enum`; `self_relation`; `receiver_already_set`) |
| `PATCH/DELETE /patients/{id}/relations/{relation_id}` | `{ "receives_messages": false }` | `200` / `204` | `LEGAL_REPRESENTATIVE_REQUIRED` (удаление единственного представителя несовершеннолетнего с подписанными документами) |
| `POST /patients/{id}/alerts` | `{ "type": "allergy", "code": "ALG-LIDOCAINE", "title": "Лидокаин", "severity": "high", "note": "Отёк в 2023" }` | `201` alert; `has_medical_alerts=true` | `422 VALIDATION_ERROR` (`severity`, `title` 1–200) |
| `PATCH /patients/{id}/alerts/{alert_id}`, `POST …/archive` | `{ "severity": "critical", "confirm": true }` / `{ "reason": "Ошибочно" }` | `200` | `409 VERSION_CONFLICT` |
| `GET /patients/{id}/anamnesis` | — | `{ "version": 3, "template": { "id": "…", "name": "Анкета здоровья", "schema": {…} }, "answers": { "pregnancy": false, "anticoagulants": true, "chronic": ["diabetes_2"] }, "filled_by_patient": false, "signed_document_id": null, "created_at": "…", "created_by": {…} }` | `403` (A без `patients.anamnesis.read`), `404` (нет анкеты) |
| `GET /patients/{id}/anamnesis/versions` | — | `{ data: [ { version, created_at, created_by, filled_by_patient, changed_keys: ["anticoagulants"] } ] }` | `403` |
| `POST /patients/{id}/anamnesis` | `{ "template_id": "…", "answers": {…}, "filled_by_patient": false, "based_on_version": 3 }` | `201` `{ version: 4, … }`, `warnings: [{code:"ANAMNESIS_UPDATED_CONCURRENTLY"}]` если `based_on_version` < max | `422 VALIDATION_ERROR` (`answers.<key>` — по JSON-схеме шаблона) |
| `GET /patients/{id}/consents` | — | `{ "current": [ { "channel": "whatsapp", "purpose": "service", "granted": true, "source": "online_booking", "recorded_at": "…" } ], "log": [ … ] }` | — |
| `POST /patients/{id}/consents` | `{ "channel": "sms", "purpose": "marketing", "granted": false, "source": "verbal_admin", "document_id": null, "comment": "Попросила не присылать акции" }` | `201` запись журнала; `cancelled_messages: 3` | `422 VALIDATION_ERROR` (`document_id` обязателен при `signed_document`; `comment` обязателен при `verbal_admin`) |
| `PUT /patients/{id}/tags` | `{ "tag_ids": ["…", "…"] }` | `200` `{ tags: [...] }` | `422 VALIDATION_ERROR` (> 20, `not_found`) |
| `GET /patients/{id}/files` | query `category`, `tooth`, `entity_type`, `date_from/to` | `{ data: [ { attachment_id, file_id, category, tooth, caption, entity_type, entity_id, taken_at, preview_url, mime, size, source_patient_id } ], page }` | `403` |
| `POST /patients/{id}/messenger-links` | `{ "channel_id": "…", "send_via": "sms" \| null }` | `201` `{ "url": "https://t.me/SmileBot?start=Xk…", "qr_svg_url": "…", "expires_at": "…", "message_id": "…|null" }` | `CHANNEL_NOT_CONFIGURED`, `NO_CONSENT` (при `send_via`) |
| `GET /patients/{id}/messenger-bindings` | — | `{ data: [ { id, channel_id, channel: "telegram", linked_at, phone_verified: true, unlinked_at: null } ] }` | — |
| `DELETE /patients/{id}/messenger-bindings/{binding_id}` | — | `204` | — |

### 5.9. Архив, восстановление, удаление ПДн, экспорт

- `POST /patients/{id}/archive` — `{ "reason": "moved", "comment": "Переехала в Астану" }` (`reason ∈ {moved, deceased, duplicate_card, patient_request, other}`) → `200` `Patient` (`archived_at`); `PATIENT_HAS_FUTURE_APPOINTMENTS` (`details.appointment_ids`), `409 VERSION_CONFLICT`.
- `POST /patients/{id}/restore` — `{}` → `200`; `PATIENT_IIN_DUPLICATE`, `PATIENT_MERGED`.
- `POST /patients/{id}/erasure-requests` — `{ "received_at": "2026-12-05", "channel": "written", "basis_file_id": "…", "comment": "Заявление вх. №45" }` → `201`:

```json
{ "id": "0193f700-…", "status": "scheduled", "processing_restricted_at": "2026-12-07T10:00:00Z",
  "retention_until": { "medical_records": "2031-11-20", "imaging": "2036-11-20", "finance": "2031-11-20", "audit": "2031-12-07" },
  "execute_after": "2036-11-20", "response_due": "2026-12-10" }
```

- `GET /patients/{id}/erasure-requests` → `{ data: [ … ] }`.
- `POST /patient-erasure-requests/{id}/execute` — `{ "confirm_last_name": "Ахметова" }` → `200` `{ "status": "executed", "anonymized_fields": ["last_name", "first_name", "…"], "files_deleted": 12 }`; `RETENTION_PERIOD_ACTIVE` (`details.retention_until`), `409 STATE_CONFLICT`.
- `POST /patient-erasure-requests/{id}/cancel` — `{ "reason": "Пациент отозвал заявление" }` → `200`; ограничение обработки снимается только явным флагом `lift_restriction: true`.
- `POST /patients/export` — тело = фильтры `GET /patients` + `columns[]` → `202` `{ "export_id": "…", "status": "queued" }`; готовность — уведомление и `GET /exports/{id}` (SET).

### 5.10. Теги и источники

- `GET /patient-tags` → `{ data: [ { id, name, color, patients_count } ] }`; `POST` `{ "name": "Ортодонтия", "color": "#6A1B9A" }` (имя 1–50, уникально без регистра — `422 VALIDATION_ERROR` `code=duplicate_name`); `PATCH` (`If-Match`); `DELETE` → `204` (связи удаляются).
- `GET /acquisition-sources?archived=false` → `{ data: [ { id, name, code, channel_type, is_system, archived_at } ] }`; `POST` `{ "name": "Партнёр «Фитнес-клуб»", "channel_type": "partner" }`; `PATCH`; `POST …/archive` (`SYSTEM_OBJECT` для системных), `POST …/restore`.

## 6. Сообщения, шаблоны, каналы, правила (NOTIF)

### 6.1. Объект `OutboundMessage`

```json
{
  "id": "0193f800-…", "version": 3,
  "patient": { "id": "0193f0aa-…", "display_name": "Ахметова А. С." },
  "recipient_relation_id": null,
  "channel": "whatsapp", "channel_id": "0193e900-…", "to_address_masked": "+7 701 *** ** 67",
  "template": { "id": "…", "code": "appointment_reminder_24h", "name": "Напоминание за сутки" },
  "automation_rule_id": "…", "sent_by_membership_id": null,
  "purpose": "service", "locale": "kk",
  "related_type": "appointment", "related_id": "0193f0c2-…",
  "scheduled_at": "2026-12-07T05:00:00Z",
  "status": "delivered", "attempts": 1, "last_error": null, "error_code": null,
  "provider_message_id": "wamid.HBgM…",
  "cost": "8.20", "cost_currency": "KZT", "segments": null,
  "fallback_of_message_id": null,
  "body": "Сәлеметсіз бе, Айгерим! Ертең 10:00-де Иванов А. П. дәрігерге жазылдыңыз…",
  "events": [ { "status": "sent", "occurred_at": "2026-12-07T05:00:03Z" }, { "status": "delivered", "occurred_at": "2026-12-07T05:00:05Z" } ],
  "fallbacks": [],
  "created_at": "2026-12-06T10:00:01Z"
}
```

`events`, `fallbacks`, `body` — только в `GET /messages/{id}`; полный `to_address` — при `patients.patient.read` на пациента.

### 6.2. `GET /messages`, `GET /messages/{id}`, `GET /messages/stats`

`GET /messages` — фильтры `date_from`/`date_to` (по `scheduled_at`, ≤ 93 дня), `branch_id`, `patient_id`, `related_type`, `related_id`, `channel`, `status` (множ.), `purpose`, `automation_rule_id`, `template_id`, `manual=true`, `errors_only=true`; сортировка `-scheduled_at` (по умолч.), `scheduled_at`. `GET /messages/stats?date_from&date_to&branch_id&group_by=channel|rule|day`:

```json
{ "currency": "KZT", "rows": [ { "channel": "whatsapp", "sent": 1840, "delivered": 1792, "read": 1501, "failed": 48, "skipped_no_consent": 37, "skipped_quiet_hours": 5, "cost": "15088.00" },
                               { "channel": "sms", "sent": 210, "delivered": 201, "read": null, "failed": 9, "cost": "3486.00" } ],
  "reminders": { "appointments_with_reminder": 1650, "confirmed_by_patient": 1012, "confirmation_rate": 0.613 } }
```

### 6.3. `POST /messages`

Заголовок `Idempotency-Key` обязателен.

```json
{ "patient_id": "0193f0aa-…", "recipient_relation_id": null,
  "channel": "auto",
  "template_id": "…", "text": null, "locale": null,
  "related_type": "appointment", "related_id": "0193f0c2-…",
  "scheduled_at": null, "confirm_outside_window": false }
```

`channel ∈ {auto, whatsapp, sms, telegram, email}`; ровно одно из `template_id` / `text` (`text` 1–1000; для SMS ≤ 670). `201` `OutboundMessage` (`status='queued'` или `scheduled`), `warnings` (`OUTSIDE_SEND_WINDOW`). Ошибки: `NO_CONSENT` (`details.channel`), `CHANNEL_NOT_CONFIGURED`, `WHATSAPP_TEMPLATE_REQUIRED`, `PATIENT_PROCESSING_RESTRICTED`, `PATIENT_MERGED`, `PATIENT_ARCHIVED`, `422 VALIDATION_ERROR` (`marketing_template_not_allowed`, `outside_send_window_unconfirmed`, `template_or_text_required`, `too_long`), `409 IDEMPOTENCY_KEY_REUSED`, `429 RATE_LIMITED` (30/мин на пользователя), `404` (пациент вне scope).

### 6.4. `POST /messages/{id}/cancel`, `POST /messages/{id}/retry`

- `cancel` (`If-Match`) — только `scheduled` → `200` (`status='cancelled'`, `last_error='cancelled_by_user'`); иначе `409 STATE_CONFLICT` (`details.from`).
- `retry` — только `failed` и `skipped_no_channel` → `201` новое сообщение (`dedupe_key` + `:retry{N}`); `MESSAGE_OUTDATED`, `MESSAGE_NOT_RETRYABLE`, `NO_CONSENT`.

### 6.5. `GET /inbound-messages`, `POST /inbound-messages/{id}/handle`

Элемент: `{ id, channel, channel_id, from_address_masked, patient: PatientRef|null, body, received_at, related_message_id, related_appointment_id, interpreted_action: "confirm"|"cancel"|"stop"|"unknown", status: "new"|"auto_processed"|"handled"|"ignored", processed_at, handled_by }`. Фильтры: `status`, `interpreted_action`, `branch_id`, `patient_id`, `date_from/to`.

`POST /inbound-messages/{id}/handle`:

```json
{ "action": "cancel_appointment", "appointment_id": "0193f0c2-…", "cancel_reason_code": "patient_request", "reply": true }
```

`action ∈ {mark_handled, ignore, confirm_appointment, cancel_appointment, stop_marketing, stop_all}` → `200` `{ "inbound_message": {…, "status": "handled"}, "appointment": Appointment|null }`. Ошибки: `409 STATE_CONFLICT` (сообщение уже обработано; переход записи недопустим), `403` (нет права на действие с записью).

### 6.6. Шаблоны сообщений

Объект `MessageTemplate`:

```json
{ "id": "…", "version": 5, "code": "appointment_reminder_24h", "name": "Напоминание за сутки", "is_system": true,
  "channel": null, "purpose": "service", "context": "appointment",
  "bodies": { "ru": "Здравствуйте, {patient_first_name}! Напоминаем о визите {appointment_date} в {appointment_time} к врачу {doctor_name}, {branch_name}. Ответьте 1 — подтверждаю, 2 — отменить. {manage_link}",
              "kk": "Сәлеметсіз бе, {patient_first_name}! …" },
  "variables": ["patient_first_name", "appointment_date", "appointment_time", "doctor_name", "branch_name", "manage_link"],
  "buttons": [ { "id": "confirm" }, { "id": "cancel" } ],
  "whatsapp": { "ru": { "status": "approved", "name": "tisi_appointment_reminder_24h_v2", "category": "UTILITY" }, "kk": { "status": "pending", "name": "tisi_appointment_reminder_24h_v2", "category": "UTILITY", "approved_name": "tisi_appointment_reminder_24h_v1" } },
  "used_by_rule_ids": ["…"], "archived_at": null, "updated_at": "…" }
```

- `GET /message-templates` — фильтры `purpose`, `channel`, `context`, `is_system`, `archived`. Для пользователей только с `comms.message.send` — активные `service`-шаблоны без `whatsapp`-деталей.
- `POST` — `{ code, name, channel, purpose, context, bodies, buttons }` → `201`; `PATCH` (`If-Match`) — `name`, `bodies`, `buttons`, `channel` (не для системных: `code`, `purpose`, `context` неизменяемы → `422 VALIDATION_ERROR`, `code=immutable_field`). Ошибки: `TEMPLATE_VARIABLE_UNKNOWN` (`details.variables`), `TEMPLATE_DEFAULT_LOCALE_MISSING`, `MARKETING_DISABLED`, `422 VALIDATION_ERROR` (`code` — `invalid_format`, `duplicate_code`; `bodies.ru` — `too_long`), `409 VERSION_CONFLICT`; `warnings: MEDICAL_TERMS_DETECTED`.
- `POST …/archive` — `TEMPLATE_IN_USE` (`details.rule_ids`), `SYSTEM_OBJECT`; `POST …/restore`; `POST …/reset` (только системные; иначе `422 VALIDATION_ERROR`).
- `POST /message-templates/{id}/preview` — `{ "locale": "kk", "channel": "sms", "patient_id": null, "appointment_id": null, "bodies_override": null }` → `{ "text": "…", "length": 142, "encoding": "UCS-2", "segments": 3, "estimated_cost": { "amount": "49.80", "currency": "KZT", "channel_id": "…" }, "missing_variables": [] }`. `bodies_override` позволяет предпросмотр несохранённого текста.
- `GET /message-templates/variables` → `{ "contexts": { "appointment": [ { "name": "appointment_date", "description": "Дата визита", "example": "8 декабря" }, … ], "invoice": [ … ] } }`.
- `POST /message-templates/{id}/whatsapp-submit` — `{ "locales": ["ru", "kk"] }` → `202` `{ "submissions": [ { "channel_id": "…", "locale": "ru", "status": "pending" } ] }`; `CHANNEL_NOT_CONFIGURED` (нет WhatsApp-канала).

### 6.7. Каналы сообщений

Объект `MessageChannel`:

```json
{ "id": "0193e900-…", "version": 2, "channel": "whatsapp", "provider": "whatsapp_cloud", "branch_id": null,
  "status": "active", "last_error": null, "priority": 1, "sender_name": null, "display_address": "+7 727 222 33 44",
  "config_masked": { "waba_id": "1234…", "phone_number_id": "1098…", "access_token": "••••3f9a" },
  "quality_rating": "GREEN", "messaging_limit_tier": "TIER_1K", "risk_acknowledged_at": null,
  "health_checked_at": "2026-12-07T09:45:00Z", "stats_30d": { "sent": 2010, "cost": "16481.00", "currency": "KZT" }, "created_at": "…" }
```

- `POST /message-channels` (SMS/Telegram/email):

```json
{ "channel": "sms", "provider": "mobizon", "branch_id": null, "sender_name": "SmileDent", "config": { "api_key": "kz7f…", "api_domain": "api.mobizon.kz" }, "priority": 2, "risk_acknowledged": false }
```

Для Telegram — `config: { "bot_token": "123456:ABC…" }` (сервер вызывает `getMe`, `setWebhook`); для `smtp` — `host`, `port`, `username`, `password`, `from_email`. `201` `MessageChannel`. Ошибки: `422 VALIDATION_ERROR` (`provider_channel_mismatch`, `credentials_invalid` — `details.provider_error`, `duplicate_channel`, `sender_name` — `invalid_format`), `403`.

- `POST /message-channels/whatsapp/embedded-signup` — `{ "code": "AQBx…", "waba_id": "…", "phone_number_id": "…", "branch_id": null }` → `201` `MessageChannel`, `templates_submission: "queued"`. Ошибки: `CHANNEL_NOT_CONFIGURED` (`details.provider_error` от Meta), `422 VALIDATION_ERROR` (`code` — `expired`).
- `PATCH /message-channels/{id}` (`If-Match`) — `sender_name`, `branch_id`, `config` (частичная замена секретов), `priority`.
- `POST /message-channels/{id}/test` — `{ "to": "+77011234567" }` (или `chat_id` для Telegram) → `200` `{ "result": "sent", "provider_message_id": "…", "latency_ms": 840 }` или `{ "result": "failed", "error_kind": "auth", "error": "Неверный API-ключ" }` (тестовое сообщение не пишется в журнал пациентов). Лимит 10/час на канал.
- `POST …/disable` / `…/enable` → `200`; при `disable` запланированные сообщения по каналу перепланируются каскадом при отправке. `enable` выполняет `healthCheck` (`422 VALIDATION_ERROR` `credentials_invalid`).
- `PUT /message-channels/priority` — `{ "order": ["0193e900-…", "0193e901-…", "0193e902-…"], "version": 4 }` (версия набора каналов организации) → `200`; `409 VERSION_CONFLICT`; `422 VALIDATION_ERROR` (`order` — не все каналы / чужие id).
- `POST /message-channels/{id}/sync-templates` → `202` `{ "job_id": "…" }`.

### 6.8. Правила автоматизации

Объект `AutomationRule`:

```json
{ "id": "…", "version": 3, "code": "appointment_reminder_24h", "is_system": true, "name": "Напоминание за 24 часа",
  "trigger": "appointment.reminder", "offset_minutes": -1440,
  "conditions": { "branch_ids": [], "doctor_ids": [], "service_ids": [], "sources": [], "tag_ids_include": [], "tag_ids_exclude": [], "first_visit_only": false },
  "action": "send_message", "template_id": "…", "task_template": null,
  "send_window": { "from": "09:00", "to": "21:00", "weekdays": [1, 2, 3, 4, 5, 6, 7] },
  "allow_fallback": true, "channels": null, "enabled": true, "archived_at": null,
  "stats_30d": { "messages": 1650, "delivered": 1601, "confirmed": 1012 }, "last_run_at": "2026-12-07T09:59:00Z" }
```

- `GET /automation-rules` — фильтры `is_system`, `trigger`, `enabled`, `archived`.
- `POST` (feature `automations`):

```json
{ "name": "Неявка — перезвонить", "trigger": "appointment.no_show", "offset_minutes": 60, "conditions": { "branch_ids": ["…"] },
  "action": "create_task", "template_id": null,
  "task_template": { "title": "Перезвонить: неявка {patient_name}", "type": "call", "assignee_mode": "branch_admin", "assignee_membership_id": null, "due_offset_minutes": 60, "priority": "normal" },
  "send_window": null, "allow_fallback": false, "enabled": true }
```

`201` `AutomationRule`. Ошибки: `403 FEATURE_NOT_IN_PLAN` (`details.feature='automations'`), `TEMPLATE_VARIABLE_UNKNOWN` (шаблон несовместим с контекстом триггера), `MARKETING_DISABLED`, `422 VALIDATION_ERROR` (`offset_out_of_range`, `send_window` — `window_too_short`/`invalid_format`, `template_id` — `required`, `too_many_rules`, `conditions.<path>`).
- `PATCH` (`If-Match`) — для системных правил допустимы `offset_minutes`, `send_window`, `conditions.branch_ids`, `conditions.doctor_ids`, `allow_fallback`, `template_id` (совместимый); `trigger`, `action`, `code` → `422 VALIDATION_ERROR` (`immutable_field`). Ответ содержит `replan: { "job_id": "…", "affected_estimate": 214 }`.
- `POST …/enable` / `…/disable` / `…/archive` (`SYSTEM_OBJECT` для системных) / `…/restore` → `200` `AutomationRule`.
- `POST /automation-rules/{id}/dry-run` — `{ "lookback_days": 30, "lookahead_days": 7 }` →

```json
{ "past": { "events": 182, "would_send": 160, "would_skip": { "no_consent": 15, "quiet_hours": 2, "frequency_cap": 5 } },
  "upcoming": { "events": 41, "first_at": "2026-12-08T03:00:00Z" },
  "samples": [ { "patient": { "id": "…", "display_name": "Сапарова Г. Т." }, "related": { "type": "appointment", "id": "…" }, "scheduled_at": "…", "channel": "whatsapp", "text": "…" } ] }
```

## 7. Внутренние уведомления

- `GET /notifications?unread=true&type=appointment.created_online&cursor=…&limit=50` →

```json
{ "data": [ { "id": "0193fa00-…", "type": "appointment.created_online", "title": "Новая онлайн-заявка", "body": "8 декабря 17:00, Иванов А. П., филиал «Абая»",
              "link": "/calendar?branch=…&date=2026-12-08&request=0193f200-…", "payload": { "booking_request_id": "0193f200-…" },
              "group_key": "appointment.created_online:0193e000-…", "group_count": 3, "read_at": null, "created_at": "2026-12-07T08:01:16Z" } ],
  "page": { "next_cursor": null, "has_more": false, "limit": 50 } }
```

- `GET /notifications/unread-count` → `{ "unread": 7 }`.
- `POST /notifications/{id}/read` → `204` (чужое — `404`); `POST /notifications/read-all` — `{ "type": null, "before": "2026-12-07T09:00:00Z" }` → `200` `{ "updated": 7 }`.
- `GET /notification-preferences` →

```json
{ "items": [ { "type": "appointment.created_online", "in_app": true, "push": true, "email": false, "mandatory": false, "defaults": { "in_app": true, "push": true, "email": false } },
             { "type": "integration.error", "in_app": true, "push": true, "email": true, "mandatory": true } ],
  "push_available": true }
```

- `PUT /notification-preferences` — `{ "items": [ { "type": "appointment.cancelled", "in_app": false, "push": false, "email": false } ] }` (частичный набор, остальные не меняются) → `200` (полная матрица). Ошибки: `422 VALIDATION_ERROR` (`unknown_type`, `mandatory_notification`, `type_not_available_for_role`).
- `POST /push-subscriptions` — `{ "endpoint": "https://fcm.googleapis.com/…", "keys": { "p256dh": "…", "auth": "…" }, "user_agent": "Chrome 131 / Windows" }` → `201` `{ "id": "…" }` (повтор того же `endpoint` → `200` с существующим id); `DELETE /push-subscriptions/{id}` → `204`.

## 8. Входящие вебхуки провайдеров (`/hooks/...`)

Общая схема — [integrations.md](../integrations.md) §5: проверка подлинности **до** установки контекста арендатора; сохранение сырого события в `inbound_webhook_events` (DMP-05, `ON CONFLICT DO NOTHING` по ID события провайдера); ответ `200` за < 300 мс; обработка — воркером `InboundWebhookProcessor` с `processed_events` (DMP-01). Ответы вебхуков — без тела; Problem Details не используется. Неверная подпись → `401` (без тела) + метрика `webhook_signature_invalid_total`; неизвестный `connection_id` → `404`; payload > 1 МБ → `413`. Rate limit — 300 запросов/с на подключение.

### 8.1. `GET /hooks/whatsapp_cloud/app`

Query `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge` → `200 text/plain` со значением `hub.challenge` при совпадении токена приложения, иначе `403`.

### 8.2. `POST /hooks/whatsapp_cloud/app`

Заголовок `X-Hub-Signature-256: sha256=<HMAC(app_secret, rawBody)>`. Маршрутизация по `entry[].changes[].value.metadata.phone_number_id` → `message_channels.external_account_id` (DMP-22). Пример (статус и ответ кнопкой):

```json
{ "object": "whatsapp_business_account",
  "entry": [ { "id": "WABA_ID", "changes": [ { "field": "messages", "value": {
    "messaging_product": "whatsapp", "metadata": { "display_phone_number": "77272223344", "phone_number_id": "1098…" },
    "statuses": [ { "id": "wamid.HBgM…", "status": "delivered", "timestamp": "1765083605", "recipient_id": "77011234567", "biz_opaque_callback_data": "0193f800-…" } ],
    "messages": [ { "from": "77011234567", "id": "wamid.HBgN…", "timestamp": "1765090000", "type": "button", "button": { "payload": "confirm:0193f0c2-…:9f3a1c2b", "text": "Подтверждаю" }, "context": { "id": "wamid.HBgM…" } } ] } } ] } ] }
```

Обработка: `statuses[]` → `message_delivery_events` + `outbound_messages.status` (сопоставление по `biz_opaque_callback_data`, иначе по `provider_message_id`); `messages[]` → `inbound_messages` + `InboundInterpreter` (NOTIF-012), обновление `messenger_bindings.last_inbound_at`; `field=message_template_status_update` → статус шаблона (NOTIF-004). Ответ `200`.

### 8.3. `POST /hooks/telegram_bot/{channel_id}`

Заголовок `X-Telegram-Bot-Api-Secret-Token` = секрет канала. Тело — Telegram `Update` (`message` с `/start <token>`, `contact`, текст «1/2/STOP»; `callback_query` с `data = "c:<short_id>:<hmac8>"` / `"x:<short_id>:<hmac8>"`). Дедупликация по `update_id`. Ответ `200`; ответы пользователю (`answerCallbackQuery`, `sendMessage`) — асинхронно из воркера.

### 8.4. `POST /hooks/{mobizon|smsc|kazinfoteh}/{channel_id}?secret=<random 32>`

DLR (`messageId`, `status`, `errorCode`, `cost`) и, при наличии обратного канала у шлюза, входящие SMS (`from`, `text`, `receivedAt`). Формат тела — у каждого провайдера свой (адаптер `parseWebhook`); дедупликация по `messageId + status`. Провайдеры без DLR-вебхука опрашиваются (`integrations-sync` раз в 5 мин). [гипотеза: механизм подписи и форматы уточнить у каждого провайдера — integrations §5.]

### 8.5. `POST /hooks/smtp/{channel_id}?secret=…`

Bounce/complaint от ESP или релея (DSN/ARF в JSON адаптера) → `outbound_messages.status='failed'`; hard bounce → `patient_contacts.verified_at = NULL` (integrations §6.6).

## 9. WebSocket-события (Socket.IO `/app`)

Подключение, аутентификация и правило «WS — только уведомление, истина — REST» — часть 1, §1.14. Маппинг outbox → WS — backend-architecture §10.4.

### 9.1. Подписки (клиент → сервер)

| emit | Payload | Проверка | Комнаты |
|---|---|---|---|
| `subscribe` | `{ "room": "calendar", "branch_id": "…", "date_from": "2026-12-07", "date_to": "2026-12-13" }` | `appointments.appointment.read` + доступ к филиалу; диапазон ≤ 42 дня | `org:{org}:branch:{branch}:calendar:{date}` для каждого дня, либо `…:calendar:{date}:full` при праве видеть ФИО чужих пациентов (CAL-026) |
| `subscribe` | `{ "room": "ops", "branch_id": "…" }` | `booking.request.manage` или `appointments.waitlist.manage` | `org:{org}:branch:{branch}:ops` |
| `subscribe` | `{ "room": "patient", "patient_id": "…" }` | `patients.patient.read` (scope) | `org:{org}:patient:{patient}` |
| `unsubscribe` | `{ "room": "calendar", "branch_id": "…", "date_from": "…", "date_to": "…" }` | — | выход из комнат |
| `patient.lock` / `patient.unlock` | `{ "patient_id": "…" }` | `patients.patient.update` | рассылка `patient.locked_by` (PAT-020) |

Комната `org:{org}:user:{membership}` подключается автоматически. Ответ на `subscribe` — ack `{ "ok": true, "rooms": 7 }` или `{ "ok": false, "code": "FORBIDDEN" }`.

### 9.2. События (сервер → клиент)

| Событие | Комната | Payload | Источник |
|---|---|---|---|
| `appointment.created` | calendar (дата начала) | `{ "event_id": "…", "occurred_at": "…", "appointment": <формат §2.1, элемент appointments[]>, "version": 1, "actor": { "membership_id": "…", "display_name": "Жанар К." } }` | CAL-007, BOOK-009, WL-004 |
| `appointment.updated` | calendar (старая и новая дата при переносе) | то же + `"changed": ["start", "end", "chair_id"]`, `"previous": { "start", "end", "doctor_id", "chair_id" }` | CAL-012, CAL-014 |
| `appointment.status_changed` | calendar | то же + `"from_status"`, `"to_status"` | CAL-015…018, NOTIF-012 |
| `appointment.deleted` | calendar | `{ "event_id", "appointment_id", "branch_id", "start", "end", "version" }` | CAL-022, удаление удержаний BOOK-006 |
| `booking_request.created` | ops | `{ "booking_request_id", "branch_id", "start", "doctor_id", "status", "pending_count": 3 }` | BOOK-013 |
| `waitlist.match_found` | ops | `{ "window": { "start", "end", "doctor_id", "chair_id" }, "candidates_count": 2 }` | WL-003 |
| `outbound_message.status_changed` | patient | `{ "message_id", "related_type", "related_id", "status", "channel", "occurred_at", "version" }` | NOTIF-015 |
| `patient.locked_by` / `patient.unlocked` | patient | `{ "patient_id", "membership_id", "display_name", "since" }` | PAT-020 |
| `patient.merged` | patient (поглощённой) | `{ "merged_patient_id", "survivor_patient_id" }` | PAT-016 |
| `notification.created` | user | `{ "id", "type", "title", "body", "link", "group_key", "created_at" }` | NOTIF-016 |

Для календарной комнаты без `:full` при `hide_other_doctors_patients=true` чужие записи приходят с `"masked": true` и `"patient": null`. Клиент применяет событие, только если `version` больше имеющейся; после переподключения — `GET /appointments/calendar` за видимый диапазон.

## 10. Открытые вопросы API

| № | Вопрос |
|---|---|
| OQ-API-SP-01 | Формат `requested_period`/`preferred_dates` в JSON: строка диапазона PostgreSQL (`"[2026-12-08,2026-12-22)"`) против пары полей `_from`/`_to`. Сейчас в API листа ожидания — строка (как в БД); для единообразия с `start`/`end` предлагается перейти на пару полей до фиксации контракта v1. |
| OQ-API-SP-02 | Входящие SMS-ответы — зависят от наличия обратного канала у шлюза (PRD OQ-SP-10); до решения `POST /hooks/{sms}/…` обрабатывает только DLR. |
| OQ-API-SP-03 | Нужен ли отдельный endpoint статуса фонового объединения пациентов (сейчас — только WS и `merge_in_progress`). |

Изменения модели данных, на которые опирается этот API, — PRD [§7 «Предложения к модели данных»](../../03-product/prd/02-scheduling-patients.md#7-предложения-к-модели-данных) (DMP-SP-01…DMP-SP-22) и backend-architecture §20 (DMP-01, 05, 11, 13, 16, 22, 28, 36, 37, 41).
