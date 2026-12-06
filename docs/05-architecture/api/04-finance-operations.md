# API — Финансы и операции: FIN, INT (платежи, ККМ, телефония), INV, CRM, REP, LAB, EMP (зарплата)

> Версия 1.0 · 2026-12-07 · Часть 2 спецификации [../api-specification.md](../api-specification.md) (все правила части 1 действуют без повторения: аутентификация §1.3, контекст организации и филиала §1.4, формат §1.5, пагинация §1.6, ошибки §1.7, `If-Match` §1.8, `Idempotency-Key` §1.9, rate limit §1.10, файлы §1.11).
> Требования: [../../03-product/prd/04-finance-operations.md](../../03-product/prd/04-finance-operations.md) (FIN-001…033, INT-101…109, INV-001…018, CRM-001…015, REP-001…018, LAB-001…008, EMP-101…111). Модель данных: [../database-design.md](../database-design.md) §5.4, §12–§14, §16, §18 + предложения DMP-xx ([../backend-architecture.md](../backend-architecture.md) §20) и DMP-FO-xx (PRD §10). Права: [../../03-product/user-roles.md](../../03-product/user-roles.md). Интеграции: [../integrations.md](../integrations.md) §7–§8.

## 0. Соглашения этого раздела

- **Базовый путь** — `/api/v1`; в таблицах он опущен. Вебхуки провайдеров — `/hooks/{provider}/{connection_id}` (без `/api/v1`, §1.2).
- **Деньги** — строки с двумя знаками (`"28158.02"`), всегда с `currency` (`"KZT"`) на уровне документа. Количество склада — строки с тремя знаками (`"1.500"`), себестоимость единицы — четыре знака (`"125.3333"`). Проценты — строки с двумя знаками (`"25.00"`). Сервер отклоняет числа JSON (`12.5`) для денег → `422 VALIDATION_ERROR` (`code: money_must_be_string`).
- **Округление** — half-up на сервере (D-006, PRD FIN-BR-02); клиент показывает только значения сервера, собственных расчётов денег не делает (кроме предпросмотра формы, который сверяется ответом).
- **Неизменяемость** — проведённые документы не меняются и не удаляются: только действия-подресурсы (`/cancel`, `/reverse`, `/correct`). `DELETE` — только для черновиков (`draft`).
- **Права** указываются как `код (scope по ролям)`; сокращения ролей: O owner, M manager, A admin, D doctor, S assistant, B accountant, K storekeeper. **Feature** — функция тарифа (`403 FEATURE_NOT_IN_PLAN`).
- **Idem.** — `Idempotency-Key` обязателен (✔) или рекомендован (○). Для всех денежных POST ключ обязателен (расширение списка §1.9: `/payments/*`, `/refunds/*`, `/invoices/{id}/issue|cancel|correct`, `/cash-shifts/*`, `/cash-transactions`, `/expenses`, `/debt-write-offs/*`, `/payroll/payouts`, `/purchase-orders/{id}/receive`, `/stock-receipts`).
- **Версия** — изменяемые объекты возвращают `version`; переходы статусов и `PATCH` требуют `If-Match: "v<version>"` (`409 VERSION_CONFLICT`).
- **Ошибки бизнес-правил** — `422 BUSINESS_RULE_VIOLATION` с `details.rule` из PRD §0.6 (`SHIFT_REQUIRED`, `REFUND_EXCEEDS_PAYMENT`, `SOD_VIOLATION`, …). Ниже у endpoint перечислены только специфичные коды; общие (401, 403, 404, 409 `VERSION_CONFLICT`, 422 `VALIDATION_ERROR`) подразумеваются.
- **Аудит** — колонка `x-audit` в OpenAPI; у endpoint указано действие аудита.
- **Списки** — курсорная пагинация; у реестров с итогами (`/invoices`, `/payments`, `/expenses`, `/stock-movements`) дополнительный параметр `?include_totals=true` возвращает `meta.totals` (суммы по фильтру).

### 0.1. Общие объекты

```json
// MoneyBreakdown — используется в счетах и балансах
{ "subtotal": "150000.00", "discount_total": "15000.00", "total": "135000.00",
  "paid_total": "120000.00", "refunded_total": "10000.00", "written_off_total": "0.00",
  "balance_due": "25000.00", "currency": "KZT" }

// PersonRef
{ "id": "0193f0c2-6a1e-7c4b-9d1a-1b2c3d4e5f60", "display_name": "Иванов А. С." }

// PatientRef (минимизация ПДн в финансовых списках)
{ "id": "0193f0c2-…", "card_number": "000512", "display_name": "Ахметова А. Б.", "phone_masked": "+7 701 *** ** 45" }
```

## 1. Каталог endpoint

### 1.1. FIN — счета, оплаты, возвраты, баланс

| # | Метод | Путь | Назначение | Право (scope) | Feature | Idem. | PRD |
|---|---|---|---|---|---|---|---|
| F1 | GET | `/invoices` | Реестр счетов | `finance.invoice.read` (D own) | — | — | FIN-001 |
| F2 | POST | `/invoices` | Черновик счёта (из процедур, плана или пустой) | `finance.invoice.create` | — | ○ | FIN-001, FIN-003 |
| F3 | GET | `/invoices/{id}` | Счёт со строками, распределениями, историей | `finance.invoice.read` | — | — | FIN-005 |
| F4 | PATCH | `/invoices/{id}` | Шапка черновика (`due_date`, плательщик, комментарий) | `finance.invoice.create` | — | — | FIN-002 |
| F5 | DELETE | `/invoices/{id}` | Удалить черновик | `finance.invoice.create` | — | — | FIN-007 |
| F6 | POST | `/invoices/{id}/items` | Добавить строки в черновик | `finance.invoice.create` | — | ○ | FIN-002 |
| F7 | PATCH | `/invoices/{id}/items/{item_id}` | Изменить строку черновика (кол-во, цена, скидка) | `finance.invoice.create`, `finance.discount.apply` | — | — | FIN-002, FIN-004 |
| F8 | DELETE | `/invoices/{id}/items/{item_id}` | Удалить строку черновика | `finance.invoice.create` | — | — | FIN-002 |
| F9 | POST | `/invoices/{id}/discount-approvals` | Одобрить скидку выше лимита роли | `finance.discount.apply` (лимит одобряющего ≥ скидки) | — | ○ | FIN-004 |
| F10 | POST | `/invoices/{id}/issue` | Провести счёт | `finance.invoice.create` | — | ✔ | FIN-006 |
| F11 | POST | `/invoices/{id}/cancel` | Отменить проведённый счёт (net_paid = 0) | `finance.invoice.cancel` | — | ✔ | FIN-007 |
| F12 | POST | `/invoices/{id}/correct` | Корректировка оплаченного счёта | `finance.invoice.cancel` + `finance.invoice.create` | — | ✔ | FIN-008 |
| F13 | GET | `/invoices/{id}/pdf` | PDF счёта/акта (`?form=invoice\|act`, `?locale=ru\|kk`) | `finance.invoice.read` | — | — | FIN-009 |
| F14 | POST | `/invoices/{id}/send` | Отправить пациенту (WhatsApp/email) | `finance.invoice.read` + `comms.message.send` | — | ○ | FIN-009 |
| F15 | GET | `/patients/{id}/uninvoiced-procedures` | Выполненные услуги без счёта | `finance.invoice.create` | — | — | FIN-001 |
| F16 | GET | `/payments` | Реестр оплат | `finance.payment.read` | — | — | FIN-010 |
| F17 | POST | `/payments` | Checkout: одна или несколько частей, депозит, распределение | `finance.payment.create` | — | ✔ | FIN-010…012, FIN-014 |
| F18 | GET | `/payments/{id}` | Оплата: распределения, возвраты, чек | `finance.payment.read` | — | — | FIN-010 |
| F19 | POST | `/payments/{id}/allocate` | Ручное распределение на счета | `finance.payment.create` | — | ✔ | FIN-013 |
| F20 | POST | `/payments/{id}/allocations/{allocation_id}/reverse` | Вернуть распределение в депозит | `finance.payment.create` | — | ✔ | FIN-013 |
| F21 | GET | `/payments/{id}/receipt` | Квитанция (PDF 80 мм / A4) | `finance.payment.read` | — | — | FIN-010 |
| F22 | GET | `/refunds` | Реестр возвратов (`?status=pending_approval`) | `finance.refund.create` или `finance.refund.approve` | — | — | FIN-016, FIN-017 |
| F23 | POST | `/refunds` | Оформить возврат | `finance.refund.create` | — | ✔ | FIN-016 |
| F24 | GET | `/refunds/{id}` | Возврат | `finance.refund.create` / `.approve` | — | — | FIN-016 |
| F25 | POST | `/refunds/{id}/approve` | Одобрить | `finance.refund.approve` | — | ✔ | FIN-017 |
| F26 | POST | `/refunds/{id}/reject` | Отклонить | `finance.refund.approve` | — | ✔ | FIN-017 |
| F27 | POST | `/refunds/{id}/complete` | Выплатить (провести) | `finance.refund.create` | — | ✔ | FIN-018 |
| F28 | GET | `/patients/{id}/balance` | Баланс, долг, депозит (по филиалам) | `finance.invoice.read` или `finance.payment.read` | — | — | FIN-019 |
| F29 | GET | `/patients/{id}/ledger` | Журнал лицевого счёта | `finance.payment.read` | — | — | FIN-019, FIN-020 |
| F30 | GET | `/patients/{id}/finance-summary` | Финансовая история: счета, оплаты, возвраты, план | `finance.invoice.read` | — | — | FIN-020 |
| F31 | GET | `/debtors` | Должники с aging | `finance.invoice.read` | — | — | FIN-021 |
| F32 | GET | `/debt-write-offs` | Реестр списаний | `finance.balance.write_off` | — | — | FIN-022 |
| F33 | POST | `/debt-write-offs` | Списать долг | `finance.balance.write_off` | — | ✔ | FIN-022 |
| F34 | POST | `/debt-write-offs/{id}/approve` | Одобрить списание (SoD) | `finance.balance.write_off` | — | ✔ | FIN-022 |
| F35 | POST | `/debt-write-offs/{id}/reject` | Отклонить | `finance.balance.write_off` | — | ✔ | FIN-022 |
| F36 | POST | `/patients/{id}/balance-corrections` | Ручной начальный остаток/корректировка | `finance.balance.write_off` | — | ✔ | FIN-023 |

### 1.2. FIN — касса, расходы, справочники, чеки

| # | Метод | Путь | Назначение | Право | Feature | Idem. | PRD |
|---|---|---|---|---|---|---|---|
| F37 | GET | `/cash-registers` | Кассы (с расчётным остатком и открытой сменой) | `finance.payment.read` | — | — | FIN-024 |
| F38 | POST | `/cash-registers` | Создать кассу | `finance.settings.manage` | — | ○ | FIN-024 |
| F39 | PATCH | `/cash-registers/{id}` | Изменить | `finance.settings.manage` | — | — | FIN-024 |
| F40 | POST | `/cash-registers/{id}/archive` | Архивировать | `finance.settings.manage` | — | — | FIN-024 |
| F41 | GET | `/cash-shifts` | Реестр смен | `finance.cash_shift.manage` или `finance.reports.read` | — | — | FIN-026 |
| F42 | GET | `/cash-shifts/{id}` | Смена со сводкой движения | то же | — | — | FIN-028 |
| F43 | POST | `/cash-shifts/open` | Открыть смену | `finance.cash_shift.manage` | — | ✔ | FIN-026 |
| F44 | POST | `/cash-shifts/{id}/close` | Закрыть с пересчётом | `finance.cash_shift.manage` | — | ✔ | FIN-028 |
| F45 | GET | `/cash-shifts/{id}/report` | Отчёт смены PDF/XLSX (`?format=`) | то же | — | — | FIN-028, REP-003 |
| F46 | GET | `/cash-transactions` | Кассовые операции | `finance.cash_shift.manage` / `finance.reports.read` | — | — | FIN-027 |
| F47 | POST | `/cash-transactions` | Внесение, изъятие, инкассация | `finance.cash_shift.manage` | — | ✔ | FIN-027 |
| F48 | POST | `/cash-transactions/{id}/reverse` | Сторно операции | `finance.cash_shift.manage` | — | ✔ | FIN-027 |
| F49 | POST | `/cash-transfers` | Перемещение между кассами (пара операций) | `finance.cash_shift.manage` | — | ✔ | FIN-027 |
| F50 | GET | `/expenses` | Расходы | `finance.expense.manage` / `finance.reports.read` | — | — | FIN-029 |
| F51 | POST | `/expenses` | Создать расход (в т. ч. из кассы, лаборатории) | `finance.expense.manage` | — | ✔ | FIN-029, LAB-005 |
| F52 | GET | `/expenses/{id}` | Расход | то же | — | — | FIN-029 |
| F53 | POST | `/expenses/{id}/cancel` | Отменить (сторно кассы) | `finance.expense.manage` | — | ✔ | FIN-029 |
| F54 | GET | `/expense-categories` | Дерево категорий | `finance.expense.manage` | — | — | FIN-029 |
| F55 | POST | `/expense-categories` | Создать | `finance.settings.manage` | — | ○ | FIN-029 |
| F56 | PATCH | `/expense-categories/{id}` | Изменить | `finance.settings.manage` | — | — | FIN-029 |
| F57 | POST | `/expense-categories/{id}/archive` | Архивировать | `finance.settings.manage` | — | — | FIN-029 |
| F58 | GET | `/payment-methods` | Способы оплаты | любое `finance.*` | — | — | FIN-025 |
| F59 | POST | `/payment-methods` | Создать | `finance.settings.manage` | — | ○ | FIN-025 |
| F60 | PATCH | `/payment-methods/{id}` | Изменить | `finance.settings.manage` | — | — | FIN-025 |
| F61 | POST | `/payment-methods/{id}/archive` | Архивировать | `finance.settings.manage` | — | — | FIN-025 |
| F62 | GET | `/discount-programs` | Скидочные программы | `finance.discount.apply` | — | — | FIN-030 |
| F63 | POST | `/discount-programs` | Создать | `finance.settings.manage` | — | ○ | FIN-030 |
| F64 | PATCH | `/discount-programs/{id}` | Изменить | `finance.settings.manage` | — | — | FIN-030 |
| F65 | POST | `/discount-programs/{id}/archive` | Архивировать | `finance.settings.manage` | — | — | FIN-030 |
| F66 | GET | `/fiscal-receipts` | Реестр чеков (`?status=failed`) | `finance.payment.read` | `fiscal` | — | FIN-032 |
| F67 | GET | `/fiscal-receipts/{id}` | Чек (запрос/ответ провайдера без секретов) | `finance.payment.read` | `fiscal` | — | FIN-032 |
| F68 | POST | `/fiscal-receipts/{id}/retry` | Повторить отправку | `finance.payment.create` | `fiscal` | ✔ | FIN-032 |
| F69 | GET | `/finance/signals` | Финансовые сигналы владельцу | `dashboard.owner.read` | — | — | FIN-033 |

### 1.3. INT — платежи, ККМ, телефония, вебхуки

| # | Метод | Путь | Назначение | Право | Feature | Idem. | PRD |
|---|---|---|---|---|---|---|---|
| I1 | POST | `/payments/intents` | Интент Kaspi QR / ссылка на оплату | `finance.payment.create` (+ `comms.message.send` для ссылки) | `kaspi_pay` | ✔ | INT-102, INT-103 |
| I2 | GET | `/payments/intents/{id}` | Статус интента | `finance.payment.read` | `kaspi_pay` | — | INT-102 |
| I3 | POST | `/payments/intents/{id}/cancel` | Отменить интент | `finance.payment.create` | `kaspi_pay` | ✔ | INT-102 |
| I4 | POST | `/refunds/{id}/provider-refund` | Возврат через Kaspi Pay API | `finance.refund.create` | `kaspi_pay` | ✔ | INT-106 |
| I5 | POST | `/provider-statements` | Загрузить/запросить реестр провайдера | `finance.reports.read` + `finance.payment.read` | `kaspi_pay` или — (CSV) | ✔ | INT-104 |
| I6 | GET | `/provider-statements` | Реестры | то же | — | — | INT-104 |
| I7 | GET | `/provider-statements/{id}/lines` | Строки сверки (`?match_status=`) | то же | — | — | INT-104 |
| I8 | POST | `/provider-statements/{id}/lines/{line_id}/resolve` | Создать оплату / отметить проверено | то же + `finance.payment.create` | — | ✔ | INT-104 |
| I9 | GET | `/fiscal-devices` | Облачные ККМ | `finance.settings.manage` | `fiscal` | — | INT-105 |
| I10 | POST | `/fiscal-devices` | Привязать ККМ к кассе | `finance.settings.manage` + `org.integrations.manage` | `fiscal` | ○ | INT-105 |
| I11 | PATCH | `/fiscal-devices/{id}` | Изменить | то же | `fiscal` | — | INT-105 |
| I12 | POST | `/fiscal-devices/{id}/test` | Проверка связи и состояния смены | то же | `fiscal` | — | INT-105 |
| I13 | GET | `/call-logs` | Журнал звонков | `crm.lead.read` или `patients.patient.read` | `telephony` | — | INT-107 |
| I14 | POST | `/calls` | Звонок из карточки (click-to-call) | `crm.lead.manage` или `patients.patient.read` | `telephony` | ✔ | INT-109 |
| I15 | POST | `/hooks/kaspi_pay/{connection_id}` | Вебхук статуса оплаты/возврата Kaspi | подпись провайдера | — | по `event_id` | INT-102, INT-106 |
| I16 | POST | `/hooks/{fiscal_provider}/{connection_id}` | Вебхук ККМ (`webkassa`, `rekassa`): статус чека/смены | подпись/секрет | — | по `event_id` | INT-105 |
| I17 | POST | `/hooks/{pbx_provider}/{connection_id}` | Вебхук телефонии (`binotel`, `zadarma`, `sipuni`, `generic_pbx`) | подпись/секрет | — | по `provider_call_id` | INT-107, INT-108 |
| I18 | POST | `/hooks/lead_form/{connection_id}` | Заявка с сайта/лид-формы | HMAC-секрет | — | по `external_ref` | CRM-006 |

### 1.4. INV — склад (feature `inventory` у всех endpoint)

| # | Метод | Путь | Назначение | Право | Idem. | PRD |
|---|---|---|---|---|---|---|
| V1 | GET | `/inventory-items` | Номенклатура (`?q=`, `?category_id=`, `?barcode=`) | `inventory.item.read` | — | INV-001 |
| V2 | POST | `/inventory-items` | Создать позицию | `inventory.item.manage` | ○ | INV-001, INV-002 |
| V3 | GET | `/inventory-items/{id}` | Позиция: единицы, настройки складов, средняя цена | `inventory.item.read` | — | INV-001 |
| V4 | PATCH | `/inventory-items/{id}` | Изменить | `inventory.item.manage` | — | INV-001 |
| V5 | POST | `/inventory-items/{id}/archive` | Архивировать (остаток 0) | `inventory.item.manage` | — | INV-001 |
| V6 | GET / POST | `/inventory-categories` | Категории | read / `inventory.item.manage` | ○ | INV-001 |
| V7 | GET / POST | `/units` | Единицы (глобальные + свои, DMP-33) | read / `inventory.item.manage` | ○ | INV-002 |
| V8 | GET / PUT | `/services/{id}/material-norms` | Нормы списания на услугу | read / `inventory.item.manage` | — | INV-004 |
| V9 | GET | `/warehouses` | Склады | `inventory.item.read` | — | INV-003 |
| V10 | POST | `/warehouses` | Создать склад кабинета/врача | `inventory.item.manage` | ○ | INV-003 |
| V11 | PATCH | `/warehouses/{id}` | Изменить | `inventory.item.manage` | — | INV-003 |
| V12 | POST | `/warehouses/{id}/archive` | Архивировать (остаток 0) | `inventory.item.manage` | — | INV-003 |
| V13 | GET | `/warehouses/{id}/item-settings` / PUT `…/{item_id}` | Мин. остаток, заказ | `inventory.item.manage` | — | INV-013 |
| V14 | GET | `/stock-balances` | Остатки по складам/партиям | `inventory.item.read` | — | INV-017 |
| V15 | GET | `/stock-movements` | Журнал движений | `inventory.item.read` | — | INV-017 |
| V16 | POST | `/stock-movements` | Ручное списание (брак, просрочка, хознужды) | `inventory.movement.create` | ✔ | INV-010 |
| V17 | POST | `/stock-movements/{id}/reverse` | Сторно движения | `inventory.movement.create` | ✔ | INV-009, INV-010 |
| V18 | GET / PUT | `/procedures/{id}/material-usage` | Фактический расход по процедуре (окно 24 ч) | `inventory.movement.create` (D, S — own) | ✔ (PUT) | INV-009 |
| V19 | GET | `/stock-receipts` | Приходы | `inventory.item.read` | — | INV-005 |
| V20 | POST | `/stock-receipts` | Приход без заказа | `inventory.movement.create` | ✔ | INV-005 |
| V21 | POST | `/stock-receipts/{id}/reverse` | Сторно прихода | `inventory.movement.create` | ✔ | INV-005 |
| V22 | GET | `/purchase-orders` | Заказы поставщикам | `inventory.purchase.manage` | — | INV-006 |
| V23 | POST | `/purchase-orders` | Создать (в т. ч. из «нужно заказать») | `inventory.purchase.manage` | ○ | INV-006, INV-013 |
| V24 | GET / PATCH | `/purchase-orders/{id}` | Заказ / изменить черновик | `inventory.purchase.manage` | — | INV-006 |
| V25 | POST | `/purchase-orders/{id}/send` | Отправить поставщику (`draft → sent`) | `inventory.purchase.manage` | ✔ | INV-006 |
| V26 | POST | `/purchase-orders/{id}/receive` | Приёмка (полная/частичная) | `inventory.movement.create` | ✔ | INV-006 |
| V27 | POST | `/purchase-orders/{id}/cancel` | Отменить | `inventory.purchase.manage` | ✔ | INV-006 |
| V28 | GET / POST | `/suppliers` | Поставщики | `inventory.purchase.manage` | ○ | INV-007 |
| V29 | PATCH / POST archive | `/suppliers/{id}`, `/suppliers/{id}/archive` | Изменить / архивировать | `inventory.purchase.manage` | — | INV-007 |
| V30 | GET | `/stock-transfers` | Перемещения | `inventory.item.read` | — | INV-011 |
| V31 | POST | `/stock-transfers` | Создать (черновик) | `inventory.movement.create` | ○ | INV-011 |
| V32 | POST | `/stock-transfers/{id}/send` | Отправить (`draft → in_transit`) | `inventory.movement.create` | ✔ | INV-011 |
| V33 | POST | `/stock-transfers/{id}/receive` | Принять (`in_transit → received`) | `inventory.movement.create` (склад-получатель) | ✔ | INV-011 |
| V34 | POST | `/stock-transfers/{id}/cancel` | Отменить | `inventory.movement.create` | ✔ | INV-011 |
| V35 | GET / POST | `/inventory-counts` | Инвентаризации / начать | `inventory.count.manage` | ○ | INV-012 |
| V36 | GET | `/inventory-counts/{id}` | Инвентаризация со строками | `inventory.count.manage` | — | INV-012 |
| V37 | PUT | `/inventory-counts/{id}/items` | Ввести фактические количества (пакетом) | `inventory.count.manage` | — | INV-012 |
| V38 | POST | `/inventory-counts/{id}/complete` | Завершить → корректировки | `inventory.count.manage` | ✔ | INV-012 |
| V39 | POST | `/inventory-counts/{id}/cancel` | Отменить | `inventory.count.manage` | ✔ | INV-012 |
| V40 | GET | `/stock-alerts` | Ниже минимума, истекающие, просроченные, «нужно заказать» | `inventory.item.read` | — | INV-013, INV-014 |

### 1.5. CRM — лиды, воронки, задачи, recall

| # | Метод | Путь | Назначение | Право | Feature | Idem. | PRD |
|---|---|---|---|---|---|---|---|
| C1 | GET | `/leads` | Лиды (список/канбан `?view=board&pipeline_id=`) | `crm.lead.read` | `crm` | — | CRM-008 |
| C2 | POST | `/leads` | Создать лид (дедупликация) | `crm.lead.manage` | `crm` | ✔ | CRM-006, CRM-007 |
| C3 | GET / PATCH | `/leads/{id}` | Лид / изменить поля | `crm.lead.read` / `.manage` | `crm` | — | CRM-006 |
| C4 | POST | `/leads/{id}/move` | Перевести на этап | `crm.lead.manage` | `crm` | ○ | CRM-008 |
| C5 | POST | `/leads/{id}/win` | Выигран (запись/пациент) | `crm.lead.manage` | `crm` | ✔ | CRM-010 |
| C6 | POST | `/leads/{id}/lose` | Потерян (причина) | `crm.lead.manage` | `crm` | ○ | CRM-011 |
| C7 | POST | `/leads/{id}/reopen` | Переоткрыть | `crm.lead.manage` | `crm` | ○ | CRM-011 |
| C8 | POST | `/leads/{id}/link-patient` | Сопоставить/создать пациента | `crm.lead.manage` + `patients.patient.create` | `crm` | ✔ | CRM-007 |
| C9 | GET | `/leads/{id}/history` | Этапы, звонки, сообщения, задачи | `crm.lead.read` | `crm` | — | CRM-008 |
| C10 | GET / POST | `/pipelines` | Воронки | `crm.lead.read` / `crm.pipeline.manage` | `crm` | ○ | CRM-004 |
| C11 | PATCH / POST archive | `/pipelines/{id}`, `/pipelines/{id}/archive` | Изменить / архивировать | `crm.pipeline.manage` | `crm` | — | CRM-004 |
| C12 | POST / PATCH | `/pipelines/{id}/stages`, `/pipelines/{id}/stages/{stage_id}` | Этапы (`sla_minutes`, `auto_event`) | `crm.pipeline.manage` | `crm` | — | CRM-004, CRM-009, CRM-012 |
| C13 | PUT | `/pipelines/{id}/stages/order` | Порядок этапов | `crm.pipeline.manage` | `crm` | — | CRM-004 |
| C14 | GET / POST / PATCH | `/lead-sources`, `/lost-reasons` | Справочники | `crm.pipeline.manage` | `crm` | — | CRM-005 |
| C15 | GET | `/tasks` | Задачи (`?assignee=me&status=open&due=overdue`) | `tasks.task.read` | `tasks` | — | CRM-001 |
| C16 | POST | `/tasks` | Создать задачу | `tasks.task.manage` (себе — `tasks.task.read`) | `tasks` | ○ | CRM-001 |
| C17 | GET / PATCH | `/tasks/{id}` | Задача / изменить (срок, исполнитель) | `tasks.task.read` / `.manage` | `tasks` | — | CRM-001 |
| C18 | POST | `/tasks/{id}/complete` | Выполнить с результатом | исполнитель или `tasks.task.manage` | `tasks` | ○ | CRM-002 |
| C19 | POST | `/tasks/{id}/cancel` | Отменить | `tasks.task.manage` | `tasks` | ○ | CRM-002 |
| C20 | GET | `/recalls` | Recall-список (`?due_from=&due_to=&status=`) | `recalls.recall.manage` | `crm` (ручной — без) | — | CRM-014 |
| C21 | POST | `/recalls` | Создать вручную | `recalls.recall.manage` | — | ○ | CRM-013 |
| C22 | PATCH | `/recalls/{id}` | Изменить дату/тип/заметку | `recalls.recall.manage` | — | — | CRM-013 |
| C23 | POST | `/recalls/{id}/contact` | Отметить контакт (результат) | `recalls.recall.manage` | — | ○ | CRM-014 |
| C24 | POST | `/recalls/{id}/book` | Связать с записью (`booked`) | `recalls.recall.manage` | — | ○ | CRM-014 |
| C25 | POST | `/recalls/{id}/decline` | Отказ (`declined`) / `cancel` | `recalls.recall.manage` | — | ○ | CRM-014 |
| C26 | POST | `/recalls/campaigns` | Массовая рассылка/задачи по выборке recall | `recalls.recall.manage` + `comms.campaign.send` | `crm` | ✔ | CRM-014 |
| C27 | GET | `/crm/repeat-sales` | Пациенты для повторных продаж (сегменты) | `crm.lead.read` | `crm` | — | CRM-015 |

### 1.6. REP — отчёты

Все отчёты: `GET`, общие параметры §6.1, формат `?format=json|xlsx` (XLSX > 10 000 строк → `202` и фоновая выгрузка). Feature: базовые — без; помеченные «adv» — `reports_advanced`.

| # | Путь | Отчёт | Право | Feature | PRD |
|---|---|---|---|---|---|
| R1 | `/reports/catalog` | Доступные пользователю отчёты и свежесть данных | любое `reports.*` | — | REP-001 |
| R2 | `/reports/revenue` | Выручка начисленная/по услугам, поступления, возвраты, комиссии (M01–M07) | `reports.financial.read` | — | REP-002 |
| R3 | `/reports/cash` | Кассовый отчёт за день/период | `reports.financial.read` или `finance.cash_shift.manage` (свой филиал) | — | REP-003 |
| R4 | `/reports/expenses` | Расходы по категориям | `reports.financial.read` | — | REP-004 |
| R5 | `/reports/pnl` | Управленческий P&L (M01–M18) | `reports.financial.read` | adv | REP-005 |
| R6 | `/reports/cash-flow` | Движение денег | `reports.financial.read` | adv | REP-005 |
| R7 | `/reports/average-check` | Средний чек (M08, M09) | `reports.financial.read` | — | REP-006 |
| R8 | `/reports/patients` | Новые, повторные, удержание (M19–M21) | `reports.operational.read` | — | REP-007 |
| R9 | `/reports/utilization` | Загрузка врачей и кресел (M22–M24, M34) | `reports.operational.read` (D own) | — | REP-008 |
| R10 | `/reports/attendance` | Отмены, неявки, опоздания (M25–M27) | `reports.operational.read` | — | REP-009 |
| R11 | `/reports/treatment-plan-conversion` | Конверсия планов (M28–M30) | `reports.operational.read` (D own) | — | REP-010 |
| R12 | `/reports/staff-performance` | Эффективность врачей и администраторов | `reports.operational.read` (D own), деньги — `reports.financial.read` | adv | REP-011 |
| R13 | `/reports/receivables` | Дебиторка aging, DSO (M31, M32) | `reports.financial.read` | — | REP-012 |
| R14 | `/reports/uninvoiced-procedures` | Услуги без счёта (M33) | `finance.invoice.create` или `reports.financial.read` | — | REP-013 |
| R15 | `/reports/inventory` | Остатки, движение, расход vs норма, сроки, потери (M37, M38) | `inventory.item.read` (+ стоимость — `reports.financial.read`) | `inventory` | REP-014 |
| R16 | `/reports/branches` | Сравнение филиалов | `reports.financial.read` (org) | adv | REP-015 |
| R17 | `/reports/sources` | Источники и CRM-конверсия (M35, M36), ROMI | `reports.operational.read` | `crm` | REP-016 |
| R18 | `/reports/labs` | Лаборатории: сроки, переделки, стоимость | `labs.lab.manage` или `reports.operational.read` | `labs` | LAB-008 |
| R19 | `/reports/payroll` | ФОТ, доля ФОТ, начисления по видам | `reports.financial.read` + `payroll.accrual.read` | `payroll` | EMP-111 |
| R20 | `/reports/service-margin` | Маржа услуг (выручка − лаборатория − материалы) | `reports.financial.read` | adv | LAB-007 |
| R21 | `/reports/{code}/drilldown` | Документы, из которых сложилась цифра (`?metric=M03&date=…`) | как у отчёта | как у отчёта | REP-BR-02 |
| R22 | `POST /reports/{code}/exports` | Фоновая выгрузка XLSX → `data_exports` | `reports.export` | как у отчёта | REP-017 |
| R23 | `GET /exports/{id}` | Статус и ссылка на файл (24 ч) | автор выгрузки | — | REP-BR-07 |
| R24 | `GET / PUT /reports/digest-settings` | Дайджест владельцу: время, каналы | `dashboard.owner.read` | — | REP-017 |
| R25 | `POST /reports/recalculate` | Пересчёт агрегатов за период (≤ 1/ч) | O | — | REP-018 |

### 1.7. LAB — лаборатории (feature `labs`)

| # | Метод | Путь | Назначение | Право | Idem. | PRD |
|---|---|---|---|---|---|---|
| L1 | GET | `/labs` | Лаборатории | `labs.order.manage` или `labs.lab.manage` | — | LAB-001 |
| L2 | POST | `/labs` | Создать | `labs.lab.manage` | ○ | LAB-001 |
| L3 | GET / PATCH | `/labs/{id}` | Лаборатория / изменить | `labs.lab.manage` | — | LAB-001 |
| L4 | POST | `/labs/{id}/archive` | Архивировать | `labs.lab.manage` | — | LAB-001 |
| L5 | GET / PUT | `/labs/{id}/price-items` | Прайс лаборатории | read / `labs.lab.manage` | — | LAB-001 |
| L6 | GET | `/labs/{id}/settlement` | Взаиморасчёты / акт сверки (`?date_from&date_to&format=json\|xlsx\|pdf`) | `labs.lab.manage` или `finance.expense.manage` | — | LAB-005 |
| L7 | GET | `/lab-orders` | Реестр нарядов (`?overdue=true`) | `labs.order.manage` | — | LAB-006 |
| L8 | POST | `/lab-orders` | Создать наряд (черновик) | `labs.order.manage` | ○ | LAB-002 |
| L9 | GET / PATCH | `/lab-orders/{id}` | Наряд / изменить черновик (цвет, материал, сроки) | `labs.order.manage` | — | LAB-002 |
| L10 | POST / PATCH / DELETE | `/lab-orders/{id}/items[/{item_id}]` | Строки наряда (до `received`; после — корректировочные) | `labs.order.manage` | ○ | LAB-002, LAB-BR-07 |
| L11 | POST | `/lab-orders/{id}/send` | `draft → sent` | `labs.order.manage` | ✔ | LAB-003 |
| L12 | POST | `/lab-orders/{id}/status` | `in_work` / `ready` (со слов лаборатории) | `labs.order.manage` | ○ | LAB-003 |
| L13 | POST | `/lab-orders/{id}/receive` | Принять в клинике → обязательство | `labs.order.manage` | ✔ | LAB-003 |
| L14 | POST | `/lab-orders/{id}/fit` | Примерка/фиксация | `labs.order.manage` | ○ | LAB-003 |
| L15 | POST | `/lab-orders/{id}/remake` | Переделка | `labs.order.manage` | ✔ | LAB-004 |
| L16 | POST | `/lab-orders/{id}/cancel` | Отмена (с `cancellation_fee`) | `labs.order.manage` | ✔ | LAB-004 |
| L17 | GET | `/lab-orders/{id}/pdf` | Печатная форма наряда | `labs.order.manage` | — | LAB-003 |
| L18 | GET | `/lab-orders/{id}/events` | История статусов | `labs.order.manage` | — | LAB-003 |

### 1.8. EMP — зарплата (feature `payroll`)

| # | Метод | Путь | Назначение | Право | Idem. | PRD |
|---|---|---|---|---|---|---|
| P1 | GET / POST | `/payroll/schemes` | Схемы | `payroll.scheme.manage` | ○ | EMP-101 |
| P2 | GET / PATCH | `/payroll/schemes/{id}` | Схема / изменить (новая версия при начислениях) | `payroll.scheme.manage` | — | EMP-101 |
| P3 | POST | `/payroll/schemes/{id}/archive` | Архивировать | `payroll.scheme.manage` | — | EMP-101 |
| P4 | GET / PUT | `/payroll/schemes/{id}/rules` | Ставки по категориям/услугам | `payroll.scheme.manage` | — | EMP-102 |
| P5 | POST | `/payroll/schemes/preview` | Предпросмотр расчёта по параметрам | `payroll.scheme.manage` | — | EMP-101 |
| P6 | GET / POST | `/payroll/assignments` | Назначения схем | `payroll.scheme.manage` | ○ | EMP-103 |
| P7 | POST | `/payroll/assignments/{id}/close` | Закрыть назначение датой | `payroll.scheme.manage` | ○ | EMP-103 |
| P8 | GET / POST | `/payroll/periods` | Периоды | `payroll.accrual.read` / `payroll.period.manage` | ○ | EMP-108 |
| P9 | GET | `/payroll/periods/{id}` | Период: итоги по сотрудникам, предупреждения | `payroll.accrual.read` (D, S own — только своя строка) | — | EMP-108 |
| P10 | POST | `/payroll/periods/{id}/calculate` | Рассчитать (асинхронно) | `payroll.period.manage` | ✔ | EMP-108 |
| P11 | POST | `/payroll/periods/{id}/reopen` | `calculated → open` | `payroll.period.manage` | ✔ | EMP-108 |
| P12 | POST | `/payroll/periods/{id}/approve` | Утвердить (SoD) | `payroll.period.manage` | ✔ | EMP-108 |
| P13 | GET | `/payroll/periods/{id}/payslips/{employee_id}` | Расчётный лист (`?format=json\|pdf`) | `payroll.accrual.read` | — | EMP-109 |
| P14 | GET | `/payroll/accruals` | Начисления (`?period_id&employee_id&kind&source_type`) | `payroll.accrual.read` | — | EMP-104, EMP-109 |
| P15 | POST | `/payroll/accruals` | Премия/штраф/ручная корректировка | `payroll.period.manage` | ✔ | EMP-107 |
| P16 | POST | `/payroll/accruals/{id}/reverse` | Сторно ручного начисления | `payroll.period.manage` | ✔ | EMP-107 |
| P17 | POST | `/payroll/accruals/backfill` | Доначислить за период (после назначения схемы задним числом) | `payroll.period.manage` | ✔ | EMP-104 |
| P18 | GET / POST | `/payroll/payouts` | Выплаты (аванс, расчёт) | `payroll.period.manage` (чтение своих — `payroll.accrual.read` own) | ✔ | EMP-108 |
| P19 | POST | `/payroll/payouts/{id}/reverse` | Сторно выплаты | `payroll.period.manage` | ✔ | EMP-108 |
| P20 | GET | `/me/payroll` | «Мой заработок»: текущий период, прогноз | `payroll.accrual.read` (own) | — | EMP-109 |

**Итого:** FIN — 69, INT — 18, INV — 40, CRM — 27, REP — 25, LAB — 18, EMP — 20; **217 строк каталога** (строки вида «GET / POST» объединяют 2–3 метода одного ресурса; всего ≈ 245 операций HTTP).

## 2. FIN — подробности

### 2.1. Объект `Invoice`

```json
{
  "id": "0193f1a0-2c4d-7e8f-9a0b-1c2d3e4f5a6b",
  "number": "А-000201",
  "branch_id": "0193e000-…",
  "patient": { "id": "0193f0c2-…", "card_number": "000512", "display_name": "Ахметова А. Б." },
  "payer_type": "patient",
  "payer_relation_id": null,
  "appointment_id": "0193f19e-…",
  "treatment_plan_id": null,
  "doctor": { "id": "0193e111-…", "display_name": "Иванов А. С." },
  "status": "partially_paid",
  "issued_at": "2027-03-05T06:12:44Z",
  "due_date": "2027-03-05",
  "subtotal": "175000.00", "discount_total": "15000.00", "total": "160000.00",
  "paid_total": "120000.00", "refunded_total": "10000.00", "written_off_total": "0.00",
  "balance_due": "50000.00",
  "currency": "KZT",
  "cancels_invoice_id": null,
  "cancelled_reason": null,
  "is_opening_balance": false,
  "items": [
    {
      "id": "0193f1a1-…",
      "performed_procedure_id": "0193f19f-…",
      "treatment_plan_item_id": null,
      "service_id": "0193d001-…",
      "inventory_item_id": null,
      "description": "Коронка цирконий",
      "tooth": 36,
      "quantity": "1.00",
      "unit_price": "150000.00",
      "discount_amount": "15000.00",
      "discount_program_id": null,
      "discount_approved_by": { "id": "0193e222-…", "display_name": "Сапарова Г. К." },
      "total": "135000.00",
      "doctor_id": "0193e111-…",
      "vat_rate": null,
      "sort": 1
    }
  ],
  "allocations": [
    { "id": "…", "payment_id": "…", "payment_number": "П-000611", "amount": "50000.00", "reverses_allocation_id": null, "created_at": "2027-03-05T06:12:45Z" }
  ],
  "version": 4,
  "created_at": "2027-03-05T06:05:10Z",
  "updated_at": "2027-03-25T09:40:02Z"
}
```

`items` и `allocations` возвращаются в `GET /invoices/{id}`; в списке — только шапка (`?expand=items`).

### 2.2. F1 `GET /invoices`

Параметры: `status` (мн.), `patient_id`, `branch_id`, `doctor_id`, `issued_from`, `issued_to`, `due_before`, `overdue=true`, `has_balance=true`, `treatment_plan_id`, `q` (номер, ФИО), `sort` (`-issued_at` по умолчанию, `number`, `balance_due`, `total`), `include_totals`.

```json
{ "data": [ { "id": "…", "number": "А-000201", "status": "partially_paid", "total": "160000.00", "balance_due": "50000.00", "patient": { "…": "…" }, "issued_at": "2027-03-05T06:12:44Z", "version": 4 } ],
  "page": { "next_cursor": "eyJ…", "has_more": false, "limit": 50 },
  "meta": { "totals": { "total": "160000.00", "paid_total": "120000.00", "balance_due": "50000.00", "count": 1 } } }
```

### 2.3. F2 `POST /invoices` — черновик

```json
// Request — из выполненных услуг
{ "patient_id": "0193f0c2-…", "branch_id": "0193e000-…", "source": "procedures",
  "performed_procedure_ids": ["0193f19f-…", "0193f1a0-…"], "appointment_id": "0193f19e-…" }

// Request — из плана лечения (этап или выбранные позиции)
{ "patient_id": "…", "branch_id": "…", "source": "treatment_plan",
  "treatment_plan_id": "…", "treatment_plan_item_ids": ["…"] }

// Request — пустой (товары, произвольные позиции)
{ "patient_id": "…", "branch_id": "…", "source": "manual" }
```

**201** — `Invoice` в `draft` (номер присваивается при создании из `number_sequences('invoice')`, DMP-35). Цена и скидка строк — из процедуры (`performed_procedures.unit_price/discount_amount`) или из позиции плана.

| Ошибка | Когда |
|---|---|
| 422 `PROCEDURE_ALREADY_INVOICED` | `details.procedure_ids`, `details.invoice_numbers` |
| 422 `PROCEDURE_VOIDED` | процедура `voided` |
| 422 `PATIENT_MISMATCH` | процедура/план другого пациента |
| 422 `BRANCH_MISMATCH` | процедура другого филиала |
| 403 `FORBIDDEN` | врач без `doctors_create_invoices` или чужие процедуры (scope own) |

Аудит: `invoice.created`.

### 2.4. F4–F8 — редактирование черновика

```json
// PATCH /invoices/{id}  (If-Match: "v3")
{ "due_date": "2027-03-15", "payer_type": "relative", "payer_relation_id": "…", "comment": "Оплата мамой" }

// POST /invoices/{id}/items
{ "items": [
  { "service_id": "…", "quantity": "1.00", "unit_price": "25000.00", "tooth": null },
  { "inventory_item_id": "…", "quantity": "2.00", "warehouse_id": "…" },
  { "description": "Консультация вне прайса", "quantity": "1.00", "unit_price": "5000.00" } ] }

// PATCH /invoices/{id}/items/{item_id}  (If-Match: "v4" — версия счёта)
{ "discount_amount": "15000.00", "discount_program_id": null, "discount_reason": "Постоянный пациент" }
```

**200** — `Invoice` с пересчитанными итогами (FIN-005: `total = Σ round_half_up(unit_price × quantity − discount_amount, 2)`). Строка с `performed_procedure_id` не позволяет менять `unit_price` (только скидку) → `422 VALIDATION_ERROR` (`unit_price: locked_by_procedure`).

| Ошибка | Когда |
|---|---|
| 409 `STATE_CONFLICT` | счёт не `draft` |
| 422 `DISCOUNT_EXCEEDS_LINE` | скидка > `unit_price × quantity` |
| 200 + `items[].discount_status = "approval_required"` | скидка выше `discount_limits[role]` — сохраняется, но счёт нельзя провести до одобрения (F9) |
| 422 `UNIT_CONVERSION_MISSING` | товар в единице без коэффициента |

`DELETE /invoices/{id}` → **204**; только `draft`, иначе `409 STATE_CONFLICT`. Аудит: `invoice.updated` (diff строк), `invoice.discount_applied`, `invoice.deleted`.

### 2.5. F9 `POST /invoices/{id}/discount-approvals`

```json
{ "item_ids": ["…"], "comment": "Согласовано с владельцем" }
```
**200** — `Invoice`; у строк `discount_approved_by` = текущий пользователь. Ошибки: `422 SOD_VIOLATION` (одобряет автор скидки), `403 FORBIDDEN` (`details.limit_percent` одобряющего < скидки). Аудит: `invoice.discount_approved`.

### 2.6. F10 `POST /invoices/{id}/issue`

Заголовки: `Idempotency-Key` ✔, `If-Match` ✔. Тело: `{ "due_date": "2027-03-05" }` (опционально).

**200** — `Invoice` в `issued`, плюс `"patient_balance": { "balance": "8158.02", "debt": "28158.02", "deposit": "20000.00" }`.

| Ошибка | Когда |
|---|---|
| 409 `STATE_CONFLICT` | не `draft` |
| 422 `INVOICE_EMPTY` | нет строк |
| 422 `DISCOUNT_APPROVAL_REQUIRED` | `details.item_ids` |
| 422 `PROCEDURE_VOIDED` | процедура аннулирована после создания черновика |
| 422 `CURRENCY_MISMATCH` | валюта ≠ валюте организации |

Побочные эффекты (одна транзакция): `patient_ledger_entries (invoice_issued, +total)`, `patient_balances`, `performed_procedures.invoice_item_id`, outbox `invoice.issued`. Аудит: `invoice.issued`.

### 2.7. F11 `POST /invoices/{id}/cancel`

```json
{ "reason": "Дубль счёта А-000199" }
```
**200** — `Invoice` (`cancelled`). Ошибки: `422 INVOICE_HAS_PAYMENTS` (`details.net_paid`), `409 STATE_CONFLICT` (`draft`, `cancelled`). Журнал: `invoice_cancelled −total`. Аудит: `invoice.cancelled` (`is_sensitive`).

### 2.8. F12 `POST /invoices/{id}/correct`

```json
{ "reason": "Отказ от части работ",
  "items": [
    { "source_item_id": "0193f1a1-…", "quantity": "1.00", "unit_price": "150000.00", "discount_amount": "23000.00" },
    { "source_item_id": "0193f1a2-…", "remove": true } ],
  "after_correction": "keep_deposit" }
```
`after_correction`: `keep_deposit` | `refund` (тогда в ответе — черновик возврата, проходит одобрение как F23).

**201**
```json
{ "cancelled_invoice": { "id": "…", "number": "А-000201", "status": "cancelled" },
  "new_invoice": { "id": "…", "number": "А-000233", "status": "partially_paid", "total": "127000.00", "balance_due": "17000.00", "cancels_invoice_id": "…" },
  "allocation_reversals": [ { "id": "…", "payment_id": "…", "amount": "-110000.00" } ],
  "allocations": [ { "id": "…", "payment_id": "…", "invoice_id": "…", "amount": "110000.00" } ],
  "patient_balance": { "balance": "17000.00", "debt": "17000.00", "deposit": "0.00" },
  "refund": null }
```
Пример: исходный счёт 160 000, чистая оплата 110 000 (120 000 − возврат 10 000); корректировка до 127 000 → сторно распределений −110 000, повторное распределение 110 000 на новый счёт, долг 17 000.

Ошибки: `409 STATE_CONFLICT` (есть возврат `pending_approval`, `details.refund_number`), `422 VALIDATION_ERROR` (итог < 0). Аудит: `invoice.corrected`.

### 2.9. F13–F15

- `GET /invoices/{id}/pdf?form=act&locale=kk` → **200** `application/pdf` (заголовок `Content-Disposition: attachment; filename="A-000201.pdf"`); черновик печатается с водяным знаком «Черновик». Аудит: `document.printed`.
- `POST /invoices/{id}/send` `{ "channel": "whatsapp", "form": "invoice" }` → **202** `{ "message_id": "…", "status": "queued" }`; `422 BUSINESS_RULE_VIOLATION` `NO_CONSENT` (`details.channel`), `CHANNEL_NOT_CONFIGURED` — коды PRD 02-scheduling-patients.
- `GET /patients/{id}/uninvoiced-procedures?branch_id=` → **200** `{ "data": [ { "id": "…", "service": {"id":"…","name_localized":"Пломба"}, "tooth": 26, "performed_at": "…", "doctor_id": "…", "total": "18000.00" } ], "totals": { "total": "18000.00" } }`.

### 2.10. F17 `POST /payments` — checkout (сплит-оплата, депозит, распределение)

Заголовки: `Idempotency-Key` ✔. Все части проводятся в одной транзакции (PRD FIN-010, последовательность — PRD §2.5).

```json
// Request: счёт 160 000,00 (draft → проводится первым шагом), депозит 50 000 + Kaspi QR 70 000 + наличные 45 000 (излишек 5 000 → депозит)
{
  "patient_id": "0193f0c2-…",
  "branch_id": "0193e000-…",
  "invoice_ids": ["0193f1a0-…"],
  "issue_draft_invoices": true,
  "use_deposit": "50000.00",
  "parts": [
    { "payment_method_id": "pm-kaspi-qr", "cash_register_id": "cr-kaspi", "amount": "70000.00", "external_ref": "KP-889911" },
    { "payment_method_id": "pm-cash", "cash_register_id": "cr-cash", "amount": "45000.00", "cash_received": "50000.00" }
  ],
  "allocation_mode": "fifo",
  "allocate_excess_to_other_invoices": false,
  "payer_name": null,
  "treatment_plan_id": null,
  "comment": null
}
```

Поля: `use_deposit` — сумма депозита к зачёту (0 или отсутствует — не использовать); `allocation_mode` — `fifo` (по умолчанию `finance.auto_allocate`) или `manual` (тогда `allocations: [{ "invoice_id": "…", "amount": "…" }]` — суммы по счетам из всех источников); `cash_received` — только для расчёта сдачи, не сохраняется в сумме; `treatment_plan_id` — целевой аванс (DMP-FO-07); оплата без `invoice_ids` = аванс (FIN-011).

**201**

```json
{
  "checkout_id": "0193f2b0-…",
  "payments": [
    { "id": "…", "number": "П-000612", "payment_method_id": "pm-kaspi-qr", "cash_register_id": "cr-kaspi", "cash_shift_id": null,
      "amount": "70000.00", "status": "completed", "paid_at": "2027-03-10T05:00:12Z", "external_ref": "KP-889911",
      "is_deposit": false, "unallocated": "0.00", "fiscal_receipt": { "id": "…", "status": "pending" } },
    { "id": "…", "number": "П-000613", "payment_method_id": "pm-cash", "cash_register_id": "cr-cash", "cash_shift_id": "…",
      "amount": "45000.00", "status": "completed", "is_deposit": true, "unallocated": "5000.00", "change_due": "5000.00",
      "fiscal_receipt": { "id": "…", "status": "pending" } }
  ],
  "allocations": [
    { "id": "…", "payment_id": "…", "payment_number": "П-000590", "source": "deposit", "invoice_id": "0193f1a0-…", "amount": "50000.00" },
    { "id": "…", "payment_id": "…", "payment_number": "П-000612", "source": "new", "invoice_id": "0193f1a0-…", "amount": "70000.00" },
    { "id": "…", "payment_id": "…", "payment_number": "П-000613", "source": "new", "invoice_id": "0193f1a0-…", "amount": "40000.00" }
  ],
  "invoices": [ { "id": "0193f1a0-…", "number": "А-000201", "status": "paid", "paid_total": "160000.00", "balance_due": "0.00", "version": 6 } ],
  "ledger_entries": [
    { "entry_type": "invoice_issued", "amount": "160000.00" },
    { "entry_type": "deposit_applied", "amount": "0.00", "memo_amount": "50000.00" },
    { "entry_type": "payment_received", "amount": "-70000.00" },
    { "entry_type": "payment_received", "amount": "-45000.00" }
  ],
  "patient_balance": { "balance": "-5000.00", "debt": "0.00", "deposit": "5000.00" },
  "fiscal_receipt_ids": ["…"]
}
```

Проверка примера: до операции депозит 50 000 (баланс −50 000); проведение +160 000 → 110 000; оплаты −115 000 → **−5 000** (депозит 5 000). Один фискальный чек на checkout с двумя видами оплаты (mobile 70 000, cash 45 000) — сумма чека 115 000, депозитная часть 50 000 выбита при приёме аванса (открытый вопрос PRD п. 3).

| Ошибка | Когда |
|---|---|
| 422 `SHIFT_REQUIRED` | у наличной кассы нет открытой смены (`details.cash_register_id`) |
| 422 `PAYMENT_METHOD_INACTIVE` | способ/касса архивированы |
| 422 `BRANCH_MISMATCH` | касса другого филиала |
| 422 `EXTERNAL_REF_DUPLICATE` | `details.payment_number` |
| 422 `DEPOSIT_INSUFFICIENT` | `details.deposit` |
| 422 `ALLOCATION_EXCEEDS_BALANCE_DUE` | ручное распределение > долга (`details.invoice_id`, `details.balance_due`) |
| 422 `IIN_REQUIRED_FOR_FISCAL` | фискальная часть, у пациента нет ИИН |
| 422 `CURRENCY_MISMATCH` | валюта кассы ≠ валюте организации |
| 409 `STATE_CONFLICT` | счёт отменён/изменён параллельно |
| 409 `IDEMPOTENCY_KEY_REUSED` / `REQUEST_IN_PROGRESS` | §1.9 |

Аудит: `payment.created` ×N, `payment_allocation.created` ×N, `checkout.completed`. Outbox: `payment.completed` ×N, `payment.allocated` ×N.

### 2.11. F16, F18, F21 — чтение оплат

`GET /payments` — параметры: `patient_id`, `branch_id`, `cash_register_id`, `cash_shift_id`, `payment_method_id`, `status`, `paid_from`, `paid_to`, `is_deposit`, `has_unallocated=true`, `checkout_id`, `q` (номер, `external_ref`), `include_totals`.

`GET /payments/{id}` → **200**

```json
{ "id": "…", "number": "П-000613", "checkout_id": "…", "patient": { "…": "…" }, "branch_id": "…",
  "amount": "45000.00", "currency": "KZT", "payment_method": { "id": "pm-cash", "code": "cash", "name": "Наличные" },
  "cash_register_id": "cr-cash", "cash_shift_id": "…", "status": "completed", "paid_at": "…",
  "payer_name": null, "external_ref": null, "is_deposit": true, "treatment_plan_id": null,
  "allocated": "40000.00", "refunded": "0.00", "unallocated": "5000.00", "refundable": "45000.00",
  "allocations": [ { "id": "…", "invoice_id": "…", "invoice_number": "А-000201", "amount": "40000.00", "reverses_allocation_id": null } ],
  "refunds": [],
  "fiscal_receipt": { "id": "…", "type": "sale", "status": "sent", "fiscal_sign": "1234567890", "ofd_url": "https://…" },
  "created_by": { "id": "…", "display_name": "Сапарова Г. К." }, "version": 1 }
```

`GET /payments/{id}/receipt?format=pdf&width=80` → `application/pdf` (квитанция — не фискальный чек; фискальный — по `ofd_url`).

### 2.12. F19 `POST /payments/{id}/allocate` и F20 reverse

```json
// POST /payments/{id}/allocate   (Idempotency-Key ✔)
{ "allocations": [ { "invoice_id": "0193f1c0-…", "amount": "5000.00" } ] }
```
**200** — `{ "payment": { …, "unallocated": "0.00" }, "allocations": [ … ], "invoices": [ … ], "patient_balance": { … } }`.

```json
// POST /payments/{id}/allocations/{allocation_id}/reverse
{ "amount": "5000.00", "reason": "Ошибочно зачтено не на тот счёт" }
```
**201** — сторно-распределение `{ "id": "…", "amount": "-5000.00", "reverses_allocation_id": "…" }` + пересчитанный счёт.

| Ошибка | Когда |
|---|---|
| 422 `ALLOCATION_EXCEEDS_UNALLOCATED` | `details.unallocated` (в т. ч. при гонке двух кассиров) |
| 422 `ALLOCATION_EXCEEDS_BALANCE_DUE` | `details.balance_due` |
| 422 `ALLOCATION_REVERSAL_EXCEEDS` | `details.reversible` (= распределено − возвращено по счёту) |
| 422 `PATIENT_MISMATCH` | счёт другого пациента |
| 409 `STATE_CONFLICT` | счёт `draft`/`cancelled` или оплата не `completed` |

Аудит: `payment_allocation.created` / `payment_allocation.reversed` (`is_sensitive`).

### 2.13. F22–F27 — возвраты

```json
// POST /refunds   (Idempotency-Key ✔)
{ "payment_id": "…", "payment_number": "П-000612", "source": "new", "invoice_id": "0193f1a0-…", "amount": "10000.00",
  "reason_code": "treatment_cancelled", "reason": "Отказ от гигиены",
  "method_id": "pm-kaspi-qr", "cash_register_id": "cr-kaspi" }
```
`invoice_id = null` — возврат из депозита (≤ `unallocated` оплаты).

**201**
```json
{ "id": "…", "number": "В-000045", "payment_id": "…", "invoice_id": "…", "amount": "10000.00",
  "status": "approved", "approval_required": false, "threshold": "50000.00",
  "reason_code": "treatment_cancelled", "reason": "Отказ от гигиены",
  "method_id": "pm-kaspi-qr", "cash_register_id": "cr-kaspi",
  "approved_by": null, "approved_at": "2027-03-25T09:30:00Z", "completed_at": null,
  "warnings": [ { "code": "INVOICE_DEBT_WILL_INCREASE", "amount": "10000.00" } ], "version": 1 }
```
При `amount > refund_approval_threshold` → `status: "pending_approval"`, `approval_required: true`.

```json
// POST /refunds/{id}/approve   (Idempotency-Key ✔, If-Match ✔)
{ "comment": "Согласовано" }
// POST /refunds/{id}/reject
{ "reason": "Пациент получил услугу полностью" }
// POST /refunds/{id}/complete
{ "cash_register_id": "cr-cash", "external_ref": null }
```

Ответ `complete` — **200**:
```json
{ "refund": { "id": "…", "status": "completed", "completed_at": "…", "cash_shift_id": "…" },
  "cash_transaction": { "id": "…", "direction": "out", "kind": "refund", "amount": "10000.00" },
  "ledger_entry": { "entry_type": "refund_paid", "amount": "10000.00" },
  "invoice": { "id": "…", "status": "partially_paid", "refunded_total": "10000.00", "balance_due": "10000.00" },
  "fiscal_receipt": { "id": "…", "type": "return", "status": "pending" },
  "patient_balance": { "balance": "5000.00", "debt": "10000.00", "deposit": "5000.00" } }
```
Продолжение примера §2.10: счёт А-000201 был оплачен полностью, депозит 5 000; возврат 10 000 по счёту → `balance_due` 10 000, журнал `refund_paid +10000.00`, баланс −5 000 + 10 000 = **5 000** (долг 10 000, депозит 5 000 — их можно зачесть через F19).


| Ошибка | Endpoint | Когда |
|---|---|---|
| 422 `REFUND_EXCEEDS_PAYMENT` | create | `details.refundable` |
| 422 `SOD_VIOLATION` | approve | одобряющий = автор |
| 409 `STATE_CONFLICT` | approve/reject/complete | статус не тот (`details.from`, `details.allowed`) |
| 422 `REFUND_APPROVAL_REQUIRED` | complete | статус `pending_approval` |
| 422 `SHIFT_REQUIRED` / `CASH_INSUFFICIENT` | complete | наличные; `details.expected_cash` |
| 403 `STEP_UP_REQUIRED` | approve | сессия старше 15 мин без повторной аутентификации (`details.methods`) |

Аудит: `refund.created`, `refund.approved`, `refund.rejected`, `refund.completed` (`is_sensitive`). Outbox: `refund.completed`.

### 2.14. F28–F31 — баланс, журнал, финансовая история, должники

`GET /patients/{id}/balance?by_branch=true` → **200**
```json
{ "patient_id": "…", "currency": "KZT", "balance": "-5000.00", "debt": "0.00", "deposit": "5000.00",
  "overdue_debt": "0.00", "oldest_due_date": null,
  "by_branch": [ { "branch_id": "…", "balance": "-5000.00", "debt": "0.00", "deposit": "5000.00" } ],
  "updated_at": "2027-03-10T05:00:12Z" }
```

`GET /patients/{id}/ledger?date_from&date_to&branch_id&entry_type` → **200** (курсорная, `sort=occurred_at`)
```json
{ "opening_balance": "-50000.00",
  "data": [
    { "id": "…", "occurred_at": "2027-03-10T05:00:10Z", "entry_type": "invoice_issued", "amount": "160000.00", "memo_amount": null,
      "source_type": "invoice", "source_id": "…", "source_number": "А-000201", "running_balance": "110000.00", "reverses_entry_id": null, "comment": null },
    { "id": "…", "occurred_at": "2027-03-10T05:00:12Z", "entry_type": "deposit_applied", "amount": "0.00", "memo_amount": "50000.00",
      "source_type": "allocation", "source_id": "…", "source_number": "П-000590 → А-000201", "running_balance": "110000.00" },
    { "id": "…", "occurred_at": "2027-03-10T05:00:12Z", "entry_type": "payment_received", "amount": "-70000.00",
      "source_type": "payment", "source_number": "П-000612", "running_balance": "40000.00" },
    { "id": "…", "occurred_at": "2027-03-10T05:00:12Z", "entry_type": "payment_received", "amount": "-45000.00",
      "source_type": "payment", "source_number": "П-000613", "running_balance": "-5000.00" } ],
  "closing_balance": "-5000.00", "page": { "next_cursor": null, "has_more": false, "limit": 50 } }
```

`GET /patients/{id}/finance-summary` → **200** `{ "balance": {…}, "invoices": [ … последние 20 … ], "payments": [ … ], "refunds": [ … ], "treatment_plans": [ { "id": "…", "final_amount": "450000.00", "invoiced": "160000.00", "paid_amount": "110000.00" } ], "lifetime": { "invoiced": "…", "paid": "…", "refunded": "…", "written_off": "…" } }`.

`GET /debtors?branch_id&bucket=31-60&min_debt=1000&sort=-debt` → **200**
```json
{ "data": [ { "patient": { "…": "…" }, "debt": "3158.02", "oldest_due_date": "2027-01-20", "days_overdue": 49, "bucket": "31-60",
             "open_invoices": 1, "last_payment_at": "2027-01-20T…", "next_appointment_at": null, "last_reminder_at": "2027-03-01T…" } ],
  "meta": { "totals": { "0-30": "120000.00", "31-60": "3158.02", "61-90": "0.00", "90+": "45000.00", "total": "168158.02" } },
  "page": { "next_cursor": null, "has_more": false, "limit": 50 } }
```

### 2.15. F32–F36 — списание долга и ручные корректировки

```json
// POST /debt-write-offs   (Idempotency-Key ✔)
{ "invoice_id": "…", "amount": "3158.02", "reason_code": "uncollectible", "reason": "Пациент недоступен 6 месяцев" }
```
**201** — `{ "id": "…", "number": "СД-000007", "status": "completed" | "pending_approval", "amount": "3158.02", "invoice": { "balance_due": "0.00", "written_off_total": "3158.02" }, "ledger_entry": { "entry_type": "write_off", "amount": "-3158.02" } }`. Выше `finance.write_off_approval_threshold` — `pending_approval`; `POST /debt-write-offs/{id}/approve|reject` (`SOD_VIOLATION`, `STATE_CONFLICT`). Ошибки создания: `422 WRITE_OFF_EXCEEDS_DEBT` (`details.balance_due`), `409 STATE_CONFLICT` (счёт не `issued`/`partially_paid`). Аудит: `debt.written_off` (`is_sensitive`).

```json
// POST /patients/{id}/balance-corrections   (Idempotency-Key ✔)
{ "branch_id": "…", "amount": "12000.00", "kind": "opening_balance", "as_of": "2027-01-01", "comment": "Начальный долг из Excel" }
```
`amount > 0` — технический счёт «Начальный долг» (`is_opening_balance=true`, `issued`); `amount < 0` — техническая оплата способа `opening_balance` (DMP-FO-08). **201** `{ "invoice_id": "…" | null, "payment_id": "…" | null, "ledger_entry": { "entry_type": "correction", "amount": "12000.00" } }`. Аудит: `balance.corrected` (`is_sensitive`).

### 2.16. F37–F40 — кассы

```json
// POST /cash-registers
{ "branch_id": "…", "name": "Наличные — ресепшен 2", "type": "cash", "currency": "KZT", "fiscal_device_id": null, "is_default": false }
```
**201** / `GET /cash-registers?branch_id=` → элементы:
```json
{ "id": "cr-cash", "branch_id": "…", "name": "Наличные", "type": "cash", "currency": "KZT", "fiscal_device_id": "…",
  "is_default": true, "archived_at": null, "open_shift": { "id": "…", "opened_at": "…", "opened_by": { "…": "…" } },
  "expected_balance": "52000.00", "version": 2 }
```
`expected_balance` — расчётный остаток (открытая смена: `opening_balance + Σ in − Σ out`; вне смены — `closing_balance_actual` последней смены ± операции вне смен). Ошибки: `422 VALIDATION_ERROR` (`name` дубль в филиале), `409 STATE_CONFLICT` при `/archive` с открытой сменой. Аудит: `cash_register.created|updated|archived`.

### 2.17. F41–F45 — смены

```json
// POST /cash-shifts/open   (Idempotency-Key ✔)
{ "cash_register_id": "cr-cash", "opening_balance": "2000.00", "comment": null }
```
**201**
```json
{ "id": "…", "cash_register_id": "cr-cash", "status": "open", "opened_by": { "…": "…" }, "opened_at": "2027-03-10T03:00:00Z",
  "opening_balance": "2000.00", "suggested_opening_balance": "2000.00", "fiscal_shift": { "state": "opening", "fiscal_shift_number": null }, "version": 1 }
```
Ошибки: `422 SHIFT_ALREADY_OPEN` (`details.shift_id`), `422 VALIDATION_ERROR` (`comment: required_when_mismatch` при `opening_balance ≠ suggested`).

`GET /cash-shifts/{id}` — сводка:
```json
{ "id": "…", "status": "open", "opening_balance": "2000.00",
  "totals_in": { "payment": "64500.00", "adjustment": "0.00", "transfer_in": "0.00" },
  "totals_out": { "refund": "6841.98", "collection": "50000.00", "expense": "0.00", "payroll": "0.00", "transfer_out": "0.00", "adjustment": "0.00" },
  "expected_balance": "9658.02",
  "by_method": [ { "payment_method_id": "pm-cash", "amount": "64500.00", "count": 9 } ],
  "warnings": [ { "code": "REFUNDS_APPROVED_NOT_PAID", "count": 1 }, { "code": "FISCAL_RECEIPTS_PENDING", "count": 2 } ] }
```

```json
// POST /cash-shifts/{id}/close   (Idempotency-Key ✔, If-Match ✔)
{ "closing_balance_actual": "9600.00", "denominations": { "10000": 0, "5000": 1, "2000": 2, "200": 3 }, "comment": "Сдача без чека" }
```
**200**
```json
{ "id": "…", "status": "closed", "closed_at": "…", "closing_balance_expected": "9658.02", "closing_balance_actual": "9600.00",
  "discrepancy": "-58.02", "alert_sent": false, "fiscal_shift": { "state": "closing", "z_report_number": null } }
```
Ошибки: `422 DISCREPANCY_COMMENT_REQUIRED`, `409 STATE_CONFLICT` (уже закрыта). Аудит: `cash_shift.opened|closed`; при |расхождении| ≥ `finance.cash_discrepancy_alert` — уведомление `cash_shift.discrepancy`.

`GET /cash-shifts/{id}/report?format=pdf|xlsx` — отчёт смены (REP-003 за одну смену).

### 2.18. F46–F49 — кассовые операции

```json
// POST /cash-transactions   (Idempotency-Key ✔)
{ "cash_register_id": "cr-cash", "direction": "out", "kind": "collection", "amount": "50000.00", "comment": "Инкассация в банк" }
```
Разрешённые `kind` в этом endpoint: `adjustment` (`in`/`out`), `collection` (`out`). `payment`, `refund`, `expense`, `payroll`, `transfer_*` создаются только своими endpoint.

**201** — `{ "id": "…", "cash_shift_id": "…", "direction": "out", "kind": "collection", "amount": "50000.00", "occurred_at": "…", "shift_expected_balance": "2000.00", "fiscal_cash_in_out": { "status": "pending" } }`.

```json
// POST /cash-transactions/{id}/reverse
{ "reason": "Ошибочная инкассация" }
// POST /cash-transfers
{ "from_cash_register_id": "cr-cash", "to_cash_register_id": "cr-cash-b2", "amount": "30000.00", "comment": "Размен во второй филиал" }
```
`/cash-transfers` → **201** `{ "transfer_group_id": "…", "out": { "id": "…", "kind": "transfer_out" }, "in": { "id": "…", "kind": "transfer_in" } }` (DMP-FO-10).

| Ошибка | Когда |
|---|---|
| 422 `SHIFT_REQUIRED` | нет открытой смены (для `cash`-касс; у обеих касс для перемещения) |
| 422 `CASH_INSUFFICIENT` | `out` > расчётного остатка (`details.expected_cash`) |
| 403 `FORBIDDEN` | изъятие > `finance.cash_out_limit` администратором (`details.limit`) |
| 409 `STATE_CONFLICT` | сторно уже сторнированной операции или автоматической (`payment`/`refund`) |

Аудит: `cash_transaction.created|reversed`.

### 2.19. F50–F57 — расходы и категории

```json
// POST /expenses   (Idempotency-Key ✔)
{ "branch_id": "…", "category_id": "cat-lab", "amount": "50000.00", "expense_date": "2027-03-28",
  "paid_from_register_id": "cr-cash", "supplier_id": null, "purchase_order_id": null,
  "lab_id": "lab-dental", "acquisition_source_id": null, "document_file_id": "…", "comment": "Оплата за март" }
```
**201**
```json
{ "id": "…", "number": "Р-000120", "status": "recorded", "amount": "50000.00", "category": { "id": "cat-lab", "name": "Лаборатории", "kind": "cogs", "system_code": "lab" },
  "cash_transaction": { "id": "…", "direction": "out", "kind": "expense" }, "lab_id": "lab-dental", "in_pnl": false, "version": 1 }
```
`in_pnl` — входит ли расход в P&L (ложь для `lab_id` при фиче `labs`, `materials`/`purchase_order_id` при `inventory` — REP-005).

| Ошибка | Когда |
|---|---|
| 422 `SHIFT_REQUIRED` / `CASH_INSUFFICIENT` | оплата из кассы |
| 422 `VALIDATION_ERROR` | `expense_date` > сегодня; старше 90 дней без O/B (`code: backdate_forbidden`); `category_id: payroll_managed_by_module` (фича `payroll`) |
| 403 `FORBIDDEN` | администратор > `finance.admin_expense_limit` |

`POST /expenses/{id}/cancel` `{ "reason": "Дубль" }` → **200** `status: "cancelled"`, сторно кассовой операции. Аудит: `expense.created|cancelled`.

`GET /expense-categories` → дерево `[ { "id": "…", "name": "Материалы", "kind": "cogs", "system_code": "materials", "children": [ … ] } ]`; `POST` `{ "name": "Реклама 2GIS", "parent_id": "cat-marketing", "kind": "opex" }`. Ошибки: глубина > 2 (`422 VALIDATION_ERROR`, `parent_id: max_depth`), архивирование системной категории (`code: system_category`).

### 2.20. F58–F65 — способы оплаты, скидочные программы

```json
// POST /payment-methods
{ "code": "card", "name": "Терминал Halyk", "cash_register_id": "cr-terminal", "is_fiscal": true, "commission_percent": "0.80", "sort": 3 }
// → 201
{ "id": "…", "code": "card", "name": "Терминал Halyk", "cash_register_id": "cr-terminal", "is_fiscal": true, "commission_percent": "0.80",
  "sort": 3, "is_system": false, "warnings": [ { "code": "FISCAL_NOT_CONFIGURED", "cash_register_id": "cr-terminal" } ], "version": 1 }

// POST /discount-programs
{ "name": "Пенсионерам 10 %", "type": "percent", "value": "10.00", "applies_to": "categories", "target_ids": ["cat-therapy"],
  "requires_permission": "finance.discount.apply", "valid_from": "2027-01-01", "valid_to": null }
```
Ошибки: `422 VALIDATION_ERROR` (`code: system_method` при изменении/архивировании `deposit`/`opening_balance`; `value` > 100 для `percent`; `commission_percent` 0–20). Аудит: `payment_method.*`, `discount_program.*`.

### 2.21. F66–F68 — фискальные чеки

`GET /fiscal-receipts?status=failed,pending&cash_register_id&date_from&date_to` → элементы:
```json
{ "id": "…", "type": "sale", "payment_ids": ["…", "…"], "refund_id": null, "provider": "webkassa", "status": "failed",
  "attempts": 5, "last_error": "SHIFT_EXPIRED: смена ККМ превысила 24 часа", "next_retry_at": null,
  "fiscal_sign": null, "ofd_url": null, "amount": "115000.00", "created_at": "…" }
```
`POST /fiscal-receipts/{id}/retry` (Idempotency-Key ✔) → **202** `{ "id": "…", "status": "pending", "attempts": 5 }`. Ошибки: `409 STATE_CONFLICT` (уже `sent`), `422 FISCAL_NOT_CONFIGURED`. Аудит: `fiscal_receipt.retry_requested`.

### 2.22. F69 `GET /finance/signals`

**200** `{ "data": [ { "code": "CASH_DISCREPANCY", "severity": "warning", "branch_id": "…", "amount": "-1658.02", "source": { "type": "cash_shift", "id": "…" }, "created_at": "…" }, { "code": "LARGE_REFUND", "amount": "100000.00", "source": { "type": "refund", "id": "…" } }, { "code": "FISCAL_FAILED", "count": 2 }, { "code": "UNINVOICED_PROCEDURES", "amount": "54000.00", "count": 3 } ] }`.

## 3. INT — подробности

### 3.1. I1–I3 — интенты оплаты (Kaspi Pay API, ссылки на оплату)

```json
// POST /payments/intents   (Idempotency-Key ✔)
{ "patient_id": "…", "branch_id": "…", "provider": "kaspi_qr", "mode": "qr",
  "amount": "70000.00", "invoice_ids": ["0193f1a0-…"], "payment_method_id": "pm-kaspi-api", "cash_register_id": "cr-kaspi",
  "checkout_id": "0193f2b0-…" }
// mode = "link": provider "kaspi_invoice" | "halyk_epay" | "forte_pay", "send": { "channel": "whatsapp" }, "expires_in_hours": 72
```
**201**
```json
{ "id": "…", "status": "awaiting", "provider": "kaspi_qr", "amount": "70000.00", "payment_id": "…", "payment_status": "pending",
  "qr_payload": "https://qr.kaspi.kz/…", "payment_url": null, "expires_at": "2027-03-10T05:10:12Z", "poll_after_ms": 3000 }
```
`GET /payments/intents/{id}` → `{ "id": "…", "status": "paid", "payment": { "id": "…", "status": "completed", "external_ref": "KSP-…" }, "allocations": [ … ] }`. Статусы — integrations §7.1 (`created`, `awaiting`, `paid`, `expired`, `cancelled`, `failed`). WS-событие `payment_intent.updated` в комнату пользователя.

`POST /payments/intents/{id}/cancel` → **200** `status: "cancelled"`, `payments.status = 'cancelled'`.

| Ошибка | Когда |
|---|---|
| 409 `STATE_CONFLICT` | уже есть `awaiting`-интент на этот счёт и сумму (`details.intent_id`); отмена `paid` интента |
| 502 `UPSTREAM_ERROR` | провайдер не ответил за 8 с (`details.provider`, `details.fallback: "manual"`) |
| 422 `INTEGRATION_NOT_CONNECTED` | нет активного подключения Kaspi Pay |
| 403 `FEATURE_NOT_IN_PLAN` | `kaspi_pay` |

### 3.2. I4 `POST /refunds/{id}/provider-refund`

Для возврата `approved` по оплате, проведённой через Kaspi Pay API. Тело пустое. **202** `{ "refund_id": "…", "provider_status": "processing" }` → завершение по вебхуку/опросу = F27 с `external_ref` провайдера. Ошибки: `422 VALIDATION_ERROR` (`code: payment_not_via_provider`), `502 UPSTREAM_ERROR`.

### 3.3. I5–I8 — сверка с реестром провайдера

```json
// POST /provider-statements   (Idempotency-Key ✔)
{ "provider": "kaspi_qr", "source": "file", "file_id": "…", "period": { "from": "2027-03-01", "to": "2027-03-01" }, "cash_register_id": "cr-kaspi" }
// source = "api" — запрос реестра через API (feature kaspi_pay)
```
**202** `{ "id": "…", "status": "imported", "stats": null }` → после обработки `GET /provider-statements/{id}`:
```json
{ "id": "…", "status": "reconciled", "stats": { "lines": 12, "matched": 11, "missing_in_system": 1, "missing_in_provider": 0, "amount_mismatch": 0,
  "provider_commission": "2650.00", "expected_commission": "2660.45" } }
```
`GET /provider-statements/{id}/lines?match_status=missing_in_system` → `[ { "id": "…", "external_ref": "KSP-77120", "amount": "15000.00", "commission": "142.50", "occurred_at": "…", "match_status": "missing_in_system", "payment_id": null } ]`.

```json
// POST /provider-statements/{id}/lines/{line_id}/resolve
{ "action": "create_payment", "patient_id": "…", "invoice_ids": ["…"] }     // или
{ "action": "mark_checked", "comment": "Оплата сотрудника, не пациента" }
```
**200** `{ "line": { "match_status": "resolved", "payment_id": "…" } }`. Ошибки: `422 EXTERNAL_REF_DUPLICATE`, `409 STATE_CONFLICT` (строка уже `resolved`). Аудит: `provider_statement.imported`, `provider_statement.line_resolved`.

### 3.4. I9–I12 — облачные ККМ

```json
// POST /fiscal-devices
{ "cash_register_id": "cr-cash", "integration_connection_id": "…", "provider": "webkassa",
  "registration_number": "010101234567", "factory_number": "SWK00012345", "provider_cashbox_id": "…",
  "taxation_mode": "simplified", "vat_payer": false }
```
**201** `{ "id": "…", "shift_state": "closed", "last_check_at": null, "version": 1 }`. `POST /fiscal-devices/{id}/test` → **200** `{ "ok": true, "shift_state": "open", "shift_opened_at": "…", "offline_queue": 0 }` или `{ "ok": false, "error": "AUTH_FAILED" }`. Ошибки: `422 VALIDATION_ERROR` (РНМ — 12 цифр; касса уже имеет ККМ — `code: register_has_device`). Аудит: `fiscal_device.*` (`is_sensitive`).

### 3.5. I13–I14 — звонки

`GET /call-logs?patient_id&lead_id&direction&status=missed&date_from&date_to` → `[ { "id": "…", "direction": "inbound", "from_number": "+77011234567", "status": "missed", "started_at": "…", "duration_sec": null, "patient_id": null, "lead_id": "…", "task_id": "…", "recording_available": false } ]`. Запись разговора — `GET /call-logs/{id}/recording-url` (presigned, 5 мин; аудит `call.recording_accessed`).

```json
// POST /calls   (Idempotency-Key ✔)
{ "to_number": "+77011234567", "patient_id": "…", "lead_id": null }
```
**202** `{ "call_log_id": "…", "status": "ringing" }`. Ошибки: `422 BUSINESS_RULE_VIOLATION` `EXTENSION_NOT_MAPPED` (у пользователя нет внутреннего номера, DMP-18), `502 UPSTREAM_ERROR`.

### 3.6. I15–I18 — входящие вебхуки провайдеров

Общие правила (integrations §4, DMP-05): путь `/hooks/{provider}/{connection_id}`; тело сохраняется сырым в `inbound_webhook_events` **до** обработки; проверка подписи/секрета подключения (`401` без раскрытия причины); дедупликация по идентификатору события провайдера (повтор → `200` без повторной обработки); ответ ≤ 2 с — `200 {"ok":true}`, обработка — асинхронно в очереди; организация определяется по `connection_id`, не по телу. Rate limit — 600/мин на подключение.

**I15 Kaspi Pay** (формат провайдера ⚠ подлежит подтверждению с Kaspi; ниже — нормализованная модель адаптера):
```json
{ "event_id": "evt_8812", "type": "payment.status_changed", "provider_ref": "KSP-889911",
  "intent_ref": "…", "status": "paid", "amount": "70000.00", "currency": "KZT", "paid_at": "2027-03-10T05:00:40Z",
  "commission": "665.00", "signature": "…" }
```
Обработка: интент `paid` → `payments.completed` + распределения + журнал + чек (как F17), outbox `payment.completed`; `refund.status_changed` → F27. Поздняя оплата истёкшего интента проводится с уведомлением (INT-102).

**I16 ККМ** (`webkassa`, `rekassa`) — если провайдер поддерживает callbacks: `{ "event_id": "…", "type": "receipt.registered" | "receipt.failed" | "shift.closed", "external_check_number": "…", "fiscal_sign": "…", "ofd_url": "…", "z_report_number": "…" }` → обновление `fiscal_receipts` / `cash_shifts` (DMP-FO-13). Без callbacks — опрос воркером.

**I17 Телефония** (`binotel`, `zadarma`, `sipuni`, `generic_pbx`): нормализованные события `call.started`, `call.answered`, `call.ended` (`provider_call_id`, `from`, `to`, `extension`, `duration_sec`, `recording_url`) → `call_logs` (DMP-03), всплывающая карточка звонящего (WS `call.incoming` в комнату пользователя по внутреннему номеру), пропущенный → лид/задача (INT-108).

**I18 Лид-форма**: 
```json
{ "external_ref": "site-form-5521", "full_name": "Сериков Д.", "phone": "+77019876543", "email": null,
  "interest": "Имплантация", "utm": { "source": "instagram", "campaign": "implant_march" }, "consent": { "personal_data": true, "marketing": false } }
```
Заголовок `Tisi-Signature: t=…,v1=<HMAC-SHA256>`. → лид (CRM-006, дедупликация CRM-007). Ответ `201 {"lead_id": "…"}` или `200 {"lead_id": "…", "duplicate": true}`; `422 VALIDATION_ERROR` (нет телефона, нет согласия на обработку ПДн).

## 4. INV — подробности

Все endpoint требуют feature `inventory`. Количества — в базовой единице товара, если не указан `unit_id` (тогда сервер пересчитывает по INV-BR-01, `422 UNIT_CONVERSION_MISSING` при отсутствии коэффициента).

### 4.1. V1–V8 — номенклатура, единицы, нормы

```json
// POST /inventory-items
{ "category_id": "…", "name": "Анестетик Убистезин форте 1,7 мл", "sku": "UBI-F-50", "barcode": "4030539000000",
  "base_unit_id": "u-carpule", "purchase_unit_id": "u-pack", "purchase_to_base_ratio": "50.000",
  "track_batches": true, "track_expiry": true, "is_sellable": false, "sale_price": null }
```
**201**
```json
{ "id": "…", "name": "Анестетик Убистезин форте 1,7 мл", "base_unit": { "id": "u-carpule", "code": "carpule" },
  "purchase_unit": { "id": "u-pack", "code": "pack" }, "purchase_to_base_ratio": "50.000",
  "avg_unit_cost": "0.0000", "has_cost": false, "track_batches": true, "track_expiry": true,
  "total_quantity": "0.000", "archived_at": null, "version": 1 }
```
Ошибки: `422 VALIDATION_ERROR` (`barcode` дубль; `purchase_to_base_ratio ≤ 0`; смена `base_unit_id` при наличии движений — `code: base_unit_locked`); `/archive` с остатком ≠ 0 → `409 STATE_CONFLICT` (`details.quantity`). Аудит: `inventory_item.*`.

```json
// PUT /services/{id}/material-norms   (If-Match: версия набора норм)
{ "norms": [ { "item_id": "…", "quantity": "1.000", "unit_id": "u-carpule" }, { "item_id": "…", "quantity": "0.200", "unit_id": "u-ml" } ] }
```
**200** — `{ "service_id": "…", "norms": [ … ], "estimated_cost": "1420.50", "version": 3 }`. Изменение норм не трогает прошлые списания. Аудит: `material_norms.updated`.

### 4.2. V9–V13 — склады и настройки

```json
// POST /warehouses
{ "branch_id": "…", "name": "Кабинет 2", "type": "cabinet", "room_id": "…", "employee_id": null }
// PUT /warehouses/{id}/item-settings/{item_id}
{ "min_qty": "20.000", "reorder_qty": "100.000" }
```
Ошибки: `422 VALIDATION_ERROR` (`type: main_exists` — второй основной склад; `transit` создаётся только системой), `/archive` с остатком → `409 STATE_CONFLICT`.

### 4.3. V14–V15 — остатки и журнал

`GET /stock-balances?warehouse_id&item_id&category_id&below_min=true&expiring_within_days=30&group_by=item|batch` →
```json
{ "data": [ { "warehouse_id": "…", "item": { "id": "…", "name": "Убистезин форте" }, "batch": { "id": "…", "batch_number": "L2301", "expires_at": "2027-06-30" },
              "quantity": "134.000", "quantity_purchase_units": "2.680", "value": "16752.00", "min_qty": "20.000", "below_min": false } ],
  "meta": { "totals": { "value": "1250340.75" } } }
```
`value` возвращается только при `reports.financial.read` или `inventory.item.manage`.

`GET /stock-movements?warehouse_id&item_id&movement_type&source_type&source_id&date_from&date_to` → `[ { "id": "…", "occurred_at": "…", "movement_type": "write_off_procedure", "quantity": "-1.000", "unit_cost": "125.0000", "value": "-125.00", "batch_id": "…", "source_type": "performed_procedure", "source_id": "…", "reverses_movement_id": null, "reason": null, "created_by": { "…": "…" } } ]`.

### 4.4. V16–V18 — ручное списание, сторно, фактический расход по процедуре

```json
// POST /stock-movements   (Idempotency-Key ✔)
{ "warehouse_id": "…", "movement_type": "write_off_manual", "reason": "damaged", "comment": "Разбита карпула",
  "lines": [ { "item_id": "…", "batch_id": "…", "quantity": "2.000", "unit_id": "u-carpule" } ] }
```
**201** `{ "movements": [ { "id": "…", "quantity": "-2.000", "unit_cost": "125.0000", "value": "-250.00" } ] }`.

| Ошибка | Когда |
|---|---|
| 422 `NEGATIVE_STOCK_FORBIDDEN` | ручное списание больше остатка партии (всегда) |
| 422 `BATCH_EXPIRED` | `write_off_manual` для просроченной партии (используйте `write_off_expired`) |
| 422 `VALIDATION_ERROR` | `movement_type` не из `write_off_manual`, `write_off_expired` |

`POST /stock-movements/{id}/reverse` `{ "reason": "Ошибочное списание" }` → **201** сторно-движение. `409 STATE_CONFLICT` — уже сторнировано или автоматическое движение документа (сторнируется через документ: приход, перемещение, процедура).

```json
// GET /procedures/{id}/material-usage
{ "performed_procedure_id": "…", "performed_at": "…", "correction_deadline": "2027-03-11T05:00:00Z", "editable": true,
  "lines": [ { "item_id": "…", "norm_quantity": "1.000", "actual_quantity": "1.000", "warehouse_id": "…", "value": "125.00" } ] }
// PUT /procedures/{id}/material-usage   (Idempotency-Key ✔, If-Match ✔)
{ "reason": "more_used", "lines": [ { "item_id": "…", "actual_quantity": "2.000" }, { "item_id": "…другой материал", "actual_quantity": "0.500" } ] }
```
**200** — новые строки и созданные движения (сторно + новые). Ошибки: `422 CORRECTION_WINDOW_EXPIRED` (`details.deadline`), `403 FORBIDDEN` (врач — не исполнитель процедуры).

### 4.5. V19–V27 — приходы и заказы поставщикам

```json
// POST /stock-receipts   (Idempotency-Key ✔)
{ "warehouse_id": "…", "supplier_id": "…", "purchase_order_id": null, "supplier_invoice_number": "НК-1182", "received_at": "2027-03-02",
  "file_id": "…",
  "lines": [ { "item_id": "…", "quantity": "2.000", "unit_id": "u-pack", "unit_price": "6250.00", "batch_number": "L2301", "expires_at": "2027-06-30" } ],
  "create_expense": { "category_id": "cat-materials", "paid_from_register_id": null } }
```
**201**
```json
{ "id": "…", "number": "ПР-000031", "status": "posted", "total": "12500.00",
  "movements": [ { "id": "…", "item_id": "…", "quantity": "100.000", "unit_cost": "125.0000", "batch_id": "…" } ],
  "avg_unit_cost_after": [ { "item_id": "…", "avg_unit_cost": "125.0000" } ], "expense_id": "…" }
```
Ошибки: `422 BATCH_EXPIRED` (срок в прошлом), `422 UNIT_CONVERSION_MISSING`, `422 VALIDATION_ERROR` (`expires_at` обязателен при `track_expiry`). `POST /stock-receipts/{id}/reverse` — `422 NEGATIVE_STOCK_FORBIDDEN`, если часть уже израсходована и минус запрещён.

```json
// POST /purchase-orders
{ "supplier_id": "…", "warehouse_id": "…", "expected_at": "2027-03-05", "comment": null,
  "items": [ { "item_id": "…", "quantity": "4.000", "unit_id": "u-pack", "unit_price": "6250.00" } ] }
// → 201 { "id": "…", "number": "ЗК-000014", "status": "draft", "total": "25000.00", "version": 1 }

// POST /purchase-orders/{id}/receive   (Idempotency-Key ✔, If-Match ✔)
{ "received_at": "2027-03-05", "supplier_invoice_number": "НК-1190", "allow_over_receipt": false,
  "lines": [ { "purchase_order_item_id": "…", "quantity": "2.000", "batch_number": "L2302", "expires_at": "2027-09-30", "unit_price": "6250.00" } ] }
// → 200 { "purchase_order": { "status": "partially_received", "items": [ { "id": "…", "quantity": "4.000", "received_quantity": "2.000" } ] }, "stock_receipt_id": "…" }
```
Статусы заказа: `draft → sent → partially_received → received`, `draft|sent → cancelled`. Ошибки: `422 RECEIVE_EXCEEDS_ORDERED` (`details.remaining`), `409 STATE_CONFLICT` (приёмка `draft`/`cancelled`/`received`; отмена с принятыми строками). `POST /purchase-orders/{id}/send` `{ "send_email": true }` → `sent`, PDF заказа поставщику. Аудит: `purchase_order.*`, `stock_receipt.posted|reversed`.

### 4.6. V28–V29 — поставщики

```json
// POST /suppliers
{ "name": "ТОО «Дентал Снаб»", "bin": "123456789012", "contact_name": "Ержан", "phone": "+77272000000", "email": "zakaz@example.kz", "address": "Алматы", "payment_terms_days": 14, "notes": null }
```
Ответ включает (при `finance.expense.manage`) `"payable": "37500.00"` — задолженность = приходы − расходы с `supplier_id`. Ошибки: `422 VALIDATION_ERROR` (`bin` — 12 цифр, дубль).

### 4.7. V30–V34 — перемещения

```json
// POST /stock-transfers
{ "from_warehouse_id": "…", "to_warehouse_id": "…", "comment": "В филиал 2",
  "items": [ { "item_id": "…", "batch_id": "…", "quantity": "20.000" } ] }
// POST /stock-transfers/{id}/send   → 200 { "status": "in_transit", "sent_at": "…" }  (движения transfer_out со склада-отправителя → transit)
// POST /stock-transfers/{id}/receive
{ "lines": [ { "transfer_item_id": "…", "received_quantity": "19.000", "discrepancy_reason": "Повреждена 1 шт." } ] }
// → 200 { "status": "received", "received_at": "…", "discrepancies": [ { "item_id": "…", "quantity": "-1.000", "movement_type": "write_off_manual" } ] }
```
Себестоимость при перемещении не меняется (средняя по организации, INV-BR-02). Ошибки: `422 NEGATIVE_STOCK_FORBIDDEN` (отправка > остатка партии), `422 BUSINESS_RULE_VIOLATION` `SAME_WAREHOUSE`, `409 STATE_CONFLICT`, `403 FORBIDDEN` (приёмка не на свой склад/филиал).

### 4.8. V35–V39 — инвентаризация

```json
// POST /inventory-counts
{ "warehouse_id": "…", "scope": { "category_ids": [] }, "comment": "Квартальная" }
// → 201 { "id": "…", "number": "ИНВ-000004", "status": "in_progress", "started_at": "…", "items_count": 148 }
// PUT /inventory-counts/{id}/items
{ "items": [ { "id": "…", "counted_qty": "131.000", "version": 1 }, { "item_id": "…", "batch_id": null, "counted_qty": "3.000" } ] }
// → 200 { "updated": 2, "conflicts": [] }   (строка, изменённая другим сотрудником, → conflicts[] с текущим значением)
// POST /inventory-counts/{id}/complete   (Idempotency-Key ✔)
{ "comment": "Итоги согласованы" }
// → 200 { "status": "completed", "adjustments": [ { "item_id": "…", "expected_qty": "134.000", "counted_qty": "131.000", "difference": "-3.000", "value": "-375.00" } ],
//          "totals": { "shortage_value": "375.00", "surplus_value": "0.00" } }
```
Ошибки: `422 VALIDATION_ERROR` (не все строки посчитаны и не выбран режим `uncounted_as_zero`), `409 STATE_CONFLICT`. Аудит: `inventory_count.completed` (`is_sensitive` — недостача).

### 4.9. V40 `GET /stock-alerts`

`?type=below_min,expiring,expired,negative&warehouse_id` → `[ { "type": "below_min", "item_id": "…", "warehouse_id": "…", "quantity": "12.000", "min_qty": "20.000", "suggested_order_qty": "100.000", "supplier_id": "…" } ]`. Кнопка «Создать заказ» = V23 с `items` из выбранных алертов.

## 5. CRM — подробности

### 5.1. Объект `Lead` и C1–C3

```json
{ "id": "…", "number": "Л-000318", "pipeline_id": "…", "stage": { "id": "…", "name": "Новый", "kind": "open", "sla_minutes": 15 },
  "status": "open", "full_name": "Сериков Д.", "phone": "+77019876543", "email": null,
  "source": { "id": "…", "name": "Instagram" }, "utm": { "source": "instagram", "campaign": "implant_march" },
  "interest": "Имплантация", "service_id": "…", "estimated_value": "350000.00",
  "assignee": { "membership_id": "…", "display_name": "Сапарова Г. К." }, "branch_id": "…",
  "patient_id": null, "treatment_plan_id": null, "lost_reason_id": null,
  "first_response_at": null, "sla_due_at": "2027-03-10T05:15:00Z", "sla_state": "warning",
  "next_task": { "id": "…", "due_at": "…", "overdue": false }, "external_ref": "site-form-5521",
  "created_at": "2027-03-10T05:00:00Z", "closed_at": null, "version": 1 }
```
`sla_due_at`, `sla_state` (`ok`, `warning`, `breached`, `none`) — вычисляемые с учётом рабочего времени филиала.

`GET /leads?pipeline_id&stage_id&status&assignee=me&source_id&branch_id&sla=breached&no_tasks=true&created_from&created_to&q` — список; `?view=board` →
```json
{ "pipeline_id": "…", "columns": [ { "stage": { "id": "…", "name": "Новый", "kind": "open" }, "count": 12, "sum_estimated": "2400000.00",
  "leads": [ { "…": "…" } ], "next_cursor": "…" } ] }
```

```json
// POST /leads   (Idempotency-Key ✔)
{ "full_name": "Сериков Д.", "phone": "+7 701 987 65 43", "source_id": "…", "interest": "Имплантация", "service_id": null,
  "estimated_value": "350000.00", "branch_id": "…", "pipeline_id": null, "assignee_membership_id": null, "comment": "Звонил вечером" }
```
**201** — `Lead`; `"matched_patients": [ { "id": "…", "display_name": "…", "card_number": "…" } ]` при совпадении телефона.

| Ошибка | Когда |
|---|---|
| 422 `LEAD_DUPLICATE` | открытый лид с телефоном уже есть (`details.existing_lead_id`) — UI предлагает открыть его |
| 422 `VALIDATION_ERROR` | телефон не E.164; `utm` > 2 КБ |
| 403 `FEATURE_NOT_IN_PLAN` | `crm` |

`PATCH /leads/{id}` (If-Match) — поля `full_name`, `email`, `interest`, `service_id`, `estimated_value`, `assignee_membership_id`, `branch_id`, `source_id`. Аудит: `lead.created`, `lead.updated`, `lead.assigned`.

### 5.2. C4–C9 — движение, выигрыш, проигрыш

```json
// POST /leads/{id}/move   (If-Match ✔)
{ "stage_id": "…", "comment": "Перезвонить в пятницу" }
// POST /leads/{id}/win
{ "appointment_id": "…" }                 // или { "patient_id": "…" } — выигрыш без записи (по настройке)
// POST /leads/{id}/lose
{ "lost_reason_id": "…", "comment": "Дорого" }
// POST /leads/{id}/reopen
{ "stage_id": "…" }
// POST /leads/{id}/link-patient
{ "patient_id": "…" }                     // или { "create": { "last_name": "Сериков", "first_name": "Данияр", "birth_date": null } }
```
Ответы — `Lead` (**200**); `move` дополнительно — `"history_entry": { "from_stage_id": "…", "to_stage_id": "…", "changed_at": "…" }`. Первый ручной переход/звонок/сообщение заполняет `first_response_at`.

| Ошибка | Когда |
|---|---|
| 422 `STAGE_PIPELINE_MISMATCH` | этап другой воронки |
| 422 `LOST_REASON_REQUIRED` | `move` в `lost`-этап без причины (используйте `/lose`) |
| 409 `STATE_CONFLICT` | `win`/`lose` закрытого лида; `reopen` открытого |
| 422 `PATIENT_MISMATCH` | `appointment_id` другого пациента, чем `leads.patient_id` |

`GET /leads/{id}/history` → объединённая лента: `[ { "type": "stage_changed", "at": "…", "by": {…}, "from": "Новый", "to": "В работе" }, { "type": "call", "call_log_id": "…", "status": "answered", "duration_sec": 95 }, { "type": "message", "message_id": "…", "channel": "whatsapp" }, { "type": "task", "task_id": "…", "status": "done" } ]`. Аудит: `lead.stage_changed`, `lead.won`, `lead.lost`, `lead.reopened`.

### 5.3. C10–C14 — воронки, этапы, справочники

```json
// POST /pipelines
{ "name": "Имплантация — продажа", "type": "treatment_plan_sales", "is_default": false }
// POST /pipelines/{id}/stages
{ "name": "План представлен", "kind": "open", "sla_minutes": null, "auto_event": "treatment_plan.presented", "sort": 1 }
// PUT /pipelines/{id}/stages/order
{ "stage_ids": ["…", "…", "…"] }
```
Правила: в воронке ≥ 1 `open`, ≥ 1 `won`, ≥ 1 `lost` (иначе `422 VALIDATION_ERROR`, `code: pipeline_requires_won_lost`); `auto_event` уникален в воронке; архивирование этапа с лидами — с обязательным `move_leads_to_stage_id`. `/lead-sources`, `/lost-reasons`: `{ "name": "2GIS" }`, архивирование вместо удаления. Аудит: `pipeline.*`.

### 5.4. C15–C19 — задачи

```json
// POST /tasks
{ "title": "Перезвонить по плану имплантации", "description": null, "type": "call", "due_at": "2027-03-12T06:00:00Z",
  "assignee_membership_id": "…", "priority": "high", "related_type": "lead", "related_id": "…", "remind_before_minutes": 15 }
// → 201 { "id": "…", "status": "open", "overdue": false, "version": 1, "…": "…" }
// POST /tasks/{id}/complete
{ "result_note": "Записан на 15.03", "next_task": { "title": "Напомнить о визите", "due_at": "2027-03-14T06:00:00Z" } }
// POST /tasks/{id}/cancel
{ "reason": "Пациент сам записался" }
```
`GET /tasks?assignee=me|<membership_id>&status=open&due=today|overdue|week&related_type&related_id&type` — сортировка `due_at`. Ошибки: `403 FORBIDDEN` (назначение другому без `tasks.task.manage`), `409 STATE_CONFLICT` (завершение закрытой), `422 VALIDATION_ERROR` (`due_at` в прошлом при создании — разрешено с `allow_past=true`). Аудит: `task.created|reassigned|completed|cancelled`.

### 5.5. C20–C26 — recall

```json
// Recall
{ "id": "…", "patient": { "…": "…" }, "type": "hygiene", "due_date": "2027-09-10", "status": "pending",
  "source_performed_procedure_id": "…", "appointment_id": null, "note": null, "last_contact": null, "attempts": 0, "version": 1 }

// POST /recalls
{ "patient_id": "…", "type": "checkup", "due_date": "2027-09-01", "note": "Контроль после пломбирования" }
// POST /recalls/{id}/contact
{ "channel": "call", "result": "no_answer" | "callback_later" | "will_book", "comment": null, "next_contact_at": "2027-09-03T06:00:00Z" }
// POST /recalls/{id}/book
{ "appointment_id": "…" }
// POST /recalls/{id}/decline
{ "reason": "Переехал", "cancel": false }

// POST /recalls/campaigns   (Idempotency-Key ✔)
{ "filter": { "due_from": "2027-09-01", "due_to": "2027-09-30", "type": ["hygiene"], "branch_id": "…", "status": ["pending"] },
  "action": "send_message", "template_id": "…", "channel": "auto", "create_tasks_for_failed": true }
// → 202 { "campaign_id": "…", "matched": 84, "skipped_no_consent": 6, "status": "queued" }
```
Ошибки: `422 PATIENT_MISMATCH` (запись другого пациента), `409 STATE_CONFLICT` (`book` у `declined`), `422 BUSINESS_RULE_VIOLATION` `NO_CONSENT` (кампания по каналу без маркетингового согласия — пациенты пропускаются, ошибка — только если пропущены все). Аудит: `recall.*`, `campaign.sent`.

### 5.6. C27 `GET /crm/repeat-sales`

`?segment=plan_not_accepted|plan_stalled|no_visit_months&months=12&branch_id&doctor_id` → `[ { "patient": {…}, "segment": "plan_stalled", "treatment_plan_id": "…", "plan_remaining": "300000.00", "last_visit_at": "…", "days_since": 64, "open_lead_id": null } ]`; действие «Создать лиды» — `POST /leads` пакетом не поддерживается, используется `POST /recalls/campaigns` с `action: "create_leads"` (`pipeline_id`).

## 6. REP — подробности

### 6.1. Общие параметры и формат ответа

| Параметр | Значение |
|---|---|
| `date_from`, `date_to` | `YYYY-MM-DD`, включительно, часовой пояс филиала (REP-BR-01); период ≤ 366 дней, иначе только `group_by=month` |
| `preset` | `today`, `yesterday`, `week`, `month`, `quarter`, `year` (вместо дат) |
| `branch_ids` | мн., в пределах scope; по умолчанию — все доступные |
| `doctor_ids`, `service_ids`, `service_category_ids`, `payment_method_ids`, `source_ids` | мн. фильтры, где применимо |
| `group_by` | `day`, `week`, `month`, `branch`, `doctor`, `service`, `category`, `payment_method`, `source` (набор — у отчёта) |
| `compare` | `previous_period`, `previous_year`, `none` (по умолчанию `previous_period,previous_year`) |
| `format` | `json` (по умолчанию), `xlsx` (≤ 10 000 строк синхронно, иначе `202` + `export_id`) |

```json
{ "report": "revenue", "period": { "from": "2027-03-01", "to": "2027-03-31", "timezone": "Asia/Almaty" },
  "filters": { "branch_ids": ["…"] }, "data_as_of": "2027-04-01T03:55:00Z", "currency": "KZT",
  "summary": { "M01": { "value": "10000000.00", "delta_prev_pct": "12.4", "delta_year_pct": null, "formula": "M01" } },
  "rows": [ { "key": { "date": "2027-03-01" }, "M01": "320000.00", "M03": "295000.00" } ],
  "row_count": 31 }
```
`summary.*.formula` — код метрики PRD §6.3 (UI показывает формулу в подсказке «i»). Строки врачей при scope `own` — только своя строка; итоги клиники для `own` не возвращаются (REP-BR-04). Ошибки: `422 VALIDATION_ERROR` (`date_to < date_from`, период > 366 дней с `group_by=day`, неизвестный `group_by`), `403 FORBIDDEN` (`reports.financial.read` для денег), `429 RATE_LIMITED` (30/мин).

### 6.2. Отчёты: параметры и состав

| Endpoint | Доп. параметры | `summary` | `rows` (колонки) | Источник |
|---|---|---|---|---|
| R2 `/reports/revenue` | `basis=invoiced\|performed\|paid`, `group_by=day\|week\|month\|branch\|doctor\|service\|category\|payment_method` | M01, M02, M03, M04, M05, M06, M07 | ключ + M01/M02/M03/M04/M06 | `daily_branch_metrics`, `daily_doctor_metrics`, `daily_payment_method_metrics` (DMP-FO-17) |
| R3 `/reports/cash` | `cash_register_ids`, `cash_shift_id` | остаток на начало, приход по видам, расход по видам, остаток на конец, Σ расхождений | по кассам × способам; смены с расхождениями | `cash_transactions`, `cash_shifts` |
| R4 `/reports/expenses` | `category_ids`, `kind`, `include_cancelled=false` | M13, Σ по `kind` | категория (дерево) × месяц | `expenses` |
| R5 `/reports/pnl` | `group_by=month\|branch` | M01, M10, M11, валовая прибыль, M12, M13, M06, M14, M16, M15, M17, M18 | статьи P&L × период | агрегаты + `expenses`, `lab_orders`, `payroll_accruals`, `debt_write_offs` |
| R6 `/reports/cash-flow` | `group_by=month` | поступления (M03), возвраты, выплаты: расходы, зарплата, лаборатории, поставщики; сальдо | статьи × период | `payments`, `refunds`, `expenses`, `payroll_payouts`, `cash_transactions` |
| R7 `/reports/average-check` | `group_by=doctor\|branch\|month` | M08, M09 | ключ + число счетов, M08, M09 | `invoices` |
| R8 `/reports/patients` | `cohort_month` (для M21) | M19, M20, M21 | период × новые/повторные; когорты × месяц | `daily_branch_metrics`, `appointments` |
| R9 `/reports/utilization` | `group_by=doctor\|chair\|day`, `chair_ids` | M22, M23, M24, M34 | врач/кресло × minutes_scheduled, minutes_booked, M22, M23, M34 | `daily_doctor_metrics`, `daily_branch_metrics` |
| R10 `/reports/attendance` | `late_cancel_hours=24` | M25, поздние отмены, M26, M27 | период/врач × всего, cancelled, late, no_show, M25, M26, M27 | `appointment_status_history`, `appointments` |
| R11 `/reports/treatment-plan-conversion` | `group_by=doctor\|month` | M28, M29, M30 | врач × presented, accepted, completed, суммы, дни | `reporting.treatment_plan_funnel` |
| R12 `/reports/staff-performance` | `role=doctor\|admin` | — | врач: M02, M08, пациенты, M22, M28, M26; администратор: записи, подтверждения, оплаты, собранные долги, лиды, M36 | `daily_doctor_metrics`, `daily_admin_metrics` |
| R13 `/reports/receivables` | `as_of` (дата), `bucket`, `min_debt` | M31 по корзинам, M32 | пациент × корзина, `oldest_due_date`, последний платёж | `reporting.receivables_aging` |
| R14 `/reports/uninvoiced-procedures` | `older_than_hours=24` | M33, число | процедура, пациент, врач, дата, сумма | `performed_procedures` |
| R15 `/reports/inventory` | `view=balances\|movements\|norm_vs_actual\|expiry\|losses`, `warehouse_ids`, `item_ids` | M37, M38, M10 | по `view` | `stock_balances`, `stock_movements`, `daily_inventory_metrics` |
| R16 `/reports/branches` | — | итог сети (доли — из числителей/знаменателей) | филиал × M01, M03, M16, M08, M19, M22, M24, M26, M28, M31 | агрегаты |
| R17 `/reports/sources` | `attribution_days=90\|365` | M35, M36, стоимость лида, стоимость пациента, ROMI | источник × лиды, записи, дошедшие, новые пациенты, выручка, расходы, ROMI | `leads`, `appointments`, `expenses.acquisition_source_id` |
| R18 `/reports/labs` | `lab_ids` | наряды, доля в срок, переделки, Σ стоимости | лаборатория × метрики LAB-008 | `lab_orders`, `lab_order_events` |
| R19 `/reports/payroll` | `period_id` или даты, `role` | M12, доля ФОТ | сотрудник × начислено (по видам), выплачено, к выплате | `payroll_accruals`, `payroll_payouts` |
| R20 `/reports/service-margin` | `group_by=service\|category\|doctor` | выручка, лаборатория, материалы, маржа, % | услуга × метрики LAB-007 | `invoice_items`, `lab_order_items`, `stock_movements` |

Пример R5 (фрагмент):
```json
{ "report": "pnl", "summary": {
  "M01": { "value": "10000000.00" }, "M10": { "value": "620000.00" }, "M11": { "value": "1150000.00" },
  "gross_profit": { "value": "8230000.00" }, "M12": { "value": "3200000.00" }, "M13": { "value": "1400000.00" },
  "M06": { "value": "57000.00" }, "M14": { "value": "45000.00" }, "M16": { "value": "3528000.00" },
  "M15": { "value": "300000.00" }, "M17": { "value": "3228000.00" }, "M18": { "value": "35.3" } } }
```

### 6.3. R21–R25 — детализация, выгрузки, дайджест, пересчёт

- `GET /reports/{code}/drilldown?metric=M03&date=2027-03-10&branch_id=…&doctor_id=…` → список документов (`payments`/`invoices`/`refunds`/`expenses`/`stock_movements`) с суммами; Σ = значению ячейки отчёта (контроль REP-018).
- `POST /reports/{code}/exports` `{ "params": { "date_from": "…", "date_to": "…", "group_by": "doctor" } }` → **202** `{ "export_id": "…", "status": "queued" }`; `GET /exports/{id}` → `{ "status": "ready", "download_url": "https://…", "expires_at": "…" }`. Аудит: `export.requested`, `file.downloaded`. Лимит — §1.10.
- `PUT /reports/digest-settings` `{ "enabled": true, "time": "21:00", "channels": ["in_app", "email"], "skip_empty_days": true, "recipients": ["membership-id"] }` → **200**.
- `POST /reports/recalculate` `{ "date_from": "2027-03-01", "date_to": "2027-03-07", "branch_ids": [] }` → **202** `{ "job_id": "…" }`; `429 RATE_LIMITED` (чаще 1/ч), `403 FORBIDDEN` (не O). Аудит: `reports.recalculated`.

## 7. LAB — подробности

### 7.1. L1–L6 — лаборатории, прайс, взаиморасчёты

```json
// POST /labs
{ "type": "lab", "name": "Дентал Лаб", "bin_iin": "123456789012", "contact": "Асель", "phone": "+77272111111", "email": "lab@example.kz",
  "address": "Алматы, ул. …", "payment_terms_days": 14, "is_internal": false, "branch_ids": null }
// → 201 { "id": "lab-dental", "…": "…", "balance": "0.00", "version": 1 }

// PUT /labs/{id}/price-items   (If-Match ✔ — версия лаборатории)
{ "items": [ { "id": null, "work_type": "crown_zirconia", "name": "Коронка цирконий", "unit": "tooth", "price": "45000.00", "lead_days": 7 },
             { "id": "…", "work_type": "crown_pfm", "name": "Коронка металлокерамика", "unit": "tooth", "price": "30000.00", "lead_days": 7, "archived": true } ] }
```
Ошибки: `422 VALIDATION_ERROR` (`name` дубль; БИН/ИИН — 12 цифр с контрольной суммой; `lead_days` 1–60; `price` ≥ 0). Аудит: `lab.created|updated|archived` (diff цен).

`GET /labs/{id}/settlement?date_from=2027-03-01&date_to=2027-03-31&format=json|xlsx|pdf` → **200**
```json
{ "lab_id": "lab-dental", "period": { "from": "2027-03-01", "to": "2027-03-31" },
  "opening_balance": "20000.00",
  "accrued": [ { "lab_order_id": "…", "number": "Н-000120", "patient": { "card_number": "000512", "initials": "А. А. Б." }, "work": "Коронка цирконий", "received_at": "2027-03-04", "amount": "45000.00" },
               { "lab_order_id": "…", "number": "Н-000124", "patient": { "card_number": "000733", "initials": "С. Д." }, "work": "Вкладка", "received_at": "2027-03-18", "amount": "30000.00" } ],
  "paid": [ { "expense_id": "…", "number": "Р-000120", "expense_date": "2027-03-28", "amount": "50000.00" } ],
  "totals": { "accrued": "75000.00", "paid": "50000.00" },
  "closing_balance": "45000.00" }
```
`closing_balance > 0` — клиника должна лаборатории (LAB-005). Пациент — номер карты и инициалы (минимизация ПДн).

### 7.2. Объект `LabOrder` и L7–L10

```json
{ "id": "…", "number": "Н-000120", "lab": { "id": "lab-dental", "name": "Дентал Лаб" }, "branch_id": "…",
  "patient": { "id": "…", "card_number": "000512", "display_name": "Ахметова А. Б." }, "doctor": { "id": "…", "display_name": "Иванов А. С." },
  "treatment_plan_item_id": "…", "performed_procedure_id": null, "appointment_id": null,
  "work_type": "crown_zirconia", "teeth": [36], "shade": "A2", "material": "Цирконий", "notes": "Учесть окклюзию",
  "status": "in_work", "sent_at": "2027-02-25T07:00:00Z", "due_at": "2027-03-04T07:00:00Z", "received_at": null, "fitted_at": null,
  "overdue_days": 0, "remake_count": 0, "remake_reason": null, "cancellation_fee": "0.00",
  "items": [ { "id": "…", "price_item_id": "…", "name": "Коронка цирконий", "teeth": [36], "quantity": "1.00", "unit_price": "45000.00", "amount": "45000.00", "is_remake": false, "reverses_item_id": null } ],
  "cost": "45000.00", "files": [ { "id": "…", "name": "scan_36.stl" } ], "version": 3 }
```
`cost`, `items[].unit_price/amount` возвращаются только при `labs.lab.manage`, `finance.invoice.read` или собственном наряде врача.

`GET /lab-orders?status&lab_id&doctor_id&patient_id&branch_id&overdue=true&due=today|tomorrow|week&q` — реестр (`sort=due_at`).

```json
// POST /lab-orders   (Idempotency-Key ○)
{ "lab_id": "lab-dental", "patient_id": "…", "doctor_id": "…", "branch_id": "…", "treatment_plan_item_id": "…",
  "work_type": "crown_zirconia", "teeth": [36], "shade": "A2", "material": "Цирконий", "notes": null,
  "items": [ { "price_item_id": "…", "teeth": [36], "quantity": "1.00" } ], "file_ids": ["…"] }
```
**201** — `LabOrder` (`draft`), `warnings: [{ "code": "ACTIVE_ORDER_EXISTS", "lab_order_id": "…" }]` при наличии активного наряда у позиции.

| Ошибка | Когда |
|---|---|
| 422 `PATIENT_MISMATCH` | позиция плана/процедура другого пациента |
| 422 `VALIDATION_ERROR` | зубы вне FDI; лаборатория архивна или не работает с филиалом (`lab_id: lab_unavailable`); `shade` не из шкалы |
| 403 `FORBIDDEN` | врач (own) — пациент без его записей/плана |

`POST /lab-orders/{id}/items` после `received` — только корректировочная строка `{ "reverses_item_id": "…", "amount": "-5000.00", "reason": "Скидка лаборатории за задержку" }`.

### 7.3. L11–L18 — статусы, переделка, отмена

```json
// POST /lab-orders/{id}/send   (Idempotency-Key ✔, If-Match ✔)
{ "due_at": "2027-03-04T07:00:00Z", "send_email": true }
// POST /lab-orders/{id}/status   (If-Match ✔)
{ "to": "ready", "comment": "Лаборатория сообщила по телефону" }
// POST /lab-orders/{id}/receive   (Idempotency-Key ✔, If-Match ✔)
{ "received_at": "2027-03-04T09:30:00Z", "comment": "Комплект полный" }
// POST /lab-orders/{id}/fit
{ "fitted_at": "2027-03-06T06:00:00Z", "appointment_id": "…" }
// POST /lab-orders/{id}/remake   (Idempotency-Key ✔)
{ "reason": "clinic_impression_error", "comment": "Неточный оттиск", "due_at": "2027-03-12T07:00:00Z",
  "charge": { "price_item_id": "…", "amount": "15000.00" } }      // charge = null при reason = lab_defect
// POST /lab-orders/{id}/cancel   (Idempotency-Key ✔)
{ "reason": "Пациент отказался от лечения", "cancellation_fee": "10000.00" }
```
Ответ — `LabOrder` (**200**) + `"event": { "from_status": "ready", "to_status": "received", "at": "…" }`.

| Ошибка | Когда |
|---|---|
| 409 `STATE_CONFLICT` | переход не по диаграмме PRD §7.3 (`details.allowed`); отмена из `ready`/`received`/`fitted` |
| 422 `VALIDATION_ERROR` | `due_at ≤ sent_at`; `received_at < sent_at`; `cancellation_fee > cost`; `remake` позже `labs.remake_window_days` (`code: remake_window_expired`); `send` без строк (`items: min 1`) |
| 409 `VERSION_CONFLICT` | параллельная смена статуса |

Побочные эффекты `receive`: outbox `lab_order.received` → M11 (REP), долг лаборатории (L6), вычет зарплаты при `lab_cost_mode='deduct'` (EMP-106). `GET /lab-orders/{id}/pdf` — печатная форма; `GET /lab-orders/{id}/events` — `[ { "from_status": "sent", "to_status": "in_work", "comment": null, "created_by": {…}, "created_at": "…" } ]`. Аудит: `lab_order.created|status_changed|remake_requested|cancelled`.

## 8. EMP (зарплата) — подробности

### 8.1. P1–P5 — схемы и ставки

```json
// POST /payroll/schemes
{ "name": "Ортопед: оклад + 30 % от оплаты", "type": "mixed",
  "params": { "fixed_amount": "150000.00", "fixed_period": "month", "percent_basis": "of_paid", "default_percent": "30.00",
              "discount_mode": "after_discount", "lab_cost_mode": "reduce_base", "materials_mode": "deduct", "materials_deduct_share": "50.00",
              "participant_role": "performer", "unpaid_absence_types": ["day_off", "other"] },
  "valid_from": "2027-01-01", "valid_to": null }
// → 201 { "id": "sch-ortho", "…": "…", "version": 1, "has_accruals": false }

// PUT /payroll/schemes/{id}/rules   (If-Match ✔)
{ "rules": [ { "service_category_id": "cat-ortho", "service_id": null, "percent": "25.00", "fixed_amount": null },
             { "service_category_id": null, "service_id": "svc-hygiene", "percent": null, "fixed_amount": "3000.00" } ] }
```
`PATCH /payroll/schemes/{id}` при `has_accruals=true` → **201** новая версия схемы `{ "id": "sch-ortho-v2", "previous_version_id": "sch-ortho", "valid_from": "2027-04-01" }` (назначения переносятся на новую версию с `valid_from`); прошлые начисления не меняются (EMP-101).

```json
// POST /payroll/schemes/preview
{ "params": { "…": "как выше" }, "example": { "line_total": "135000.00", "unit_price": "150000.00", "quantity": "1.00", "lab_cost": "45000.00", "materials_cost": "3500.00", "paid_share": "1.00", "category_id": "cat-ortho" } }
// → 200 { "base": "90000.00", "rate": "25.00", "earning": "22500.00", "deductions": "-1750.00", "net": "20750.00", "explanation": "База = 135 000 − лаборатория 45 000 = 90 000; 25 % = 22 500; материалы 3 500 × 50 % = −1 750" }
```
Ошибки: `422 VALIDATION_ERROR` (EMP-101: `params.fixed_amount: required`, `percent` и `fixed_amount` одновременно — `code: rule_percent_xor_fixed`, проценты 0–100). Аудит: `payroll_scheme.*` (`is_sensitive`).

### 8.2. P6–P7 — назначения

```json
// POST /payroll/assignments
{ "employee_id": "…", "scheme_id": "sch-ortho", "participant_role": "performer", "branch_id": null, "valid_from": "2027-03-01", "valid_to": null,
  "close_previous": true }
// → 201 { "id": "…", "…": "…", "closed_assignment": { "id": "…", "valid_to": "2027-02-28" } }
// POST /payroll/assignments/{id}/close
{ "valid_to": "2027-05-31" }
```
Ошибки: `422 SCHEME_ASSIGNMENT_OVERLAP` (`details.conflicting_assignment_id`; при `close_previous=false`), `422 VALIDATION_ERROR` (`valid_from < hired_at`). Аудит: `payroll_assignment.created|closed`.

### 8.3. P8–P13 — периоды, расчёт, утверждение, расчётный лист

```json
// POST /payroll/periods
{ "branch_id": null, "period_start": "2027-03-01", "period_end": "2027-03-31" }
// → 201 { "id": "per-2027-03", "status": "open", "version": 1 }
```
`422 VALIDATION_ERROR` (`code: period_overlap`) при пересечении с существующим периодом филиала/организации.

`GET /payroll/periods/{id}` → **200**
```json
{ "id": "per-2027-03", "status": "calculated", "period_start": "2027-03-01", "period_end": "2027-03-31", "branch_id": null,
  "calculated_by": { "…": "…" }, "calculated_at": "2027-04-01T04:00:00Z", "approved_by": null, "approved_at": null,
  "totals": { "earned": "3315000.00", "deducted": "-115000.00", "total": "3200000.00", "paid": "900000.00", "payable": "2300000.00" },
  "employees": [ { "employee_id": "…", "display_name": "Иванов А. С.", "role": "doctor",
                   "earned": "167531.25", "deducted": "-1750.00", "total": "165781.25", "paid": "50000.00", "payable": "115781.25", "corrections_from_closed": "0.00" } ],
  "warnings": [ { "code": "EMPLOYEE_WITHOUT_SCHEME", "employee_id": "…", "missed_base": "84000.00" },
                { "code": "UNINVOICED_PROCEDURES", "doctor_id": "…", "amount": "18000.00" },
                { "code": "LAB_ORDERS_WITHOUT_COST", "count": 1 } ],
  "version": 5 }
```
Для D/S (own) — `employees` содержит только свою строку, `totals` не возвращаются.

```json
// POST /payroll/periods/{id}/calculate   (Idempotency-Key ✔, If-Match ✔)
{}
// → 202 { "job_id": "…", "status": "calculating" }  → WS payroll_period.updated, затем GET → status "calculated"
// POST /payroll/periods/{id}/reopen     → 200 { "status": "open" }
// POST /payroll/periods/{id}/approve    (Idempotency-Key ✔, If-Match ✔)
{ "comment": "Проверено" }
// → 200 { "status": "approved", "approved_by": {…}, "approved_at": "…", "self_approved": false, "totals_snapshot_id": "…" }
```

| Ошибка | Когда |
|---|---|
| 409 `STATE_CONFLICT` | `calculate` не из `open`/`calculated`; `approve` не из `calculated`; `reopen` не из `calculated` |
| 422 `SOD_VIOLATION` | утверждает тот, кто рассчитал, при ≥ 2 пользователях с правом |
| 409 `VERSION_CONFLICT` | период изменён (новое начисление) после просмотра |

`GET /payroll/periods/{id}/payslips/{employee_id}?format=json|pdf` → **200**
```json
{ "employee": { "id": "…", "display_name": "Иванов А. С." }, "period": { "from": "2027-03-01", "to": "2027-03-31", "status": "calculated" },
  "schemes": [ { "id": "sch-ortho", "name": "Ортопед: оклад + 30 % от оплаты" } ],
  "sections": {
    "fixed": [ { "accrual_id": "…", "source_type": "period_fixed", "description": "Оклад 22/22 дн.", "amount": "150000.00" } ],
    "percent": [
      { "accrual_id": "…", "date": "2027-03-05", "source_type": "payment_allocation", "patient": { "card_number": "000512", "initials": "А. А. Б." },
        "service": "Коронка цирконий", "tooth": 36, "line_total": "135000.00", "paid_share": "42187.50", "base": "28125.00", "rate": "25.00", "amount": "7031.25" },
      { "accrual_id": "…", "date": "2027-03-05", "source_type": "payment_allocation", "service": "Профгигиена", "line_total": "25000.00", "paid_share": "7812.50", "rate_fixed": "3000.00", "amount": "937.50" },
      { "accrual_id": "…", "date": "2027-03-10", "source_type": "payment_allocation", "service": "Коронка цирконий", "paid_share": "59062.50", "base": "39375.00", "rate": "25.00", "amount": "9843.75" },
      { "accrual_id": "…", "date": "2027-03-10", "source_type": "payment_allocation", "service": "Профгигиена", "paid_share": "10937.50", "rate_fixed": "3000.00", "amount": "1312.50" },
      { "accrual_id": "…", "date": "2027-03-25", "source_type": "refund", "service": "Коронка цирконий", "paid_share": "-8437.50", "base": "-5625.00", "rate": "25.00", "amount": "-1406.25" },
      { "accrual_id": "…", "date": "2027-03-25", "source_type": "refund", "service": "Профгигиена", "paid_share": "-1562.50", "rate_fixed": "3000.00", "amount": "-187.50" } ],
    "deductions": [ { "accrual_id": "…", "date": "2027-03-05", "source_type": "stock_write_off", "description": "Материалы процедуры 3 500,00 × 50 %", "amount": "-1750.00" } ],
    "bonuses_penalties": [],
    "corrections_from_closed_periods": [] },
  "totals": { "earned": "167531.25", "deducted": "-1750.00", "total": "165781.25",
              "payouts": [ { "id": "…", "kind": "advance", "paid_at": "2027-03-15", "amount": "50000.00" } ], "paid": "50000.00", "payable": "115781.25" },
  "forecast_of_paid": { "open_patient_debt_base": "…", "expected_amount": "…" } }
```
Совпадает с контрольным примером PRD §8.5. `403 FORBIDDEN` (`scope: own`) — чужой лист для D/S.

### 8.4. P14–P17 — начисления

`GET /payroll/accruals?period_id&employee_id&kind=earning|deduction&source_type&source_id&corrects_period_id` → `[ { "id": "…", "period_id": "…", "employee_id": "…", "kind": "earning", "source_type": "payment_allocation", "source_id": "…", "invoice_item_id": "…", "base_amount": "28125.00", "rate": "25.00", "amount": "7031.25", "occurred_at": "…", "reverses_accrual_id": null, "corrects_period_id": null, "comment": null } ]`.

```json
// POST /payroll/accruals   (Idempotency-Key ✔)
{ "period_id": "per-2027-03", "employee_id": "…", "source_type": "bonus", "amount": "20000.00", "comment": "План по имплантации выполнен" }
// source_type: bonus (amount > 0) | penalty (amount < 0) | manual (±)
// POST /payroll/accruals/{id}/reverse
{ "reason": "Премия начислена ошибочно" }
// POST /payroll/accruals/backfill   (Idempotency-Key ✔)
{ "employee_id": "…", "date_from": "2027-03-01", "date_to": "2027-03-31" }
// → 202 { "job_id": "…", "estimated_events": 42 }  — пересчёт по событиям-источникам; уже существующие начисления не дублируются (уникальный ключ DMP-FO-19)
```
Ошибки: `422 PERIOD_NOT_OPEN` (`details.next_open_period_id`), `422 VALIDATION_ERROR` (знак суммы не соответствует `source_type`; `comment` 3–500), `409 STATE_CONFLICT` (сторно автоматического начисления — только через документ-источник). Аудит: `payroll_accrual.manual_created|reversed` (`is_sensitive`).

### 8.5. P18–P20 — выплаты и «Мой заработок»

```json
// POST /payroll/payouts   (Idempotency-Key ✔)
{ "period_id": "per-2027-03", "employee_id": "…", "kind": "final", "amount": "100000.00", "method": "cash", "cash_register_id": "cr-cash" }
// → 201 { "id": "…", "number": "ЗП-000088", "kind": "final", "amount": "100000.00", "status": "completed",
//         "cash_transaction": { "id": "…", "direction": "out", "kind": "payroll" }, "employee_payable_after": "15781.25", "period_status": "approved" }
{ "period_id": "per-2027-03", "employee_id": "…", "kind": "final", "amount": "15781.25", "method": "bank_transfer", "external_ref": "п/п 412" }
// → 201 { …, "employee_payable_after": "0.00", "period_status": "paid" }   (если по всем сотрудникам выплачено)
```

| Ошибка | Когда |
|---|---|
| 422 `VALIDATION_ERROR` | `amount` > к выплате (`details.payable`); `kind=final` в `open`/`calculated`; аванс > `payroll.advance_max_percent` начисленного (`details.max_advance`) |
| 422 `SHIFT_REQUIRED` / `CASH_INSUFFICIENT` | наличная выплата |
| 409 `STATE_CONFLICT` | период `paid` |

`POST /payroll/payouts/{id}/reverse` `{ "reason": "Выплачено не тому сотруднику" }` → **201** сторно (`cash_transactions in` при наличных); период `paid → approved`. Аудит: `payroll_payout.created|reversed` (`is_sensitive`).

`GET /me/payroll` → **200** `{ "period": { "id": "…", "status": "open" }, "earned_to_date": "98000.00", "deducted_to_date": "-1750.00", "paid": "50000.00", "forecast_of_paid": "31500.00", "last_accruals": [ … 10 последних … ] }` — только для текущего пользователя-сотрудника; `404 NOT_FOUND`, если пользователь не связан с сотрудником.

## 9. События и коды ошибок раздела

### 9.1. WebSocket-события (комната пользователя / филиала)

| Событие | Когда | Получатели |
|---|---|---|
| `payment_intent.updated` | изменение статуса интента Kaspi | кассир (user room) |
| `fiscal_receipt.updated` | чек `sent`/`failed` | кассир, касса филиала |
| `refund.pending_approval` | возврат ждёт одобрения | O, M, B (user rooms) |
| `cash_shift.updated` | открытие/закрытие, расхождение | касса филиала |
| `lead.updated` / `lead.created` | изменения канбана | воронка (branch room) |
| `call.incoming` | входящий звонок | пользователь по внутреннему номеру |
| `lab_order.updated` | статус наряда | врач наряда, администраторы филиала |
| `payroll_period.updated` | расчёт завершён | O, B |
| `export.ready` | выгрузка готова | автор |

### 9.2. Коды, специфичные для раздела (дополнение к §1.7 и PRD §0.6)

| HTTP | `code` / `details.rule` | Где |
|---|---|---|
| 422 | все `details.rule` PRD §0.6 (`SHIFT_REQUIRED`, `REFUND_EXCEEDS_PAYMENT`, `ALLOCATION_EXCEEDS_UNALLOCATED`, `LAB_ORDER_REQUIRED`, `PERIOD_NOT_OPEN`, …) | FIN, INV, CRM, LAB, EMP |
| 422 | `EXTENSION_NOT_MAPPED`, `SAME_WAREHOUSE`, `INTEGRATION_NOT_CONNECTED` | INT, INV — **новые**, предлагается добавить в PRD §0.6 |
| 403 | `STEP_UP_REQUIRED` | повторная аутентификация для одобрений (FIN-017) — **новый**, добавить в §1.7 |
| 502 | `UPSTREAM_ERROR` | ошибка провайдера (Kaspi, ККМ, АТС) — **новый**, добавить в §1.7 |

### 9.3. Сводка

217 строк каталога, ≈ 245 HTTP-операций: FIN 69, INT 18 (из них 4 вебхука), INV 40, CRM 27, REP 25, LAB 18, EMP 20. Новые объекты модели данных, на которые опирается API, — DMP-FO-01…19 (PRD §10) и общие DMP-01, 03, 05, 08, 09, 17, 18, 30, 31, 33–35.
