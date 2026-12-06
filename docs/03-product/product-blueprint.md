# Product Blueprint — единая операционная система клиники

> Версия 1.1 · 2026-12-07 · Детализация модулей — [product-modules.md](product-modules.md), требования — [prd.md](prd.md), данные — [../05-architecture/database-design.md](../05-architecture/database-design.md)
>
> v1.1: добавлены §7 «Бизнес-объекты и жизненные циклы» (статусы точно по database-design.md), §8 «Сквозные потоки», §9 «Правила между модулями», §10 «Инварианты продукта», §11 «Сигналы — полный каталог», §12 «Открытые вопросы», §13 «Предложения к модели данных». Таблица §4 и список §6 сохранены как краткие сводки; при расхождении верны §7 и §11.

## 1. Карта продукта

```mermaid
flowchart LR
  subgraph Acquire[Привлечение]
    BOOK[Онлайн-запись]
    CRM[CRM: лиды и воронки]
    MKT[Источники и реферальная программа]
  end
  subgraph Operate[Ежедневная работа]
    CAL[Календарь и запись]
    PAT[Пациенты]
    NOTIF[Напоминания и сообщения]
    TASK[Задачи и recall]
  end
  subgraph Treat[Лечение]
    DENT[Зубная формула]
    MED[Медкарта]
    TP[Планы лечения]
    DOC[Документы и согласия]
    FILE[Снимки и фото]
    LAB[Лаборатории]
  end
  subgraph Money[Деньги]
    FIN[Счета, оплаты, касса, долги]
    INV[Склад и закупки]
    PAY[Зарплата]
  end
  subgraph Manage[Управление]
    DASH[Дашборды]
    REP[Отчёты]
    EMP[Сотрудники и графики]
    BR[Филиалы]
    SET[Настройки, роли, подписка]
    AUD[Аудит]
  end
  BOOK --> CAL
  CRM --> CAL
  CAL --> PAT
  CAL --> NOTIF
  PAT --> DENT --> TP --> CAL
  CAL --> MED --> DENT
  MED --> FIN
  TP --> FIN
  MED --> INV
  FIN --> PAY
  FIN --> REP
  CAL --> REP
  REP --> DASH
  TP --> CRM
  MED --> TASK
```

## 2. Сквозной цикл пациента (главный поток ценности)

```mermaid
sequenceDiagram
  autonumber
  actor P as Пациент
  participant A as Администратор
  participant S as Tisi
  actor D as Врач
  P->>S: Онлайн-запись / звонок / WhatsApp
  A->>S: Поиск пациента, проверка дублей, запись (врач, кресло, услуги)
  S-->>P: Подтверждение записи (WhatsApp/SMS)
  S-->>P: Напоминание за 24 ч «1 — подтверждаю, 2 — отмена»
  P->>S: «1» → статус confirmed
  A->>S: Пациент пришёл → arrived (видит медпредупреждения)
  D->>S: Начать приём → in_progress, открыта медзапись по шаблону
  D->>S: Осмотр: отметки на формуле (кариес 36 O, D)
  D->>S: План лечения: 2 варианта, печать/отправка
  P->>A: Выбирает вариант B, подписывает на планшете
  D->>S: Выполнено: пломба 36 OD → формула (completed), процедура
  D->>S: Подписывает медзапись (PIN)
  S->>S: Черновик счёта из выполненных процедур
  A->>S: Проведение счёта, оплата Kaspi QR + наличные, фискальный чек
  S-->>P: Чек и рекомендации, следующая запись по плану
  S->>S: Recall «гигиена через 6 месяцев»
```

## 3. Модель данных на уровне продукта

| Сущность | Владеет | Общая для сети? | Комментарий |
|---|---|---|---|
| Организация | Платформа | — | Арендатор, подписка |
| Филиал | Организация | — | Часовой пояс, часы, кресла, кассы, склады |
| Пациент | Организация | **Да** | Пациент сети один: карта, формула, медистория, баланс видны в любом филиале (по правам) |
| Сотрудник | Организация | Привязка к филиалам | Один сотрудник может работать в нескольких филиалах |
| Запись | Филиал | Нет | Время в часовом поясе филиала |
| Медзапись | Организация (филиал — атрибут) | Да | Видна в любом филиале — непрерывность лечения |
| Зубная формула | Пациент | Да | Единая |
| План лечения | Пациент (филиал-автор) | Да | Можно выполнять в другом филиале |
| Прайс-лист | Организация, опц. филиал | Да + переопределения | Разные цены в филиалах — отдельный прайс филиала |
| Счёт/оплата/касса | Филиал | Нет (сводно — в отчётах сети) | Деньги считаются по кассе филиала |
| Баланс пациента | Организация | Да | Депозит, внесённый в филиале A, можно использовать в B (настройка `deposits_cross_branch`, по умолчанию включена) |
| Склад | Филиал (склады филиала и кабинетов) | Нет | Перемещения между филиалами — документом |
| Шаблоны (медзаписи, сообщения, документы) | Организация | Да | |
| Роли | Организация | Да | Scope филиала задаётся членством |
| Отчёты | — | Сводные + по филиалу | |

## 4. Ключевые бизнес-объекты и их жизненные циклы

| Объект | Статусы | Неизменяемость |
|---|---|---|
| Запись (`appointments`) | scheduled → confirmed → arrived → in_progress → completed; ветки cancelled, no_show, rescheduled | Журнал `appointment_status_history` |
| Медзапись (`medical_records`) | draft → signed → amended; entered_in_error | Версии append-only, хэш-цепочка |
| Событие формулы | existing / planned / completed / resolved; аннулирование событием correction | Журнал append-only |
| План лечения | draft → presented → accepted → in_progress → completed; rejected, cancelled, superseded | Ревизии со снимками |
| Счёт | draft → issued → partially_paid → paid; cancelled (только без оплат) | После issued строки неизменяемы |
| Оплата | pending → completed / failed / cancelled | Проведённая неизменяема, возврат — отдельным документом |
| Возврат | pending_approval → approved → completed; rejected | |
| Лид | open → won / lost | История этапов |
| Подписка | trialing → active → past_due → cancelled/expired | |

Диаграммы состояний всех объектов, включая те, которых нет в этой таблице (позиции плана, смены кассы, чеки, сообщения, recall, заявки онлайн-записи, документы, наряды), — §7.

## 5. Что делает продукт «операционной системой», а не CRM

1. **Единая лента пациента** — все события всех модулей в одной хронологии с фильтрами (медицина / деньги / коммуникации).
2. **Событийная связность** — модули общаются доменными событиями (`appointment.completed`, `procedure.performed`, `invoice.issued`, `treatment_plan.accepted`), на которые подписаны автоматизации, склад, CRM, отчёты.
3. **Ролевые рабочие места** — администратор, врач и владелец открывают разные стартовые экраны с разными метриками и действиями.
4. **Контроль процессов** — система сама находит провалы: неподтверждённые записи на завтра, услуги без счёта, неподписанные медзаписи старше 24 ч, лиды без ответа дольше SLA, планы, представленные и забытые, кассы с расхождением.

## 6. Контроль процессов: «Сигналы» (виджет на дашбордах)

Краткий список v1.0. Полный каталог с кодами, точными условиями срабатывания, этапами и правами — §11. Условие «Неподписанные медзаписи» уточнено там по PRD (MED-013): черновик старше 24 ч, а не «дата визита раньше сегодня».

| Сигнал | Условие | Кому | Действие из сигнала |
|---|---|---|---|
| Неподтверждённые на завтра | `status='scheduled'` и начало через < 24 ч | Администратор | Позвонить / отправить повторно |
| Услуги без счёта | `performed_procedures.invoice_item_id IS NULL` и > 24 ч | Администратор, владелец | Создать счёт |
| Неподписанные медзаписи | `status='draft'` и `visit_date` < сегодня | Врач, управляющий | Открыть и подписать |
| Долги > 30 дней | aging bucket ≥ 31 | Администратор, бухгалтер | Напоминание, задача |
| Забытые планы | `status='presented'` > 14 дней без записи | Администратор (CRM) | Позвонить, назначить визит |
| Лиды вне SLA | нет `first_response_at` дольше `sla_minutes` | Администратор, управляющий | Взять в работу |
| Расхождение в кассе | `cash_shifts.discrepancy <> 0` | Владелец, бухгалтер | Разбор |
| Окна в расписании завтра | свободные слоты ≥ 60 мин | Администратор | Предложить листу ожидания |
| Низкий остаток | остаток < `min_qty` | Кладовщик | Заказ поставщику |
| Ошибки интеграций | канал сообщений/ОФД в `error` | Владелец | Открыть настройки |

## 7. Бизнес-объекты и жизненные циклы

Статусы — строго значения `CHECK` из [../05-architecture/database-design.md](../05-architecture/database-design.md). Переходы — по машинам состояний PRD, если в PRD есть диаграмма (ссылка у каждого объекта). Если в PRD диаграммы нет, переходы выведены из описания полей и помечены «[вывод]»; их нужно подтвердить при детализации PRD.

### 7.1. Каталог объектов

| Объект (таблица) | Модуль | Статусы (database-design) | Журнал / неизменяемость | Диаграмма |
|---|---|---|---|---|
| Организация (`organizations`) | TEN | `trial`, `active`, `past_due`, `suspended`, `cancelled`, `deleted` | аудит | §7.2 |
| Подписка (`subscriptions`) | SUB | `trialing`, `active`, `past_due`, `cancelled`, `expired` | одна живая подписка (частичный UNIQUE) | §7.2 |
| Счёт платформы (`subscription_invoices`) | SUB | `open`, `paid`, `void`, `uncollectible` | `lines jsonb` — снимок расчёта | таблица §7.15 |
| Пользователь (`users`) | AUTH | `active`, `locked`, `disabled` | аудит | таблица §7.15 |
| Членство (`memberships`) | RBAC | `invited`, `active`, `suspended`, `left` | аудит | таблица §7.15 |
| Приглашение (`invitations`) | RBAC | `pending`, `accepted`, `revoked`, `expired` | — | таблица §7.15 |
| Отсутствие сотрудника (`employee_absences`) | EMP | `planned`, `approved`, `cancelled` | аудит | таблица §7.15 |
| Запись на приём (`appointments`) | CAL | `scheduled`, `confirmed`, `arrived`, `in_progress`, `completed`, `no_show`, `cancelled`, `rescheduled` | `appointment_status_history` | §7.3 |
| Лист ожидания (`waitlist_entries`) | WL | `waiting`, `offered`, `booked`, `cancelled`, `expired` | — | §7.4 |
| Заявка онлайн-записи (`booking_requests`) | BOOK | `pending`, `confirmed`, `rejected`, `expired`, `cancelled_by_patient` | аудит `actor_type='patient'` | §7.4 |
| Событие формулы (`dental_chart_events`) | DENT | `state`: `existing`, `planned`, `completed`, `resolved`; `event_type`: `observation`, `diagnosis`, `procedure`, `plan`, `correction`, `import` | append-only, проекция `tooth_states` | §7.5 |
| Медзапись (`medical_records`) | MED | `draft`, `signed`, `amended`, `entered_in_error` | `medical_record_versions` (append-only, хэш-цепочка) | §7.6 |
| Пародонтограмма (`periodontal_charts`, B) | DENT | `draft`, `signed` | версии как у медзаписи | — |
| Выполненная процедура (`performed_procedures`) | MED | `performed`, `voided` | `voided` только с причиной и до проведённого счёта | §7.6 |
| План лечения (`treatment_plans`) | TP | `draft`, `presented`, `accepted`, `in_progress`, `completed`, `rejected`, `cancelled`, `superseded` | `treatment_plan_revisions` | §7.7 |
| Этап плана (`treatment_plan_stages`) | TP | `pending`, `in_progress`, `completed`, `skipped` | ревизии плана | таблица §7.15 |
| Позиция плана (`treatment_plan_items`) | TP | `planned`, `scheduled`, `in_progress`, `completed`, `cancelled`, `postponed` | ревизии плана | §7.7 |
| Счёт пациенту (`invoices`) | FIN | `draft`, `issued`, `partially_paid`, `paid`, `cancelled` | строки неизменяемы после `issued_at`; `patient_ledger_entries` | §7.8 |
| Оплата (`payments`) | FIN | `pending`, `completed`, `failed`, `cancelled` | `completed` неизменяема (кроме `fiscal_receipt_id`) | §7.8 |
| Распределение оплаты (`payment_allocations`) | FIN | без статуса; сторно — строкой с `reverses_allocation_id` | std-log | — |
| Возврат (`refunds`) | FIN | `pending_approval`, `approved`, `completed`, `rejected` | аудит | §7.8 |
| Запись лицевого счёта (`patient_ledger_entries`) | FIN | без статуса; `entry_type`: `invoice_issued`, `invoice_cancelled`, `payment_received`, `refund_paid`, `deposit_applied`, `write_off`, `correction` | append-only, сторно — `reverses_entry_id` | — |
| Кассовая смена (`cash_shifts`) | FIN | `open`, `closed` | одна открытая смена на кассу | §7.9 |
| Кассовая операция (`cash_transactions`) | FIN | без статуса; сторно — `reverses_transaction_id` | std-log | — |
| Расход (`expenses`) | FIN | `recorded`, `cancelled` | `cancel_reason` | таблица §7.15 |
| Фискальный чек (`fiscal_receipts`) | FIN/INT | `pending`, `sent`, `failed` | `request`/`response`, `attempts` | §7.9 |
| Лид (`leads`, B) | CRM | `open`, `won`, `lost` | `lead_stage_history` | §7.12 |
| Задача (`tasks`) | CRM | `open`, `done`, `cancelled` | аудит | §7.12 |
| Recall (`recalls`) | CRM | `pending`, `contacted`, `booked`, `declined`, `cancelled` | — | §7.11 |
| Канал сообщений (`message_channels`) | NOTIF | `active`, `error`, `disabled` | `last_error` | таблица §7.15 |
| Исходящее сообщение (`outbound_messages`) | NOTIF | `scheduled`, `queued`, `sent`, `delivered`, `read`, `failed`, `cancelled`, `skipped_no_consent`, `skipped_quiet_hours` | `message_delivery_events` | §7.10 |
| Файл (`files`) | FILE | `uploading`, `ready`, `infected`, `deleted` | аудит скачиваний | таблица §7.15 |
| Документ (`documents`) | DOC | `generated`, `sent_for_signature`, `signed`, `voided` | `data_snapshot`, `html_hash` | §7.13 |
| Наряд лаборатории (`lab_orders`, B) | LAB | `draft`, `sent`, `in_work`, `ready`, `received`, `fitted`, `remake`, `cancelled` | `lab_order_events` | §7.14 |
| Заказ поставщику (`purchase_orders`, B) | INV | `draft`, `sent`, `partially_received`, `received`, `cancelled` | — | таблица §7.15 |
| Перемещение (`stock_transfers`, B) | INV | `draft`, `in_transit`, `received`, `cancelled` | — | таблица §7.15 |
| Инвентаризация (`inventory_counts`, B) | INV | `in_progress`, `completed`, `cancelled` | движения `inventory_adjustment` | таблица §7.15 |
| Период зарплаты (`payroll_periods`, B) | EMP | `open`, `calculated`, `approved`, `paid` | — | prd/04 §8.3 |
| Импорт (`data_imports`) | SET | `uploaded`, `validated`, `importing`, `completed`, `failed`, `rolled_back` | строки помечены источником импорта | таблица §7.15 |
| Пациент (`patients`) | PAT | статуса нет: `archived_at`, `merged_into_patient_id`, анонимизация | аудит, история карточки (PAT-019) | — |

### 7.2. Организация и подписка

По TEN-008 и SUB-007 (prd/01).

```mermaid
stateDiagram-v2
  direction LR
  state "organizations.status" as ORG {
    [*] --> trial: регистрация (TEN-001)
    trial --> active: оплата подписки (SUB-005)
    trial --> suspended: триал истёк без оплаты (SUB-002)
    active --> cancelled: конец периода после отмены (SUB-013)
    active --> past_due: период закончился, счёт не оплачен
    past_due --> active: оплата
    past_due --> suspended: +7 дней (подписка expired)
    suspended --> active: оплата
    suspended --> cancelled: +60 дней в suspended
    cancelled --> active: оформление подписки
    cancelled --> deleted: «Удалить аккаунт» (TEN-012)
    active --> deleted: «Удалить аккаунт»
    deleted --> [*]: физическое удаление через 30 дней
  }
```

```mermaid
stateDiagram-v2
  direction LR
  [*] --> trialing: регистрация (SUB-002, 14 дней)
  trialing --> active: оплата первого счёта
  trialing --> expired: триал закончился без оплаты (SUB-002)
  active --> past_due: current_period_end прошёл, счёт не оплачен
  past_due --> active: оплата
  past_due --> expired: +7 дней
  active --> cancelled: конец периода после отмены владельцем (SUB-013)
  cancelled --> [*]
  expired --> [*]
```

Режим доступа по статусу организации (что можно делать в `suspended`, `cancelled`) — таблица TEN-008.

### 7.3. Запись на приём

Каноническая машина — prd/02 §1.3 (CAL-BR-05). Здесь она повторена с продуктовыми последствиями переходов.

```mermaid
stateDiagram-v2
  [*] --> scheduled: создание (admin, doctor, online_booking, recall, import)
  [*] --> confirmed: онлайн-запись с auto_confirm (BOOK-009)
  scheduled --> confirmed: звонок, ответ «1», ссылка, Telegram
  confirmed --> scheduled: перенос при reset_confirmation_on_move
  scheduled --> arrived: «Пришёл»
  confirmed --> arrived: «Пришёл»
  arrived --> in_progress: «Начать приём» → черновик медзаписи
  in_progress --> completed: «Завершить приём» → appointment.completed
  scheduled --> cancelled
  confirmed --> cancelled
  arrived --> cancelled: ушёл, не дождавшись
  scheduled --> no_show
  confirmed --> no_show
  arrived --> no_show: ошибочно отмечен «Пришёл»
  no_show --> scheduled: «Всё-таки пришёл» (тот же день филиала)
  scheduled --> rescheduled: перенос по просьбе пациента → новая запись
  confirmed --> rescheduled
  completed --> [*]
  cancelled --> [*]
  rescheduled --> [*]
```

Продуктовые правила:
- `is_active = false` у `cancelled`, `rescheduled`, `no_show`. Такие записи освобождают слот: событие `appointment.slot_freed` → подбор из листа ожидания (§9).
- Время и врача нельзя менять в `in_progress` и в конечных статусах (CAL-BR-08). Пациента нельзя сменить начиная с `arrived`.
- `rescheduled` — не правка, а новая запись с `rescheduled_from_id`. Отчёт переносов (M25) видит каждый перенос.

### 7.4. Лист ожидания и заявка онлайн-записи

Лист ожидания — по prd/02 WL-BR (диаграмма там же).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> waiting: добавлен (WL-001)
  waiting --> offered: отправлено предложение окна (WL-004)
  offered --> booked: пациент принял / админ записал
  offered --> waiting: предложение истекло, отклонено, окно занято
  waiting --> booked: запись вручную (WL-005)
  waiting --> cancelled
  offered --> cancelled
  waiting --> expired: истёк expires_at (cron waitlist.expire)
  offered --> expired
  booked --> [*]
  cancelled --> [*]
  expired --> [*]
```

Заявка онлайн-записи (BOOK-009, BOOK-010, BOOK-011, BOOK-013).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> confirmed: auto_confirm=true → запись confirmed, confirmed_via='online'
  [*] --> pending: auto_confirm=false → удержание слота без срока
  pending --> confirmed: администратор подтвердил (BOOK-010)
  pending --> rejected: отклонено с причиной (no_slot, spam, duplicate, patient_unreachable, other)
  pending --> expired: не обработана в срок (BOOK-013)
  pending --> cancelled_by_patient: отмена по ссылке
  confirmed --> cancelled_by_patient: отмена по ссылке (BOOK-011) → запись cancelled
  confirmed --> [*]
  rejected --> [*]
  expired --> [*]
  cancelled_by_patient --> [*]
```

### 7.5. Событие зубной формулы

У события нет статуса: журнал `dental_chart_events` только дополняется. Меняется **состояние зуба** в проекции `tooth_states`. Переход — новое событие со ссылкой `supersedes_event_id` на предыдущее, ошибка — событие `correction` с `voids_event_id` (DENT-011).

```mermaid
stateDiagram-v2
  [*] --> existing: осмотр / диагноз / импорт (observation, diagnosis, import)
  [*] --> planned: позиция плана (event_type=plan)
  existing --> planned: запланировано лечение выявленного состояния
  planned --> completed: процедура выполнена (event_type=procedure, MED-023)
  existing --> resolved: состояние устранено (кариес вылечен)
  completed --> existing: при следующем осмотре реставрация фиксируется как существующая [вывод]
  planned --> [*]: позиция плана отменена → planned-событие аннулировано (TP-013)
  note right of planned
    Любое событие можно аннулировать событием correction
    с причиной; исходное остаётся в журнале,
    в проекции помечается аннулированным.
  end note
```

Переход `completed → existing` помечен [вывод]: в PRD не описано, как реставрация, сделанная в клинике, отображается при следующем осмотре. Это открытый вопрос §12.

### 7.6. Медзапись и выполненная процедура

Медзапись — по prd/03 §2.3. `draft_locked` — не отдельный статус, а `status='draft'` и `locked=true`.

```mermaid
stateDiagram-v2
  [*] --> draft: «Начать приём» или вручную
  draft --> draft: автосохранение
  draft --> signed: подпись PIN (MED-011) / ЭЦП (MED-012, B)
  signed --> amended: исправление с причиной и подписью (MED-014)
  amended --> amended: повторное исправление
  draft --> entered_in_error: «Внесено ошибочно» (есть связи)
  signed --> entered_in_error: с причиной (MED-015)
  amended --> entered_in_error: с причиной
  draft --> [*]: удаление черновика без связей
  entered_in_error --> [*]
```

Выполненная процедура (`performed_procedures`, MED-023, MED-024).

```mermaid
stateDiagram-v2
  direction LR
  [*] --> performed: отметка на приёме (врач; ассистент — с подтверждением врачом)
  performed --> voided: аннулирование с причиной, только если invoice_item_id IS NULL или счёт в draft
  performed --> [*]: включена в проведённый счёт — исправление только через возврат/корректировку
  voided --> [*]
```

### 7.7. План лечения и его позиция

План — prd/03 §3.3, позиция — prd/03 §3.4. В группе вариантов (`variant_group_id`) не больше одного плана в `accepted`/`in_progress`/`completed` (частичный UNIQUE).

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> presented: показ пациенту (ревизия, valid_until, PDF)
  presented --> draft: «Вернуть в черновик» до принятия
  presented --> accepted: принятие (подпись пациента, A2)
  draft --> accepted: «принять сразу»
  presented --> rejected: отказ с причиной
  draft --> superseded: принят другой вариант группы
  presented --> superseded: принят другой вариант группы
  draft --> cancelled
  presented --> cancelled
  accepted --> in_progress: первая выполненная процедура по плану
  accepted --> cancelled: с причиной
  in_progress --> cancelled: невыполненные позиции → cancelled
  in_progress --> completed: все позиции completed/cancelled
  rejected --> [*]
  superseded --> [*]
  cancelled --> [*]
  completed --> [*]
```

```mermaid
stateDiagram-v2
  [*] --> planned: добавлена, цена зафиксирована, событие формулы planned
  planned --> scheduled: привязана к записи (TP-011)
  scheduled --> planned: запись cancelled / no_show / не выполнена
  planned --> in_progress: выполнена часть количества
  scheduled --> in_progress
  planned --> completed: выполнено всё количество
  scheduled --> completed
  in_progress --> completed
  in_progress --> scheduled: остаток привязан к новой записи
  planned --> postponed: отложить с причиной
  scheduled --> postponed
  postponed --> planned: возобновить
  planned --> cancelled
  scheduled --> cancelled
  postponed --> cancelled
  in_progress --> cancelled: отменён остаток
  completed --> scheduled: процедура аннулирована, запись есть
  completed --> planned: процедура аннулирована, записи нет
  cancelled --> [*]
  completed --> [*]
```

Этап плана (`treatment_plan_stages`: `pending`, `in_progress`, `completed`, `skipped`) отдельной машины в PRD не имеет. Его статус выводится из позиций: `in_progress` — есть позиция в работе, `completed` — все позиции `completed`/`cancelled`, `skipped` — все позиции `cancelled` [вывод].

### 7.8. Счёт, оплата, возврат

Счёт — prd/04 §2.3. Статус счёта зависит от `net_paid = paid_total − refunded_total` (FIN-BR-06).

```mermaid
stateDiagram-v2
  [*] --> draft: из процедур (FIN-001) / по плану (FIN-003) / вручную
  draft --> [*]: удаление черновика
  draft --> issued: проведение (FIN-006), ledger invoice_issued +total
  draft --> paid: проведение счёта на 0,00
  issued --> partially_paid: 0 < net_paid < total
  issued --> paid: net_paid = total
  partially_paid --> paid: доплата
  partially_paid --> issued: сторно распределения / возврат (net_paid = 0)
  paid --> partially_paid: сторно распределения / возврат
  paid --> issued: полное сторно / полный возврат
  issued --> cancelled: отмена только при net_paid = 0 (FIN-007), ledger invoice_cancelled −total
  cancelled --> [*]
  paid --> [*]
```

Оплата: наличные и карта проводятся сразу (`completed`); `pending` — только ожидание подтверждения Kaspi или эквайринга. Переходы из `pending` — [вывод] по описанию поля, отдельной диаграммы в PRD нет.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> completed: наличные, карта, Kaspi с ручным подтверждением (FIN-010, FIN-014)
  [*] --> pending: ожидание провайдера (Kaspi Pay API, B)
  pending --> completed: провайдер подтвердил [вывод]
  pending --> failed: провайдер отклонил [вывод]
  pending --> cancelled: отмена до подтверждения [вывод]
  completed --> [*]: неизменяема; отмена денег — только возврат (refund)
  failed --> [*]
  cancelled --> [*]
```

Возврат (FIN-016…018). Порог одобрения — настройка; ниже порога возврат одобряется при создании (FIN-016, FIN-BR-22). Одобряют роли с `finance.refund.approve`: owner, manager, accountant.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> pending_approval: сумма ≥ порога одобрения
  [*] --> approved: сумма < порога
  pending_approval --> approved: одобрено (FIN-017, step-up)
  pending_approval --> rejected: отклонено с причиной
  approved --> completed: выплачен из кассы (FIN-018), ledger refund_paid +amount, чек return
  completed --> [*]
  rejected --> [*]
```

### 7.9. Кассовая смена и фискальный чек

```mermaid
stateDiagram-v2
  direction LR
  [*] --> open: открытие (FIN-026), одна открытая смена на кассу
  open --> open: оплаты наличными, внесения, изъятия, инкассация (FIN-027)
  open --> closed: пересчёт, discrepancy = actual − expected (FIN-028)
  closed --> [*]
```

```mermaid
stateDiagram-v2
  direction LR
  [*] --> pending: создан в транзакции оплаты/возврата способом с is_fiscal=true
  pending --> sent: провайдер вернул fiscal_sign и ofd_url
  pending --> failed: исчерпаны повторы
  failed --> pending: ручной повтор (FIN-032)
  sent --> [*]
```

Сбой ККМ не блокирует приём оплаты (FIN-BR-11): оплата проводится, чек остаётся в очереди повторов.

### 7.10. Исходящее сообщение

По NOTIF-BR-03, NOTIF-BR-06 и NOTIF-010, NOTIF-013. Согласие проверяется дважды: при планировании и перед отправкой.

```mermaid
stateDiagram-v2
  [*] --> scheduled: правило или ручная отправка, время в окне отправки
  [*] --> skipped_no_consent: нет согласия на цель (service / marketing)
  [*] --> skipped_quiet_hours: время вне окна и сообщение потеряло смысл
  scheduled --> queued: наступило scheduled_at, повторная проверка согласия пройдена
  scheduled --> skipped_no_consent: согласие отозвано до отправки
  scheduled --> cancelled: запись отменена / подтверждена / организация suspended
  queued --> sent: провайдер принял
  queued --> failed: провайдер отклонил → следующий канал каскада (новое сообщение)
  sent --> delivered: статус доставки от провайдера
  sent --> failed: недоставлено
  delivered --> read: прочитано (WhatsApp, Telegram)
  read --> [*]
  delivered --> [*]
  failed --> [*]
  cancelled --> [*]
  skipped_no_consent --> [*]
  skipped_quiet_hours --> [*]
```

### 7.11. Recall

По CRM-013, CRM-014 (Should B; ручной recall — Could A) и NOTIF-007.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> pending: procedure.performed по услуге с recall_interval_months / вручную
  pending --> pending: повторная процедура того же типа переносит due_date (без дубля)
  pending --> contacted: отправлено recall_due или звонок
  pending --> booked: пациент записался до due_date
  contacted --> booked: создана будущая активная запись
  contacted --> declined: отказ с причиной
  pending --> cancelled: пациент архивирован / вручную [вывод]
  contacted --> cancelled
  booked --> [*]
  declined --> [*]
  cancelled --> [*]
```

Через `followup_days` (по умолчанию 7) после `contacted` без записи создаётся задача `tasks.type='recall'` (NOTIF-007).

### 7.12. Лид (этап B) и задача

Лид — prd/04 §5.3. Этап воронки (`stage_id`) меняется внутри статуса `open`; статус закрывается этапом с `kind='won'` или `'lost'`.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> open: создан из любого канала (CRM-006)
  open --> open: смена этапа (lead_stage_history), первая реакция → first_response_at
  open --> won: создана запись / визит состоялся (CRM-010)
  open --> lost: отказ, спам, дубль + lost_reason (CRM-011)
  lost --> open: переоткрыт при новом обращении
  won --> [*]
```

Задача (`tasks`): `open` → `done` (с результатом, `completed_at`, `completed_by`) или `cancelled`. Просрочка — не статус, а `due_at < now()` при `open` (CRM-002). Системные задачи закрываются автоматически, если исчезла причина (например, долг погашен) — правила §9.

### 7.13. Документ

По prd/03 §5.3.

```mermaid
stateDiagram-v2
  [*] --> generated: снимок data_snapshot, html_hash, номер, PDF
  generated --> sent_for_signature: подпись в киоске или по ссылке
  sent_for_signature --> sent_for_signature: подписала одна из сторон
  sent_for_signature --> signed: собраны все подписи
  generated --> signed: подпись сразу на планшете
  sent_for_signature --> generated: запрос отозван / токен истёк
  generated --> voided: с причиной
  sent_for_signature --> voided
  signed --> voided: только O/M или автор ≤ 24 ч; нельзя для acceptance_document плана в работе
  voided --> [*]
  signed --> [*]
```

### 7.14. Наряд лаборатории (этап B)

По prd/04 §7.3.

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> sent: due_at обязателен
  draft --> cancelled
  sent --> in_work
  sent --> ready
  in_work --> ready
  sent --> cancelled: без платы
  in_work --> cancelled: cancellation_fee ≥ 0
  ready --> received: обязательство перед лабораторией = cost
  received --> fitted: фиксация у пациента
  received --> remake: брак
  fitted --> remake: проблема ≤ 30 дней
  remake --> in_work
  fitted --> [*]
  cancelled --> [*]
```

### 7.15. Остальные объекты (переходы таблицей)

| Объект | Переходы | Основание |
|---|---|---|
| `users.status` | `active` ⇄ `locked` (перебор паролей, AUTH-004; разблокировка по времени или поддержкой); `active` → `disabled` (платформой) | AUTH-004 |
| `memberships.status` | `invited` → `active` (принятие приглашения); `active` ⇄ `suspended`; `active`/`suspended` → `left` (исключение или выход) | RBAC-008 |
| `invitations.status` | `pending` → `accepted` / `revoked` / `expired` (7 дней) | RBAC-005 |
| `employee_absences.status` | `planned` → `approved` → (при конфликте с записями — решение по EMP-012); `planned`/`approved` → `cancelled` | EMP-011, EMP-012 |
| `treatment_plan_stages.status` | `pending` → `in_progress` → `completed`; `pending` → `skipped` | §7.7 [вывод] |
| `expenses.status` | `recorded` → `cancelled` (с `cancel_reason`; кассовая операция сторнируется) | FIN-029 |
| `subscription_invoices.status` | `open` → `paid` / `void` (отмена подписки) / `uncollectible` | SUB-005, SUB-013 |
| `message_channels.status` | `active` ⇄ `error` (ошибка провайдера / успешная проверка); `active`/`error` → `disabled` | NOTIF-013 |
| `files.status` | `uploading` → `ready` (антивирус пройден) / `infected`; `ready` → `deleted` (только по сроку хранения, FILE-009) | FILE-002, FILE-009 |
| `data_imports.status` | `uploaded` → `validated` → `importing` → `completed` / `failed`; `completed` → `rolled_back` | SET-010…012 |
| `purchase_orders.status` (B) | `draft` → `sent` → `partially_received` → `received`; `draft`/`sent` → `cancelled` | INV-006 |
| `stock_transfers.status` (B) | `draft` → `in_transit` → `received`; `draft` → `cancelled` | INV-011 |
| `inventory_counts.status` (B) | `in_progress` → `completed` (движения `inventory_adjustment`) / `cancelled` | INV-012 |
| `payroll_periods.status` (B) | `open` ⇄ `calculated` → `approved` → `paid` | prd/04 §8.3 |

## 8. Сквозные потоки

Для каждого потока: шаги с ролями, изменения статусов и доменные события outbox. Обзорная последовательность — §2. Пользовательские сценарии с экранами — [user-journeys.md](user-journeys.md).

### 8.1. Визит: от записи до закрытого визита

| # | Кто | Действие | Изменения данных | Событие |
|---|---|---|---|---|
| 1 | Администратор | Ищет пациента (PAT-011), при отсутствии создаёт с проверкой дублей (PAT-014) | `patients` | `patient.created` |
| 2 | Администратор | Создаёт запись: врач, кресло, услуги, время (CAL-007). БД проверяет пересечения | `appointments.status='scheduled'`, `appointment_services` | `appointment.created` |
| 3 | Система | Ставит в очередь подтверждение и напоминания 24 ч / 2 ч (NOTIF-005) с проверкой согласия и окна | `outbound_messages.status='scheduled'` | — |
| 4 | Пациент | Отвечает «1» (NOTIF-012) | `appointments.status='confirmed'`, `confirmed_via='whatsapp_reply'`; `inbound_messages.interpreted_action='confirm'` | `appointment.confirmed` |
| 5 | Администратор | «Пришёл» (CAL-016). Видит предупреждения и долг пациента | `status='arrived'`, `arrived_at` | `appointment.arrived` → уведомление врачу |
| 6 | Врач | «Начать приём» | `status='in_progress'`, `medical_records.status='draft'` | `appointment.started` |
| 7 | Врач | Осмотр на формуле (DENT-003), диагнозы (DENT-004) | `dental_chart_events` (`existing`) → `tooth_states` | `dental_chart.event_added` |
| 8 | Врач | Отмечает выполненные процедуры (MED-023) | `performed_procedures.status='performed'`; событие формулы `completed`; позиция плана → `completed`/`in_progress` | `procedure.performed` |
| 9 | Врач | «Завершить приём» (MED-025, CAL-016); предупреждение `NO_PROCEDURES`, если процедур нет | `status='completed'` | `appointment.completed` |
| 10 | Врач | Подписывает медзапись PIN (MED-011) | `medical_records.status='signed'`, версия `signed` | `medical_record.signed` |
| 11 | Администратор | «Выставить счёт» (FIN-001), проверяет скидки, проводит (FIN-006) | `invoices.status='issued'`, `performed_procedures.invoice_item_id`, ledger `invoice_issued` | `invoice.issued` |
| 12 | Администратор | Принимает оплату одним или несколькими способами (FIN-010), автозачёт депозита (FIN-012) | `payments.status='completed'`, `payment_allocations`, `cash_transactions`, ledger `payment_received`; `invoices.status='paid'` | `payment.completed` |
| 13 | Система | Фискальный чек (FIN-031, A2) | `fiscal_receipts.status='pending'` → `sent` | `fiscal_receipt.sent` |
| 14 | Администратор | Записывает на следующий визит по плану (TP-011) | новая запись `scheduled`; позиция плана `scheduled` | `appointment.created` |
| 15 | Система | Визит считается закрытым: `completed` + подписанная медзапись + проведённый счёт | производное аналитическое событие | `visit_closed` (product-strategy.md §11.3) |

Шаги 10–12 могут идти в любом порядке. Визит «закрыт», когда выполнены все три условия.

### 8.2. План → лечение → счёт → оплата

```mermaid
sequenceDiagram
  autonumber
  actor D as Врач
  actor A as Администратор
  actor P as Пациент
  participant TP as Планы (TP)
  participant DENT as Формула
  participant CAL as Календарь
  participant MED as Медкарта
  participant FIN as Финансы
  D->>TP: Создать план с формулы (TP-001, DENT-005)
  TP->>DENT: события planned по позициям
  D->>TP: Варианты A/B, этапы, скидки (TP-003, TP-004, TP-006)
  D->>TP: Представить → presented, ревизия, PDF (TP-007, TP-019)
  P->>TP: Принимает вариант B, подпись (TP-008)
  TP->>TP: B → accepted, A → superseded
  opt Предоплата этапа
    A->>FIN: Счёт по плану (FIN-003) → оплата / депозит (FIN-011)
  end
  A->>CAL: Записать позиции этапа на приём (TP-011) → позиции scheduled
  D->>MED: На приёме отметить выполнение (MED-023)
  MED->>TP: позиция completed / in_progress; план accepted → in_progress
  MED->>DENT: planned → completed (supersedes_event_id)
  A->>FIN: Счёт из процедур (FIN-001) → issued
  FIN->>FIN: Автозачёт предоплаты (FIN-012) → paid / partially_paid
  Note over TP: Все позиции completed/cancelled → план completed, событие treatment_plan.completed
```

Правила потока:
1. Цена позиции фиксируется при добавлении в план (`treatment_plan_items.unit_price`) и действует до `valid_until`. Процедура по позиции плана берёт цену и скидку из позиции плана, а не из текущего прайса (MED-BR-16, TP-BR-02). Обновить цены плана можно только явно (TP-018).
2. Оплата по плану не закрывает позиции. Позицию закрывает только выполненная процедура. Деньги без процедуры остаются депозитом пациента.
3. Если план отменён после предоплаты, нераспределённый остаток — депозит. Вернуть его можно только возвратом (FIN-016) с одобрением выше порога.
4. Выполнение позиции в другом филиале допустимо: план и формула общие для сети, счёт и касса — филиала выполнения (§3).

### 8.3. Онлайн-запись (A2)

| # | Кто | Действие | Данные | Событие |
|---|---|---|---|---|
| 1 | Пациент | Открывает страницу клиники, выбирает филиал, услугу, врача или «любой», время (BOOK-002…005) | — | аналитика `booking_started` |
| 2 | Система | Удерживает слот на 10 минут (BOOK-006) | временная запись-удержание, участвует в `EXCLUDE` | — |
| 3 | Пациент | Вводит контакты и согласия (BOOK-007), подтверждает телефон кодом (BOOK-008) | `patient_communication_consents` | — |
| 4 | Система | Создаёт заявку (BOOK-009): сопоставляет пациента по телефону и имени или создаёт нового с источником «Онлайн-запись» | `booking_requests` | `booking_request.created` |
| 5а | Система (`auto_confirm=true`) | Запись `confirmed`, `confirmed_via='online'`, `source='online_booking'`; сообщение со ссылкой управления | `appointments`, `booking_requests.status='confirmed'` | `appointment.created` |
| 5б | Администратор (`auto_confirm=false`) | Обрабатывает заявку (BOOK-010): подтверждает или отклоняет с причиной | `booking_requests.status` = `confirmed` / `rejected` | `appointment.created_online` (уведомление) |
| 6 | Пациент | По ссылке отменяет или переносит (BOOK-011) | `cancelled_by_patient`; запись `cancelled` / `rescheduled` | `appointment.cancelled` |
| 7 | Система | Необработанная заявка истекает (BOOK-013) | `expired`, удержание снято | `appointment.slot_freed` |

Защита: лимит активных онлайн-записей на номер, rate limit, идемпотентность заявки (BOOK-012, BOOK-009).

### 8.4. Recall (ручной — A, автоматический — B)

```mermaid
flowchart LR
  A[procedure.performed<br/>услуга с recall_interval_months] --> B[recalls pending<br/>due_date = дата + N мес.]
  M[Врач: ручной recall<br/>CRM-013, Could A] --> B
  B -->|due_date + offset, 08:00 филиала| C[Сообщение recall_due<br/>со ссылкой на запись<br/>NOTIF-007, B]
  C --> D[recalls contacted]
  D -->|пациент записался| E[recalls booked<br/>appointment_id]
  B -->|записался раньше| E
  D -->|followup_days без записи| F[Задача tasks.type=recall<br/>администратору]
  F -->|звонок: отказ| G[recalls declined]
  F -->|звонок: записан| E
  G -.->|> 6 мес.| H[Сегмент «Возврат пациентов»<br/>CRM-015, B]
```

Правила потока:
1. На одного пациента и тип recall — один `pending`. Повторная процедура переносит `due_date`, а не создаёт дубль (CRM-013).
2. Любая будущая активная запись пациента переводит recall в `booked` и отменяет запланированные сообщения recall.
3. Сообщение `recall_due` — сервисное (`purpose='service'`), не маркетинговое. Скидки и акции в нём запрещены (D-015, ст. 56 Кодекса о здоровье).
4. В соло-периоде автоматический recall появляется только при спросе пилотов (team-structure.md §2.3). До этого работает только ручной recall. Фильтра «давно не был» в PRD нет (PAT-011 сортирует по дате последнего визита, но не фильтрует) — открытый вопрос §12.

## 9. Правила между модулями

Модули общаются доменными событиями через transactional outbox (D-002): событие пишется в `outbox_events` в одной транзакции с изменением, подписчики обрабатывают его асинхронно и идемпотентно. Исключение — правила, помеченные «в транзакции»: они должны выполниться атомарно с источником, иначе нарушится инвариант §10.

| # | Событие (источник) | Получатель | Что меняется | Условие | Этап | Основание |
|---|---|---|---|---|---|---|
| R01 | `appointment.created` (CAL) | NOTIF | Планируются подтверждение и напоминания 24 ч / 2 ч | Есть согласие `service`, канал активен, время в окне | A1 | NOTIF-005 |
| R02 | `appointment.created` с `treatment_plan_item_id` (CAL) | TP | Позиция плана `planned` → `scheduled` | в транзакции | A1 | TP-011 |
| R03 | `appointment.created` (CAL) | CRM | Recall пациента `pending`/`contacted` → `booked` | Будущая активная запись | B (ручной — A) | NOTIF-007, CRM-013 |
| R04 | `appointment.created` с `lead_id` (CAL) | CRM | Лид → `won` | — | B | CRM-010 |
| R05 | `appointment.confirmed` (CAL) | NOTIF | Отменяются оставшиеся запросы подтверждения; напоминания остаются | — | A1 | prd/02 §1.3 |
| R06 | Входящий ответ «1» / «2» / STOP (NOTIF) | CAL, PAT, CRM | «1» → `confirmed`; «2» → задача `call` администратору со сроком 30 мин (при `messaging.auto_cancel_on_reply=true` — отмена записи); STOP → согласие `marketing` отозвано по каналу (STOP ALL — и `service`), сообщения этих целей отменены; прочее → «Входящие» | Ответ сопоставлен с записью | A1 | NOTIF-012 |
| R07 | `appointment.arrived` (CAL) | NOTIF (внутр.) | Уведомление врачу «Пациент пришёл» | — | A1 | prd/02 §1.3 |
| R08 | `appointment.started` (CAL) | MED | Создаётся черновик медзаписи по шаблону специализации | в транзакции | A1 | MED-001 |
| R09 | `appointment.completed` (CAL) | FIN | Предложение «Выставить счёт» из процедур визита | Есть `performed_procedures` без счёта | A1 | FIN-001 |
| R10 | `appointment.completed` (CAL) | NOTIF | Правило `appointment.completed` (благодарность, рекомендации) | Правило включено | B | NOTIF-006 |
| R11 | `appointment.cancelled` / `no_show` / `rescheduled` (CAL) | NOTIF | Запланированные сообщения по записи → `cancelled`; пациенту `appointment_cancelled` / `appointment_rescheduled` | Шаблон включён | A1 | prd/02 §1.3 |
| R12 | `appointment.cancelled` / `no_show` (CAL) | TP | Позиция плана `scheduled` → `planned` | в транзакции | A1 | prd/03 §3.4 |
| R13 | `appointment.slot_freed` (CAL) | WL | Подбор кандидатов из листа ожидания; авто-предложение | Окно в будущем, лист включён | A2 | WL-003, WL-004 |
| R14 | `appointment.no_show` (CAL) | CRM | Задача «Перезвонить» администратору | Правило включено | A2 (задачи) | CRM-003 |
| R15 | `procedure.performed` (MED) | DENT | Событие формулы `completed` (заменяет `planned` через `supersedes_event_id`) | в транзакции | A1 | DENT-006 |
| R16 | `procedure.performed` (MED) | TP | Позиция → `in_progress` / `completed`; план `accepted` → `in_progress` → `completed` | в транзакции | A1 | TP-012 |
| R17 | `procedure.performed` (MED) | CRM | Создание или перенос recall | Услуга с `recall_interval_months` | B | CRM-013 |
| R18 | `procedure.performed` (MED) | INV | Автосписание материалов по нормам | Фича `inventory` | B | INV-008 |
| R19 | `procedure.performed` (MED) | EMP (зарплата) | Начисление % врачу от выручки | Схема «от выручки», фича `payroll` | B | EMP-104 |
| R20 | `procedure.voided` (MED) | DENT, TP | Событие формулы аннулируется `correction`; позиция плана возвращается в `scheduled`/`planned` | Процедура не в проведённом счёте | A1 | MED-024 |
| R21 | `medical_record.signed` (MED) | DENT | Отметки ассистента, подтверждённые подписью, становятся окончательными | — | A1 | DENT-012, MED-026 |
| R22 | `treatment_plan.presented` (TP) | DOC | Генерация PDF плана со снимком данных | — | A1 | TP-019, DOC-003 |
| R23 | `treatment_plan.presented` / `accepted` / `in_progress` / `completed` / отказ (TP) | CRM | Перемещение по воронке «Продажа плана» | Фича CRM | B | CRM-012 |
| R24 | `treatment_plan.accepted` (TP) | TP | Остальные варианты группы → `superseded` | в транзакции | A1 | prd/03 §3.3 |
| R25 | `treatment_plan.cancelled` (TP) | DENT | События `planned` по невыполненным позициям аннулируются | в транзакции | A1 | TP-017 |
| R26 | `invoice.issued` (FIN) | FIN (ledger) | `patient_ledger_entries` `invoice_issued` +total; строки счёта неизменяемы | в транзакции | A1 | FIN-006 |
| R27 | `invoice.issued` (FIN) | FIN | Автозачёт депозита пациента FIFO | Есть нераспределённые оплаты | A1 | FIN-012 |
| R28 | `invoice.overdue` (FIN, cron) | NOTIF, CRM | Напоминание пациенту о долге; системная задача по долгу | Согласие, правило включено | A (задача) / B (правило) | FIN-021, NOTIF-008, CRM-003 |
| R29 | `payment.completed` (FIN) | FIN (ledger, касса) | `payment_received` −amount; `cash_transactions` в открытой смене (наличные) | в транзакции | A1 | FIN-010 |
| R30 | `payment.completed` (FIN) | FISC | `fiscal_receipts` `type='sale'`, `pending` | Способ с `is_fiscal=true`; в транзакции | A2 | FIN-031 |
| R31 | `payment.completed` (FIN) | EMP (зарплата) | Начисление % от оплат | Схема «от оплат» | B | EMP-104 |
| R32 | `payment.completed` по плану (FIN) | TP, CRM | `treatment_plans.paid_amount`; стадия воронки «Лечение идёт» | — | A1 (TP) / B (CRM) | TP-015, CRM-012 |
| R33 | `refund.pending_approval` (FIN) | NOTIF (внутр.) | Уведомление одобряющим | — | A2 | FIN-016 |
| R34 | `refund.completed` (FIN) | FIN, FISC | `refund_paid` +amount, кассовая операция `out`, чек `return` | в транзакции | A2 | FIN-018, FIN-031 |
| R35 | `cash_shift.closed` с расхождением (FIN) | DASH, NOTIF | Сигнал владельцу | `|discrepancy|` ≥ порога | A2 | FIN-033 |
| R36 | `employee_absence.approved` (EMP) | CAL | Список затронутых записей, требуется решение | Есть записи в периоде | A1 | EMP-012, CAL-027 |
| R37 | `patient.merged` (PAT) | все модули | Ссылки на поглощённую карточку переносятся; поглощённая скрывается | в транзакции | A2 | PAT-016 |
| R38 | `patient.consent_changed` (PAT) | NOTIF | Пересчёт применимости запланированных сообщений | — | A1 | NOTIF-011 |
| R39 | `booking_request.created` (BOOK) | CAL, PAT, NOTIF | Запись (или удержание), пациент, уведомление администраторам | — | A2 | BOOK-009 |
| R40 | `organization.suspended` (TEN) | NOTIF, BOOK | Сообщения пациентам и онлайн-запись остановлены | — | A1 | TEN-008 |
| R41 | `lab_order.received` (LAB) | FIN, EMP | Расход по лаборатории; вычет из зарплаты по схеме | Фичи `labs`, `payroll` | B | LAB-005, EMP-106 |
| R42 | `stock.below_min` (INV) | NOTIF, DASH | Уведомление кладовщику, сигнал | — | B | INV-013 |
| R43 | Любое изменение бизнес-объекта | AUD | Запись `audit.audit_logs`; чтение медданных — журнал чувствительного чтения | в транзакции | A1 | AUD-001, AUD-002 |
| R44 | Доменные события денег, визитов, планов | REP | Инкрементальное обновление `reporting.daily_*`; ночной пересчёт 7 дней | — | A1 | REP-018 |
| R45 | Любое доменное событие пациента | PAT | Запись в ленту пациента с учётом прав роли | — | A1 | PAT-013 |

Имена событий в столбце «Событие» — доменные (через точку) по PRD. Часть из них в PRD названа только описательно (например, `appointment.started`, `procedure.voided`, `stock.below_min`). Единый реестр имён outbox нужно закрепить в `@tisi/contracts` — см. §13.

## 10. Инварианты продукта

Инвариант — утверждение, которое верно всегда, при любой последовательности действий, ошибок сети и параллельной работы. Нарушение инварианта — дефект severity 1. Инварианты не меняются ради удобства или сроков, в том числе при соло-упрощениях (product-strategy.md §9.2). Коды `PI-xx` выбраны так, чтобы не пересекаться с префиксом требований `INV` (склад).

### 10.1. Неизменяемость (D-007)

| Код | Инвариант | Как обеспечивается | Как проверяется |
|---|---|---|---|
| PI-01 | Подписанная медзапись не меняется. Любое изменение — новая версия `amendment` с причиной и подписью; старые версии остаются | `medical_record_versions` append-only, хэш-цепочка `previous_hash` (MED-018) | Ночная проверка цепочки; тест «UPDATE версии запрещён» |
| PI-02 | Журнал формулы только дополняется. Текущее состояние зуба всегда пересчитывается из журнала | `dental_chart_events` без UPDATE/DELETE для роли приложения; проекция в той же транзакции | Ночная сверка «хэш проекции = хэш пересборки» (DENT-017) |
| PI-03 | Проведённый финансовый документ не редактируется и не удаляется: счёт после `issued_at`, оплата `completed`, возврат `completed`, распределения, проводки, кассовые операции | Триггер `forbid_delete_if_posted()`, запрет UPDATE полей сумм; исправление — сторно со ссылкой на исходную | Контрольные примеры prd/04 §2.10 в CI |
| PI-04 | История статусов записи на приём полная: каждый переход, перенос, смена врача или кресла записан | `appointment_status_history`, триггер `AFTER UPDATE` | Тест: N переходов → N строк истории |
| PI-05 | Аудит не редактируется и не удаляется в течение срока хранения (≥ 5 лет) | `audit.audit_logs` append-only, партиции, запрет UPDATE/DELETE для `tisi_app` | AUD-006 (контроль целостности) |
| PI-06 | Сгенерированный документ воспроизводим: PDF соответствует снимку данных на момент генерации | `documents.data_snapshot`, `html_hash`, `template_version` | DOC-012 (проверка по QR, B) |
| PI-07 | Удаления, «которых не было», не существует. Мастер-данные архивируются, медицина — `entered_in_error`, деньги — отмена или сторно. Физическое удаление ПДн — только процедурой анонимизации по истечении сроков (D-015) | database-design §19 | Тест: DELETE через API для этих сущностей возвращает ошибку |

### 10.2. Расписание

| Код | Инвариант | Как обеспечивается | Как проверяется |
|---|---|---|---|
| PI-10 | У врача нет двух пересекающихся активных записей, кроме явно разрешённой параллельной работы | `EXCLUDE USING gist` по `doctor_id` и `period` при `is_active`; `doctor_overlap_allowed` (CAL-010) | Тест гонки: два параллельных запроса → один `201`, один `409` |
| PI-11 | В кресле нет двух пересекающихся активных записей | `EXCLUDE` по `chair_id` | То же |
| PI-12 | У пациента нет двух пересекающихся активных визитов | `EXCLUDE` по `patient_id` для `type='visit'` | То же |
| PI-13 | Время хранится в UTC, «день» считается в часовом поясе филиала | `timestamptz`, `branches.timezone` (D-006, FIN-BR-09) | Тесты на смене суток в `Asia/Almaty` и `Asia/Aqtau` |

### 10.3. Деньги

| Код | Инвариант | Как обеспечивается | Как проверяется |
|---|---|---|---|
| PI-20 | **Двойная запись лицевого счёта**: баланс пациента = Σ `patient_ledger_entries.amount`; `balance = debt − deposit` | Проводки создаются в одной транзакции с документом; `patient_balances` — проекция | Ночная сверка «проекция = сумма журнала» (FIN-BR-05) |
| PI-21 | Каждое движение наличных в кассе — `cash_transactions` с источником; расчётный остаток смены = открытие + Σ in − Σ out | Оплата наличными требует открытой смены (FIN-026); одна открытая смена на кассу | Сверка при закрытии смены (FIN-028) |
| PI-22 | Сумма распределений оплаты ≤ сумме оплаты; нераспределённый остаток — депозит | Проверка в транзакции с `SELECT … FOR UPDATE` платежа и счёта | Тесты параллельного распределения |
| PI-23 | `paid_total ≤ total + refunded_total`; `total ≥ 0`; статус счёта однозначно следует из `net_paid` | `CHECK` в `invoices`, пересчёт в транзакции (FIN-BR-06) | Контрольные примеры |
| PI-24 | Возврат ≤ возвратного остатка исходной оплаты | `CHECK` + проверка в транзакции (`REFUND_EXCEEDS_PAYMENT`) | FIN-016, критерии приёмки |
| PI-25 | Деньги: `numeric(14,2)`, округление half-up до 2 знаков, итог счёта = сумма округлённых строк. Никаких float | D-006 | Тесты на граничные суммы |
| PI-26 | Один и тот же платёж не проводится дважды | `Idempotency-Key` на создание оплат, возвратов, проведение; `UNIQUE (payment_method_id, external_ref)` | Тест повторной отправки |
| PI-27 | Выполненная процедура попадает максимум в один счёт; аннулировать её после проведённого счёта нельзя | `performed_procedures.invoice_item_id`; MED-024 | Тест `PROCEDURE_ALREADY_INVOICED` |
| PI-28 | Документ задним числом не создаётся: `issued_at`, `paid_at`, `completed_at` = время проведения на сервере | FIN-BR-09 (исключение — начальные остатки импорта) | Тест: дата из клиента игнорируется |
| PI-29 | Сбой фискализации не теряет оплату и не создаёт дубль чека | Чек в той же транзакции со статусом `pending`, очередь повторов, идемпотентность у провайдера | FIN-032, тест «провайдер недоступен» |

### 10.4. Доступ, изоляция, данные пациента

| Код | Инвариант | Как обеспечивается | Как проверяется |
|---|---|---|---|
| PI-30 | Данные одной организации никогда не видны другой | `organization_id` в каждой арендной таблице, RLS, tenant-scope в репозиториях, составные FK (D-005) | Автотесты изоляции на каждый endpoint (TEN-009) |
| PI-31 | Пользователь видит и меняет только то, что разрешает роль и scope | RBAC-010 | Матрица тестов user-roles.md §5 |
| PI-32 | Каждое чтение медданных записано | Журнал чувствительного чтения (AUD-002) | Тест: открыть медзапись → запись в журнале |
| PI-33 | Сообщение пациенту не уходит без действующего согласия на цель и канал | Двойная проверка согласия (NOTIF-BR-03) | Тест: отзыв согласия между планированием и отправкой → `skipped_no_consent` |
| PI-34 | Пациент сети один: карта, формула, медистория и баланс общие для всех филиалов (по правам) | Модель §3 | Тест: депозит из филиала A применяется в B при `deposits_cross_branch` |
| PI-35 | ПДн пациентов хранятся только в РК и не уходят во внешние сервисы аналитики, мониторинга и ИИ | D-015, product-strategy.md §11.3 п. 4 | Проверка конфигурации внешних интеграций; ревью событий аналитики |

## 11. «Сигналы» — полный каталог

### 11.1. Правила для всех сигналов

1. **Сигнал — вычисляемое условие, а не сохранённое уведомление.** Он виден, пока условие истинно, и исчезает сам, когда проблема решена. Отдельной кнопки «закрыть» нет: проблему нельзя скрыть, не решив её. Исключение — сигналы-события (помечены «событие»): они живут как `notifications` и прочитываются.
2. **Где показывается.** Блок «Сигналы» на ролевом дашборде (DASH-002 B4, DASH-003, DASH-004, DASH-006, DASH-008), счётчик в меню соответствующего раздела. Сигналы-события дополнительно приходят в центр уведомлений и push по `notification_preferences` (NOTIF-016).
3. **Кто видит.** Только роль с правом на исходные данные и только в своём scope. Врач видит свои сигналы (`own`), администратор — по филиалам членства, владелец — по организации.
4. **Когда пересчитывается.** «Онлайн» — запрос при открытии дашборда и по WebSocket-событию источника. «Cron» — по расписанию в часовом поясе филиала.
5. **Действие из сигнала** ведёт прямо к списку объектов с уже применённым фильтром. Для части сигналов есть массовое действие (повторная отправка, создание задач).
6. **Коды стабильны.** Код сигнала (`snake_case`) используется в аналитике (`signal_shown`, `signal_actioned`, product-strategy.md §11.3) и в настройках порогов. Пороги — настройки организации с умолчаниями из таблицы.
7. **Пометки.** «по PRD» — условие взято из требования. «[предложение]» — нового сигнала нет в PRD, его нужно добавить при детализации DASH (§12).

### 11.2. Запись и ресепшн

| Код | Сигнал | Условие срабатывания | Пересчёт | Кому | Действие | Этап | Основание |
|---|---|---|---|---|---|---|---|
| `unconfirmed_tomorrow` | Неподтверждённые записи на завтра | `appointments.type='visit'`, `status='scheduled'`, `lower(period)` в интервале (now; now + 24 ч] | онлайн | admin, manager | Список → позвонить / «Отправить повторно» | A1 | §6, NOTIF-005 |
| `cancel_requests` | Пациенты просят отменить | `tasks.status='open'` из ответа «2» (`appointment.cancel_requested`) | онлайн | admin | Открыть задачу, отменить или перенести | A1 | NOTIF-012 |
| `inbound_unknown` | Нераспознанные входящие | `inbound_messages.status='new'` | онлайн | admin | Раздел «Входящие» | A1 | NOTIF-012 |
| `schedule_affected` | Записи, затронутые изменением графика | Активные записи врача в период утверждённого отсутствия или вне смены | онлайн | admin, manager | Перенести / переназначить | A1 | CAL-027, EMP-012 |
| `patient_waiting` | Пациент ждёт дольше нормы | `status='arrived'` и `now − arrived_at > 15 мин` (порог `calendar.wait_alert_minutes`) | онлайн | admin, doctor (own) | Открыть запись | A2 | [предложение] |
| `booking_pending` | Необработанные онлайн-заявки | `booking_requests.status='pending'` | онлайн | admin | Подтвердить / отклонить | A2 | BOOK-010, BOOK-013 |
| `gaps_tomorrow` | Окна в расписании завтра | У врача со сменой завтра есть свободный интервал ≥ 60 мин (`schedule.gap_alert_minutes`) и есть активные записи листа ожидания на этого врача или услугу | cron 16:00 | admin | Подбор кандидатов (WL-003) | A2 | §6, WL-003 |

### 11.3. Медицина

| Код | Сигнал | Условие срабатывания | Пересчёт | Кому | Действие | Этап | Основание |
|---|---|---|---|---|---|---|---|
| `unsigned_records` | Неподписанные медзаписи старше 24 ч | `medical_records.status='draft'` и `created_at < now − 24 ч` | онлайн + cron 19:00 (уведомление врачу) | doctor (own), manager, owner (количество) | Открыть и подписать | A1 | MED-013, MED-BR-09, DASH-002 B4 |
| `pending_confirmations` | Отметки и процедуры ассистента ждут подтверждения | Записи с `needs_doctor_confirmation=true` без подтверждения | онлайн | doctor (own) | Подтвердить (DENT-012, MED-026) | A1 | MED-022 |
| `completed_without_procedures` | Завершённые визиты без процедур | `appointments.status='completed'`, `type='visit'`, нет `performed_procedures` с этим `appointment_id`, `completed_at` < now − 2 ч | онлайн | doctor (own), manager | Отметить процедуры или подтвердить «консультация без услуг» | A1 | [предложение], предупреждение `NO_PROCEDURES` (prd/02 §1.3) |

### 11.4. Деньги

| Код | Сигнал | Условие срабатывания | Пересчёт | Кому | Действие | Этап | Основание |
|---|---|---|---|---|---|---|---|
| `unbilled_procedures` | Услуги без счёта | M33 > 0: `performed_procedures.status='performed'`, `invoice_item_id IS NULL`, `performed_at < now − 24 ч` | онлайн | admin, owner, manager, accountant | Создать счёт (FIN-001) | A1 | REP-013 |
| `stale_draft_invoices` | Черновики счетов старше суток | `invoices.status='draft'` и `created_at < now − 24 ч` | онлайн | admin, accountant | Провести или удалить | A1 | [предложение] |
| `overdue_debts` | Долги старше 30 дней | Счета `issued`/`partially_paid` с `balance_due > 0`, просрочка от `due_date` (или `issued_at::date`) ≥ 31 дня (корзины M31) | онлайн | admin, accountant, owner | Напоминание, задача (FIN-021) | A1 | §6, FIN-021, REP-012 |
| `refunds_pending` | Возвраты ждут одобрения | `refunds.status='pending_approval'` | онлайн + событие | owner, manager, accountant | Одобрить / отклонить (FIN-017) | A2 | FIN-033, DASH-002 B4 |
| `refunds_unpaid` | Одобренные возвраты не выплачены | `refunds.status='approved'` и `approved_at < now − 24 ч` | онлайн | admin, accountant | Выплатить (FIN-018) | A2 | [предложение], предупреждение при закрытии смены (FIN-028) |
| `cash_discrepancy` | Расхождение в кассе | Закрытые за 7 дней смены с `|discrepancy| ≥ finance.cash_discrepancy_alert` | событие `cash_shift.closed` | owner, accountant | Разбор смены | A2 | §6, FIN-033, DASH-002 B4 |
| `shift_opening_mismatch` | Остаток на открытие не совпал с прошлым закрытием | событие `cash_shift.opening_mismatch` | событие | owner, accountant | Открыть смену | A2 | FIN-026, FIN-033 |
| `shift_not_closed` | Смена не закрыта вовремя | `cash_shifts.status='open'` и `opened_at` раньше начала текущих суток филиала | cron 00:30 | admin, accountant | Закрыть смену | A2 | [предложение] |
| `fiscal_failed` | Чеки не пробиты | `fiscal_receipts.status='failed'` | событие, агрегировано раз в 30 мин | owner, accountant, admin | Повторить (FIN-032) | A2 | FIN-033 |
| `missing_iin_for_receipt` | Нет ИИН для фискального чека | Оплата фискальным способом пациента без валидного ИИН ожидает чека | онлайн | admin | Внести ИИН (PAT-003) | A2 | D-015, FIN-BR-11 |
| `discounts_over_limit` | Скидки сверх лимита за день | События `invoice.discount_approved` сверх лимита роли за сутки филиала | событие, дайджест | owner | Список счетов | A2 | FIN-004, FIN-033 |
| `large_refund` | Крупный возврат выплачен | `refund.completed` с суммой ≥ порога | событие | owner | Открыть возврат | A2 | FIN-033 |
| `debt_written_off` | Списан долг | событие `debt.written_off` | событие | owner | Открыть списание | A2 | FIN-022, FIN-033 |

### 11.5. Планы лечения, пациенты, задачи

| Код | Сигнал | Условие срабатывания | Пересчёт | Кому | Действие | Этап | Основание |
|---|---|---|---|---|---|---|---|
| `forgotten_plans` | Забытые планы | `treatment_plans.status='presented'`, `presented_at < now − 14 дней`, нет будущей активной записи с позициями плана | cron 08:00 | admin, doctor (own) | Позвонить, назначить визит, задача | A2 | §6 |
| `stalled_treatment` | Пациент прервал лечение | План `accepted`/`in_progress`, есть позиции `planned`/`postponed`, нет будущей активной записи по плану дольше `crm.tp_stalled_days` (30) | cron 08:00 | admin, manager | Позвонить, записать | A2 (сигнал) / B (стадия воронки CRM-012) | CRM-012, matrix F-153 |
| `plans_expiring` | Истекает срок цен плана | `status='presented'` и `valid_until` ≤ сегодня + 3 дня | cron 08:00 | doctor (own), admin | Связаться с пациентом / обновить цены (TP-018) | A2 | [предложение] |
| `overdue_tasks` | Просроченные задачи | `tasks.status='open'` и `due_at < now` | онлайн | исполнитель (own), manager | Открыть задачу | A2 | CRM-002 |
| `possible_duplicates` | Возможные дубли пациентов | Записи реестра дублей со скорингом выше порога без решения | онлайн | admin, manager | Объединить / «не дубль» (PAT-016) | A2 | PAT-015 |
| `recalls_due` | Пора пригласить на повторный визит | `recalls.status='pending'` и `due_date ≤ сегодня + 14` | cron 08:00 | admin | Отправить `recall_due`, позвонить | B (ручной — A) | CRM-014 |
| `leads_sla` | Лиды вне SLA | `leads.status='open'`, нет `first_response_at`, `now − created_at > pipeline_stages.sla_minutes` (в рабочих минутах) | онлайн | admin, manager | Взять в работу | B | §6, CRM-009 |

### 11.6. Сотрудники, платформа, безопасность

| Код | Сигнал | Условие срабатывания | Пересчёт | Кому | Действие | Этап | Основание |
|---|---|---|---|---|---|---|---|
| `certificates_expiring` | Сертификаты врачей истекают | Срок сертификата ≤ 30 дней (EMP-016) | cron ежедневно | owner, manager | Карточка сотрудника | A | EMP-016, DASH-002 B4 |
| `subscription_attention` | Подписка требует внимания | `subscriptions.status='past_due'` или триал заканчивается через ≤ 3 дня | онлайн | owner | Оплатить (SUB-004) | A1 | SUB-003, DASH-002 B4 |
| `integration_errors` | Ошибки интеграций | `message_channels.status='error'` или `integration_connections.last_error` не пуст за последние 24 ч | онлайн | owner, manager | Настройки канала | A1 | §6, NOTIF-013, INT-101 |
| `delivery_rate_low` | Сообщения не доходят | Доля `failed` среди отправленных за 24 ч > 5 % по каналу | cron ежечасно | owner, manager | Журнал сообщений (NOTIF-015) | A1 | [предложение] |
| `security_anomaly` | Подозрительная активность | Массовый просмотр карт (> 200 пациентов в час или > 3× нормы), серия отказов в доступе | событие | owner | Журнал аудита (AUD-003) | A2 | AUD-009 |
| `support_access_active` | Открыт доступ поддержки | Активный грант доступа поддержки (TEN-010) | онлайн | owner | Отозвать грант | A2 | [предложение], TEN-010 |

### 11.7. Склад и лаборатории (этап B)

| Код | Сигнал | Условие срабатывания | Пересчёт | Кому | Действие | Основание |
|---|---|---|---|---|---|---|
| `low_stock` | Низкий остаток | Остаток позиции на складе < `min_qty` | событие движения | storekeeper, manager | Заказ поставщику (INV-006) | §6, INV-013 |
| `expiring_batches` | Истекает срок годности | Партии с `expires_at` ≤ сегодня + 30 дней и остатком > 0 | cron ежедневно | storekeeper | Списать / использовать первыми | INV-014 |
| `lab_overdue` | Наряд лаборатории просрочен | `lab_orders.status IN ('sent','in_work')` и `due_at < now` | cron ежечасно | doctor (own), admin | Связаться с лабораторией, задача `lab_check` | LAB-BR-08, LAB-006 |

### 11.8. Сигналы по этапам (сводка)

- **A1 (пилот):** `unconfirmed_tomorrow`, `cancel_requests`, `inbound_unknown`, `schedule_affected`, `unsigned_records`, `pending_confirmations`, `completed_without_procedures`, `unbilled_procedures`, `stale_draft_invoices`, `overdue_debts`, `subscription_attention`, `integration_errors`, `delivery_rate_low`. В соло-скоупе A1 дашборды урезаны до одной сводки дня (team-structure.md §2.2 E14). Поэтому минимум для пилота — `unbilled_procedures`, `unsigned_records`, `unconfirmed_tomorrow`. Остальные A1-сигналы показываются счётчиками в разделах.
- **A2:** денежные сигналы смен, возвратов и фискализации; планы; задачи; дубли; онлайн-заявки; безопасность.
- **B:** recall, лиды, склад, лаборатории; персональные пороги на любую метрику (DASH-009).

## 12. Открытые вопросы

1. **Реставрация, сделанная в клинике, при следующем осмотре** (§7.5): остаётся `completed` или фиксируется новым событием `existing`? От этого зависит, как формула показывает «сделано у нас» и «было до нас». Нужен консультант-стоматолог и уточнение DENT-003/DENT-006.
2. **Переходы оплаты из `pending`** (§7.8) и статус этапа плана (§7.7, §7.15) выведены из описания полей. Нужны явные машины состояний в prd/04 (INT-102, Kaspi Pay API) и prd/03 (TP-003).
3. **Отмена recall** (`cancelled`, §7.11): при каких событиях система переводит recall в `cancelled` (архивация пациента, смерть, отказ от лечения в клинике)? В CRM-013/014 не описано.
4. **Фильтр «давно не был»** (§8.4) в PRD отсутствует, хотя это основной инструмент возврата пациентов до этапа B (у OdontoFlow такой фильтр есть, raw-odontoflow-app §5). Предлагается добавить в PAT-011 как Should A2.
5. **Сигналы с пометкой [предложение]** (§11): `patient_waiting`, `completed_without_procedures`, `stale_draft_invoices`, `refunds_unpaid`, `shift_not_closed`, `plans_expiring`, `delivery_rate_low`, `support_access_active`. Их нужно включить в DASH-002…008 или отклонить.
6. **Расхождение с §6 v1.0:** условие «Неподписанные медзаписи» было `visit_date < сегодня`, в PRD — `created_at < now − 24 ч` (MED-013). В §11 принято условие PRD.
7. **Реестр доменных событий.** Имена `appointment.started`, `procedure.voided`, `stock.below_min`, `employee_absence.approved`, `organization.suspended` используются в §9 описательно и не закреплены в PRD. Нужен единый реестр в `@tisi/contracts`.
8. **Режим `past_due`:** mvp-scope.md (A2, SUB) пишет «past_due → только чтение», а TEN-008 и SUB-007 дают в `past_due` полный доступ и ограничивают только в `suspended`. В §7.2 принят вариант PRD.

## 13. Предложения к модели данных

| ID | Предложение | Зачем |
|---|---|---|
| PB-01 | Реестр доменных событий (`event_type` в `outbox_events`) как перечисление в `@tisi/contracts` со схемой payload и версией | §9, аналитика product-strategy.md §11.3 |
| PB-02 | Настройки порогов сигналов в `organizations.settings` (или справочнике): `calendar.wait_alert_minutes` (15), `schedule.gap_alert_minutes` (60), `tp.forgotten_days` (14), `tp.expiring_days` (3), `messaging.failure_alert_percent` (5); существующие `finance.cash_discrepancy_alert`, `crm.tp_stalled_days` — без изменений | §11 |
| PB-03 | `recalls.cancel_reason text NULL` | §7.11, вопрос 3 |
| PB-04 | Явное значение `confirmed_via='sms_reply'` (уже предложено DMP-SP-18) — нужно для аналитики ставки B1 | §8.1, product-strategy.md §8 |
