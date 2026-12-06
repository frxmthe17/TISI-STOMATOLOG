# Карта экранов (Screen Map)

> Статус: v1.0, 2026-12-06. Автор: UX/UI-дизайн.
> Связанные документы: [ux-ui-concept.md](ux-ui-concept.md) (принципы и паттерны), [design-system.md](design-system.md) (токены и компоненты), [navigation-map.md](navigation-map.md) (переходы, меню, горячие клавиши), [interface-specification.md](interface-specification.md) (детальные спецификации экранов), [../03-product/user-roles.md](../03-product/user-roles.md) (коды прав), [../05-architecture/database-design.md](../05-architecture/database-design.md) (сущности и статусы), [../decision-log.md](../decision-log.md) (этапы, тарифы).

## 1. Соглашения

### 1.1. Идентификаторы и типы

- **ID экрана** — `SCR-<NNN>` или `SCR-<NNNN>`; сотни/тысячи соответствуют модулю (001–099 — AUTH/TEN, 100 — DASH, 200 — CAL/WL/BOOK-обработка, 300 — PAT, 400 — DENT, 500 — MED, 600 — TP, 700 — FIN, 800 — CRM/NOTIF/задачи, 900 — INV, 1000 — EMP, 1100 — BR, 1200 — REP, 1300 — SET/SVC, 1400 — BOOK публичная, 1500 — глобальные оверлеи, 1600 — LAB, 1700 — DOC/подпись). ID не переиспользуются; удалённый экран помечается «упразднён».
- **Тип**: `page` — отдельная страница с собственным URL; `tab` — вкладка страницы (собственный дочерний маршрут); `drawer` — боковая панель поверх страницы (адресуема query-параметром, чтобы ссылку можно было переслать); `modal` — диалог (не адресуем, кроме явно указанных); `overlay` — глобальный слой (поиск, уведомления); `popover` — всплывающая панель у элемента.
- **Фаза**: A — MVP (мес. 1–5), B — Growth (мес. 6–9), C — Enterprise (мес. 10–12+) — по [WRITER-BRIEF](../../research/WRITER-BRIEF.md) и D-012.
- **Требования** — префиксы D-009 на уровне модуля (`CAL-*`, `PAT-*`…). PRD пишется параллельно в `docs/03-product/prd/`; точные номера требований проставляются при его утверждении (см. «Открытые вопросы»).

### 1.2. Обозначение ролей

`O` owner, `M` manager, `A` admin, `D` doctor, `S` assistant, `B` accountant, `K` storekeeper. Суффикс — ограничение: `D(own)` — только свои объекты, `A(ro)` — только чтение, `B(fin)` — только финансовые данные. Источник истины — права в [user-roles.md](../03-product/user-roles.md); колонка «Права» содержит право, необходимое для открытия экрана (`meta.permission` маршрута). Отсутствие права → пункт меню скрыт, прямой переход по URL → экран SCR-010 (403). Отсутствие функции в тарифе → экран показывается с заглушкой «Доступно на тарифе …» (паттерн *Upsell-заглушка*, [ux-ui-concept.md §4.14](ux-ui-concept.md)), а не 403.

### 1.3. Маршрутизация (Vue Router)

- Приложение кабинета `apps/web`: история `createWebHistory()`, базовый путь `/`. Публичная запись — отдельное приложение `apps/booking` (`book.tisi.kz/<slug>`), см. §16.
- Каждый маршрут имеет `name` в точечной нотации (`patients.detail.chart`) и `meta`:

```ts
// apps/web/src/router/types.ts
declare module 'vue-router' {
  interface RouteMeta {
    layout: 'app' | 'auth' | 'focus' | 'kiosk' | 'print';   // каркас страницы
    permission?: PermissionCode | PermissionCode[];          // любое из списка
    feature?: FeatureCode;                                   // platform.features.code
    title: string;                                           // ключ i18n для <title> и breadcrumbs
    breadcrumb?: (route) => BreadcrumbItem[];
    screenId: `SCR-${string}`;                               // для аналитики и e2e
    keepAlive?: boolean;                                     // календарь, списки
    branchScoped?: boolean;                                  // перезагрузка данных при смене филиала
  }
}
```

- Филиал **не** входит в путь (хранится в `memberships.last_branch_id` и заголовке `X-Branch-Id`, см. API §1.4); глубокие ссылки на объекты филиала автоматически переключают филиал, если он доступен пользователю (см. navigation-map.md §4).
- Состояние фильтров и вида — в query (`?view=week&date=2026-12-07&resource=chairs`), чтобы ссылки были воспроизводимыми.
- Ленивые чанки по модулям: `() => import('@/modules/calendar/pages/CalendarPage.vue')`.

### 1.4. Каркасы (layouts)

| layout | Где | Состав |
|---|---|---|
| `auth` | вход, регистрация, сброс пароля, приглашение | Центрированная колонка 400 px, логотип, переключатель языка; без сайдбара |
| `app` | все рабочие экраны | Сайдбар + шапка + область контента (ux-ui-concept.md §3) |
| `focus` | приём пациента, онбординг, конструктор плана в полноэкранном режиме, презентация плана | Шапка-«лента» пациента/процесса, без сайдбара, кнопка «Выйти из режима» (`Esc`) |
| `kiosk` | подпись пациентом на планшете, онлайн-анкета в клинике | Без навигации, блокировка выхода PIN-кодом сотрудника |
| `print` | печатные формы, предпросмотр PDF | A4, без интерактивных элементов |

## 2. Сводка

| Модуль | Экранов | A | B | C |
|---|---|---|---|---|
| AUTH / TEN (вход, регистрация, онбординг, ошибки) | 13 | 13 | 0 | 0 |
| DASH | 8 | 6 | 1 | 1 |
| CAL / WL / BOOK-обработка | 13 | 12 | 1 | 0 |
| PAT | 19 | 19 | 0 | 0 |
| DENT | 6 | 4 | 2 | 0 |
| MED | 9 | 8 | 1 | 0 |
| TP | 6 | 6 | 0 | 0 |
| FIN | 14 | 14 | 0 | 0 |
| CRM / NOTIF / задачи | 9 | 3 | 6 | 0 |
| INV | 10 | 0 | 10 | 0 |
| EMP / зарплата | 9 | 6 | 3 | 0 |
| BR | 3 | 3 | 0 | 0 |
| REP | 14 | 8 | 5 | 1 |
| SET / SVC | 26 | 21 | 2 | 3 |
| BOOK (публичная) | 8 | 7 | 1 | 0 |
| Глобальные оверлеи | 8 | 8 | 0 | 0 |
| LAB | 3 | 0 | 3 | 0 |
| DOC / подпись | 3 | 3 | 0 | 0 |
| **Итого** | **181** | **141** | **35** | **5** |

> Из 181 экрана 112 — самостоятельные страницы/вкладки, остальные — drawer/modal/overlay со своим состоянием и спецификацией.

## 3. Аутентификация, регистрация, онбординг (AUTH, TEN, SUB)

| ID | Экран | Тип | Маршрут (`name`) | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-001 | Вход | page | `/login` (`auth.login`) | все (гость) | — | A | AUTH-* (вход, защита от перебора) |
| SCR-002 | Подтверждение входа 2FA (TOTP / код восстановления) | page | `/login/mfa` (`auth.mfa`) | все | — | A | AUTH-* (2FA) |
| SCR-003 | Восстановление пароля — запрос ссылки | page | `/forgot-password` (`auth.forgot`) | гость | — | A | AUTH-* |
| SCR-004 | Новый пароль по ссылке | page | `/reset-password/:token` (`auth.reset`) | гость | — | A | AUTH-* |
| SCR-005 | Подтверждение email (результат перехода по ссылке) | page | `/verify-email/:token` (`auth.verify`) | гость/все | — | A | AUTH-* |
| SCR-006 | Принятие приглашения (создание пароля или вход существующим аккаунтом) | page | `/invite/:token` (`auth.invite`) | приглашённый | — | A | AUTH-*, RBAC-* |
| SCR-007 | Выбор организации (если членств > 1) | page | `/select-organization` (`auth.selectOrg`) | все | — | A | TEN-*, AUTH-* |
| SCR-008 | Регистрация клиники — шаг 1 «Аккаунт» | page | `/signup` (`auth.signup`) | гость | — | A | AUTH-*, TEN-* |
| SCR-009 | Мастер онбординга (шаги 2–6: клиника → филиал и кресла → команда → прайс → перенос данных → готово) | page (`focus`) | `/onboarding/:step(clinic\|branch\|team\|services\|import\|done)` (`onboarding.step`) | O | `org.settings.update` | A | TEN-*, BR-*, EMP-*, SVC-*, SET-* (импорт) |
| SCR-010 | Нет доступа (403) | page | `/forbidden` (`error.403`) | все | — | A | RBAC-* |
| SCR-011 | Не найдено (404) | page | `/:pathMatch(.*)*` (`error.404`) | все | — | A | NFR-* |
| SCR-012 | Подписка не активна (режим «только чтение и экспорт») | page + баннер | `/billing-required` (`error.billing`) | все; действия — O | — | A | SUB-* |
| SCR-013 | Технические работы / сервис недоступен (503, 500) | page | `/maintenance` (`error.maintenance`) | все | — | A | NFR-* |

## 4. Дашборды (DASH)

Один маршрут `/dashboard` (`dashboard`) рендерит вариант по ролям пользователя: при нескольких ролях — переключатель вариантов в шапке страницы (сохраняется в `localStorage`).

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-101 | Дашборд владельца (мобильный приоритет) | page | `/dashboard?v=owner` | O, M | `dashboard.owner.read` | A | DASH-*, REP-* |
| SCR-102 | Дашборд управляющего | page | `/dashboard?v=manager` | M, O | `dashboard.owner.read` + `reports.operational.read` | A | DASH-* |
| SCR-103 | Дашборд администратора («Ресепшн сегодня») | page | `/dashboard?v=admin` | A, M, O | `appointments.appointment.read` | A | DASH-*, CAL-*, BOOK-*, FIN-* |
| SCR-104 | Дашборд врача («Мой день») | page | `/dashboard?v=doctor` | D, S (для своего врача) | `appointments.appointment.read` | A | DASH-*, MED-*, TP-* |
| SCR-105 | Дашборд бухгалтера (финансовый) | page | `/dashboard?v=finance` | B, O, M | `finance.reports.read` | A | DASH-*, FIN-* |
| SCR-106 | Дашборд ассистента (расписание своего врача, подготовка) | page | `/dashboard?v=assistant` | S | `appointments.appointment.read` | A | DASH-* |
| SCR-107 | Дашборд склада | page | `/dashboard?v=inventory` | K, M, O | `inventory.item.read` | B | DASH-*, INV-* |
| SCR-108 | Сетевая аналитика (сравнение филиалов) | page | `/analytics/network` (`analytics.network`) | O, M | `dashboard.owner.read`, feature `multi_branch_analytics` | C | DASH-*, REP-* |

## 5. Календарь, запись, лист ожидания, заявки (CAL, WL, BOOK)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-201 | Календарь — день (колонки по врачам или креслам) | page | `/calendar?view=day&date=&resource=doctors\|chairs` (`calendar`) | O M A D S B(ro) | `appointments.appointment.read` | A | CAL-* |
| SCR-202 | Календарь — неделя (один ресурс × 7 дней или все ресурсы × N дней) | page | `/calendar?view=week` | O M A D S B(ro) | то же | A | CAL-* |
| SCR-203 | Календарь — месяц (загрузка по дням, без блоков записей) | page | `/calendar?view=month` | O M A D S | то же | A | CAL-* |
| SCR-204 | Список записей (таблица с фильтрами, экспорт) | page | `/appointments` (`appointments.list`) | O M A D(own) S | то же | A | CAL-* |
| SCR-205 | Быстрое создание записи | popover | в календаре (без URL) | O M A D(own) S | `appointments.appointment.create` | A | CAL-*, PAT-* (создание на лету) |
| SCR-206 | Запись — просмотр и редактирование | drawer | `?appointment=:id` на любом экране; прямой `/appointments/:id` (`appointments.detail`) | O M A D(own) S | `appointments.appointment.read` | A | CAL-*, FIN-*, MED-* |
| SCR-207 | Отмена / неявка / перенос с причиной | modal | — | O M A D(own) | `appointments.appointment.cancel` / `.update` | A | CAL-* |
| SCR-208 | Поиск свободных окон | drawer | `/calendar?panel=slots` | O M A D S | `appointments.appointment.read` | A | CAL-* |
| SCR-209 | Блокировка времени (создание/редактирование) | modal | — | O M A D(own) | `appointments.block.manage` | A | CAL-* |
| SCR-210 | Лист ожидания | page + боковая панель календаря | `/waitlist` (`waitlist`); панель `/calendar?panel=waitlist` | O M A D(own) | `appointments.waitlist.manage` | A (Should) | WL-* |
| SCR-211 | Заявки онлайн-записи (входящие) | page + панель | `/booking-requests` (`booking.requests`); панель `/calendar?panel=requests` | O M A | `booking.request.manage` | A (Should) | BOOK-* |
| SCR-212 | Разрешение конфликта записи (409) | modal | — | O M A D S | — | A | CAL-* |
| SCR-213 | Повторные визиты (recall) — очередь обзвона | page | `/recalls` (`recalls`) | O M A D(own) | `recalls.recall.manage` | B | CRM-*, NOTIF-* |

## 6. Пациенты (PAT)

Карточка пациента — страница с шапкой-«лентой» (sticky patient header) и вкладками; каждая вкладка — дочерний маршрут `patients.detail.*`.

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-301 | Список пациентов | page | `/patients` (`patients.list`) | O M A D(own) S B(fin) | `patients.patient.read` | A | PAT-* |
| SCR-302 | Новый пациент (короткая форма + проверка дублей) | drawer | `/patients?new=1`; из любого места — `Alt+N` | O M A D S | `patients.patient.create` | A | PAT-* |
| SCR-303 | Карточка — «Обзор» | tab | `/patients/:id` (`patients.detail.overview`) | O M A D(own) S B(fin) | `patients.patient.read` | A | PAT-* |
| SCR-304 | Карточка — «Лента» (хронология всех событий) | tab | `/patients/:id/timeline` (`patients.detail.timeline`) | O M A D(own) S | `patients.patient.read` | A | PAT-*, AUD-* |
| SCR-305 | Карточка — «Визиты» | tab | `/patients/:id/visits` (`patients.detail.visits`) | O M A D(own) S | `appointments.appointment.read` | A | PAT-*, CAL-* |
| SCR-306 | Карточка — «Зубная формула» | tab | `/patients/:id/chart` (`patients.detail.chart`) | O M A(ro) D(own) S | `dental.chart.read` | A | DENT-* |
| SCR-307 | Карточка — «Медзаписи» | tab | `/patients/:id/records` (`patients.detail.records`) | O M D(own) S | `medical.record.read` | A | MED-* |
| SCR-308 | Карточка — «Планы лечения» | tab | `/patients/:id/plans` (`patients.detail.plans`) | O M A D(own) S B | `treatment.plan.read` | A | TP-* |
| SCR-309 | Карточка — «Финансы» (счета, оплаты, баланс, депозит, лицевой счёт) | tab | `/patients/:id/finance` (`patients.detail.finance`) | O M A D(own, без итогов) B | `finance.invoice.read` | A | FIN-* |
| SCR-310 | Карточка — «Файлы и снимки» | tab | `/patients/:id/files` (`patients.detail.files`) | O M A D(own) S | `patients.file.read` | A | FILE-* |
| SCR-311 | Карточка — «Документы» (согласия, договоры, акты) | tab | `/patients/:id/documents` (`patients.detail.documents`) | O M A D(own) S B | `documents.document.read` | A | DOC-* |
| SCR-312 | Карточка — «Анамнез» (анкета здоровья, версии) | tab | `/patients/:id/anamnesis` (`patients.detail.anamnesis`) | O M D(own) S; A — только ввод | `patients.anamnesis.read` | A | PAT-* |
| SCR-313 | Карточка — «Сообщения» (журнал коммуникаций, ручная отправка) | tab | `/patients/:id/messages` (`patients.detail.messages`) | O M A D(own) | `comms.message.read` | A | NOTIF-* |
| SCR-314 | Карточка — «Профиль» (демография, контакты, представители, согласия, теги) | tab | `/patients/:id/profile` (`patients.detail.profile`) | O M A D(own) S(ro) | `patients.patient.read`; правка — `.update` | A | PAT-* |
| SCR-315 | Карточка — «История изменений» (аудит по пациенту) | tab | `/patients/:id/history` (`patients.detail.history`) | O M | `org.audit.read` | A | AUD-* |
| SCR-316 | Возможные дубли (реестр пар) | page | `/patients/duplicates` (`patients.duplicates`) | O M | `patients.patient.merge` | A | PAT-* |
| SCR-317 | Мастер объединения пациентов | page (`focus`) | `/patients/merge?survivor=:id&merged=:id` (`patients.merge`) | O M | `patients.patient.merge` | A | PAT-*, AUD-* |
| SCR-318 | Просмотрщик снимков (лайтбокс, сравнение до/после) | overlay | `?file=:fileId` на вкладках карточки | O M A* D(own) S | `patients.file.read` | A | FILE-* |
| SCR-319 | Медицинские предупреждения — редактор | drawer | `?alerts=edit` на карточке | O M A D(own) S | `patients.alert.manage` | A | PAT-* |

\* Категории `xray`/`cbct` для A — по настройке `admins_see_xray`.

## 7. Зубная формула (DENT)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-401 | Формула — рабочий режим (полноэкранный, для планшета) | page (`focus`) | `/patients/:id/chart/focus` (`dental.focus`) | O D(own) S | `dental.chart.write` | A | DENT-* |
| SCR-402 | Панель зуба (состояния, история, файлы зуба, действия) | drawer (внутри формулы) | `?tooth=16` | как SCR-306 | `dental.chart.read` | A | DENT-*, FILE-* |
| SCR-403 | Аннулирование ошибочной отметки | modal | — | O D(own) | `dental.chart.correct` | A | DENT-*, AUD-* |
| SCR-404 | Печать / экспорт формулы (PDF) | page (`print`) | `/patients/:id/chart/print?at=` (`dental.print`) | как SCR-306 | `dental.chart.read` | A | DENT-*, DOC-* |
| SCR-405 | Пародонтограмма | page (`focus`) | `/patients/:id/perio/:chartId?` (`dental.perio`) | O D(own) S | `dental.chart.write` | B | DENT-* (perio) |
| SCR-406 | Сравнение формул на две даты | drawer | `?compare=2026-03-01,2026-12-06` | как SCR-306 | `dental.chart.read` | B | DENT-* |

## 8. Медицинская карта, приём (MED)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-501 | Приём пациента — рабочее место врача (медзапись + формула + услуги + план) | page (`focus`) | `/visits/:appointmentId` (`visit.workspace`) | D(own) S | `medical.record.write` | A | MED-*, DENT-*, TP-*, FIN-* (выполненные услуги) |
| SCR-502 | Редактор медзаписи (вне визита: консультация, выписка) | page | `/patients/:id/records/new?type=`, `/patients/:id/records/:recordId/edit` (`records.edit`) | D(own) S | `medical.record.write` | A | MED-* |
| SCR-503 | Просмотр медзаписи (подписанной), версии и различия | page | `/patients/:id/records/:recordId` (`records.view`) | O M D(own) S | `medical.record.read` | A | MED-*, AUD-* |
| SCR-504 | Исправление подписанной записи (amendment) | modal + режим редактора | — | D(own) | `medical.record.amend` | A | MED-* |
| SCR-505 | Подписание (PIN; ЭЦП NCALayer — фаза B) | modal | — | D(own) | `medical.record.sign` | A (PIN) / B (ЭЦП) | MED-*, DOC-* |
| SCR-506 | Пометка «Внесено ошибочно» | modal | — | O D(own) | `medical.record.mark_error` | A | MED-* |
| SCR-507 | Неподписанные медзаписи (мои черновики) | page | `/records/unsigned` (`records.unsigned`) | D(own); O M — все | `medical.record.write` / `.read` | A | MED-* |
| SCR-508 | Отметки ассистента на подтверждение | page | `/records/pending-confirmation` (`records.pending`) | D(own) | `dental.chart.write` | A | DENT-*, MED-*, TP-* |
| SCR-509 | Сравнение версий анамнеза | drawer | `?anamnesisCompare=v3,v4` | O M D(own) S | `patients.anamnesis.read` | B | PAT-* |

## 9. Планы лечения (TP)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-601 | Конструктор плана (формула + этапы + позиции + варианты) | page (`focus`) | `/patients/:id/plans/new`, `/patients/:id/plans/:planId/edit` (`plans.edit`) | O D(own) S | `treatment.plan.write` | A | TP-*, DENT-*, SVC-* |
| SCR-602 | Просмотр плана, сравнение вариантов, ревизии | page | `/patients/:id/plans/:planId` (`plans.view`) | O M A D(own) S B | `treatment.plan.read` | A | TP-* |
| SCR-603 | Презентация плана пациенту (планшет, крупный шрифт, без внутренних цен/себестоимости) | page (`focus`) | `/patients/:id/plans/:planId/present` (`plans.present`) | O M A D(own) | `treatment.plan.present` | A | TP-* |
| SCR-604 | Принятие плана (выбор варианта, подпись пациента) | modal → `kiosk` | — | O M A D(own) | `treatment.plan.accept` | A | TP-*, DOC-* |
| SCR-605 | Реестр планов клиники (непринятые, в работе, прерванные) | page | `/treatment-plans` (`plans.registry`) | O M A D(own) | `treatment.plan.read` | A | TP-*, CRM-* |
| SCR-606 | Перенос/откладывание позиции, смена исполнителя | modal | — | O D(own) | `treatment.plan.write` | A | TP-* |

## 10. Финансы (FIN)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-701 | Касса — рабочее место (к оплате сегодня, смена, быстрый приём оплаты) | page | `/finance/cashdesk` (`finance.cashdesk`) | O M A B | `finance.payment.create` | A | FIN-* |
| SCR-702 | Оформление оплаты (checkout: счёт, способы, сдача, депозит, чек) | drawer | `?checkout=:invoiceId` или `?checkout=patient:<id>` | O M A B | `finance.payment.create` | A | FIN-* |
| SCR-703 | Счета (реестр) | page | `/finance/invoices` (`finance.invoices`) | O M A D(own) B | `finance.invoice.read` | A | FIN-* |
| SCR-704 | Счёт — детали, проведение, отмена, печать | page | `/finance/invoices/:id` (`finance.invoice`) | O M A D(own) B | `finance.invoice.read` | A | FIN-*, DOC-* |
| SCR-705 | Оплаты (реестр) | page | `/finance/payments` (`finance.payments`) | O M A D(own) B | `finance.payment.read` | A | FIN-* |
| SCR-706 | Возврат — оформление | modal | — | O M A B | `finance.refund.create` | A | FIN-* |
| SCR-707 | Возвраты и одобрения | page | `/finance/refunds` (`finance.refunds`) | O M A B | `finance.refund.create` / `.approve` | A | FIN-* |
| SCR-708 | Кассовые смены (реестр) | page | `/finance/shifts` (`finance.shifts`) | O M A B | `finance.cash_shift.manage` | A | FIN-* |
| SCR-709 | Смена — открытие, движение, инкассация, закрытие с пересчётом | page / modal | `/finance/shifts/:id` (`finance.shift`) | O M A B | `finance.cash_shift.manage` | A | FIN-* |
| SCR-710 | Долги и депозиты | page | `/finance/debts` (`finance.debts`) | O M A B | `finance.invoice.read` | A | FIN-* |
| SCR-711 | Расходы | page | `/finance/expenses` (`finance.expenses`) | O M A(лимит) B | `finance.expense.manage` | A | FIN-* |
| SCR-712 | Финансовая сводка (доходы/расходы/сальдо за период) | page | `/finance/overview` (`finance.overview`) | O M B | `finance.reports.read` | A | FIN-*, REP-* |
| SCR-713 | Фискальные чеки (статусы отправки, повтор) | page | `/finance/receipts` (`finance.receipts`) | O M A B | `finance.payment.read`, feature фискализации | A (Should) | FIN-*, INT-* |
| SCR-714 | Списание безнадёжного долга | modal | — | O B | `finance.balance.write_off` | A | FIN-* |

## 11. CRM, задачи, коммуникации (CRM, NOTIF)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-801 | Воронка лидов (канбан) | page | `/crm` (`crm.board`) | O M A | `crm.lead.read`, feature `crm` | B | CRM-* |
| SCR-802 | Лид — карточка | drawer | `/crm?lead=:id` | O M A | `crm.lead.read` | B | CRM-* |
| SCR-803 | Лиды — таблица | page | `/crm/leads` (`crm.leads`) | O M A | `crm.lead.read` | B | CRM-* |
| SCR-804 | Задачи (мои / филиала / все) | page | `/tasks` (`tasks`) | все | `tasks.task.read` | A (Should) | CRM-*, NOTIF-* |
| SCR-805 | Задача — карточка | drawer | `/tasks?task=:id`, `?task=:id` глобально | все | `tasks.task.read` | A (Should) | CRM-* |
| SCR-806 | Журнал сообщений (исходящие/входящие, статусы доставки) | page | `/communications` (`comms.log`) | O M A D(own) | `comms.message.read` | A | NOTIF-* |
| SCR-807 | Массовые рассылки (кампании) | page | `/communications/campaigns` (`comms.campaigns`) | O M | `comms.campaign.send` | B | NOTIF-*, CRM-* |
| SCR-808 | Мастер кампании (сегмент → шаблон → расписание → проверка согласий) | page (`focus`) | `/communications/campaigns/new` | O M | `comms.campaign.send` | B | NOTIF-* |
| SCR-809 | Продажа планов лечения (воронка «план → принятие → лечение → прервал») | page | `/crm?pipeline=treatment_plan_sales` | O M A | `crm.lead.read`, feature `crm` | B | CRM-*, TP-* |

## 12. Склад (INV, фаза B)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-901 | Остатки (по складам, партии, сроки годности, ниже минимума) | page | `/inventory` (`inventory.stock`) | O M A(ro) D(ro) S(ro) K | `inventory.item.read`, feature `inventory` | B | INV-* |
| SCR-902 | Номенклатура | page | `/inventory/items` (`inventory.items`) | O M K | `inventory.item.manage` | B | INV-* |
| SCR-903 | Карточка товара (единицы, нормы, партии, движения) | drawer | `/inventory/items?item=:id` | O M K | `inventory.item.read` | B | INV-* |
| SCR-904 | Приход (документ поступления) | page | `/inventory/receipts/new` (`inventory.receipt`) | O M K | `inventory.movement.create` | B | INV-* |
| SCR-905 | Списание вручную / корректировка списания по процедуре | modal | — | O M S(own) K | `inventory.movement.create` | B | INV-* |
| SCR-906 | Перемещения между складами/филиалами | page | `/inventory/transfers`, `/inventory/transfers/:id` | O M K | `inventory.movement.create` | B | INV-*, BR-* |
| SCR-907 | Инвентаризация (сессия подсчёта, сканер штрихкодов) | page (`focus` на планшете) | `/inventory/counts/:id` (`inventory.count`) | O M K | `inventory.count.manage` | B | INV-* |
| SCR-908 | Заказы поставщикам | page | `/inventory/purchase-orders`, `/:id` | O M B K | `inventory.purchase.manage` | B | INV-* |
| SCR-909 | Поставщики | page | `/inventory/suppliers` | O M B K | `inventory.purchase.manage` | B | INV-* |
| SCR-910 | Журнал движений | page | `/inventory/movements` | O M K | `inventory.item.read` | B | INV-*, AUD-* |

## 13. Сотрудники, графики, зарплата (EMP)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-1001 | Сотрудники (список) | page | `/staff` (`staff.list`) | O M A D S B K (список) | `staff.employee.read` | A | EMP-* |
| SCR-1002 | Карточка сотрудника (профиль, роли и филиалы, график, онлайн-запись, KPI) | page | `/staff/:id` (`staff.detail`) | O M; прочие — профиль коллеги (ro) | `staff.employee.read`; правка — `.manage` | A | EMP-*, RBAC-* |
| SCR-1003 | Приглашение сотрудника | modal | — | O M | `staff.invitation.manage` | A | EMP-*, AUTH-* |
| SCR-1004 | Графики работы (сетка смен на 2–4 недели, шаблоны) | page | `/staff/schedules` (`staff.schedules`) | O M A* D(own)* | `staff.schedule.read`; правка — `.manage` | A | EMP-*, CAL-* |
| SCR-1005 | Отсутствия (отпуска, больничные) и конфликт с записями | page + modal | `/staff/absences` (`staff.absences`) | O M A* D(own)* | `staff.schedule.manage` | A | EMP-*, CAL-* |
| SCR-1006 | Мастер разрешения конфликтов отсутствия с записями | modal | — | O M A* | `staff.schedule.manage` + `appointments.appointment.update` | A | EMP-*, CAL-* |
| SCR-1007 | Зарплата — периоды и начисления | page | `/payroll` (`payroll.periods`) | O B; M(ro); D S — свои | `payroll.accrual.read`, feature `payroll` | B | EMP-* (payroll) |
| SCR-1008 | Расчётный лист сотрудника | page | `/payroll/:periodId/:employeeId` | O B; D S — свой | `payroll.accrual.read` | B | EMP-* |
| SCR-1009 | Схемы зарплаты | page | `/settings/payroll-schemes` | O B | `payroll.scheme.manage` | B | EMP-* |

\* По настройкам `admins_manage_schedules`, `doctors_manage_own_schedule`.

## 14. Филиалы (BR)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-1101 | Филиалы (список, архив) | page | `/settings/branches` (`branches.list`) | O M | `branches.branch.manage` | A | BR-* |
| SCR-1102 | Филиал — настройки (реквизиты, часы, закрытия, кассы, онлайн-запись) | page | `/settings/branches/:id` (`branches.detail`) | O M | `branches.branch.manage` | A | BR-*, FIN-*, BOOK-* |
| SCR-1103 | Кабинеты и кресла филиала | tab | `/settings/branches/:id/chairs` | O M | `branches.branch.manage` | A | BR-* |

## 15. Отчёты (REP)

Все отчёты используют общий шаблон «Отчёт» (фильтры периода/филиала/врача → KPI-плитки → график → таблица → экспорт), см. interface-specification.md §Отчёты.

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-1201 | Каталог отчётов | page | `/reports` (`reports`) | O M A D B K | любое `reports.*` | A | REP-* |
| SCR-1202 | Выручка и оплаты (по дням, способам оплаты, врачам, филиалам) | page | `/reports/revenue` | O M B | `reports.financial.read` | A | REP-*, FIN-* |
| SCR-1203 | Кассовый отчёт за день/период | page | `/reports/cash` | O M A B | `finance.cash_shift.manage` | A | REP-*, FIN-* |
| SCR-1204 | Загрузка врачей и кресел | page | `/reports/utilization` | O M A D(own) | `reports.operational.read` | A | REP-*, CAL-* |
| SCR-1205 | Записи: отмены, неявки, опоздания, источники записи | page | `/reports/appointments` | O M A D(own) | `reports.operational.read` | A | REP-*, CAL-* |
| SCR-1206 | Пациенты: новые/повторные, удержание | page | `/reports/patients` | O M | `reports.operational.read` | A | REP-*, PAT-* |
| SCR-1207 | Дебиторская задолженность (aging) | page | `/reports/receivables` | O M B | `reports.financial.read` | A | REP-*, FIN-* |
| SCR-1208 | Услуги без счёта (контроль утечек) | page | `/reports/unbilled` | O M B | `reports.financial.read` | A | REP-*, FIN-* |
| SCR-1209 | Конверсия планов лечения | page | `/reports/treatment-plans` | O M D(own) | `reports.clinical.read` | B | REP-*, TP-* |
| SCR-1210 | Эффективность врачей (выручка, средний чек, планы) | page | `/reports/doctors` | O M; D — свои | `reports.operational.read` | B | REP-* |
| SCR-1211 | Источники пациентов и маркетинг | page | `/reports/sources` | O M | `reports.operational.read` | B | REP-*, CRM-* |
| SCR-1212 | Склад: оборот, списания, сроки годности | page | `/reports/inventory` | O M K | `inventory.item.read` | B | REP-*, INV-* |
| SCR-1213 | Клинические: диагнозы и услуги | page | `/reports/clinical` | O M D(own) | `reports.clinical.read` | B | REP-*, MED-* |
| SCR-1214 | BI-выгрузка (расписание выгрузок) | page | `/reports/bi-export` | O | `reports.export`, feature `bi_export` | C | REP-*, INT-* |

## 16. Настройки и справочники (SET, SVC, RBAC, SUB, AUD, INT)

Раздел настроек — двухколоночный: слева вертикальная навигация по группам (Личные, Клиника, Работа, Финансы, Коммуникации, Данные и безопасность), справа содержимое.

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-1301 | Мой профиль (имя, фото, язык, тема, плотность) | page | `/settings/profile` | все | — | A | SET-*, I18N-* |
| SCR-1302 | Безопасность (пароль, 2FA, активные сессии, выход везде) | page | `/settings/security` | все | — | A | AUTH-* |
| SCR-1303 | Мои уведомления (типы × каналы) | page | `/settings/notifications` | все | — | A | NOTIF-* |
| SCR-1304 | Организация (название, реквизиты, логотип, язык, часовой пояс, валюта) | page | `/settings/organization` | O M; прочие — ro | `org.settings.update` | A | TEN-*, SET-* |
| SCR-1305 | Политики клиники (видимость пациентов, подпись, лимиты скидок, обязательные поля) | page | `/settings/policies` | O M | `org.settings.update` | A | SET-*, RBAC-* |
| SCR-1306 | Роли и права (матрица) | page | `/settings/roles`, `/settings/roles/:id` | O | `rbac.role.manage` (кастомные — feature `custom_roles`) | A / C (кастомные) | RBAC-* |
| SCR-1307 | Прайс-лист (дерево категорий, услуги) | page | `/settings/services` (`services`) | O M; прочие — ro | `services.price.read`; правка — `.manage` | A | SVC-* |
| SCR-1308 | Услуга — редактор (цены по прайс-листам, длительность, привязка к зубу, эффект на формуле, онлайн-запись) | drawer | `/settings/services?service=:id` | O M | `services.price.manage` | A | SVC-*, DENT-* |
| SCR-1309 | Прайс-листы (основной, детский, по филиалам; история цен) | page | `/settings/price-lists` | O M | `services.price.manage` | A | SVC-* |
| SCR-1310 | Онлайн-запись — настройки (виджет, услуги, врачи, ссылка, QR, предпросмотр) | page | `/settings/online-booking` | O M | `booking.settings.manage` | A (Should) | BOOK-* |
| SCR-1311 | Каналы сообщений (WhatsApp Cloud API, SMS, Telegram-бот, email; каскад) | page | `/settings/channels` | O M | `org.integrations.manage` | A | NOTIF-*, INT-* |
| SCR-1312 | Шаблоны сообщений (ru/kk/en, переменные, предпросмотр) | page | `/settings/message-templates` | O M | `comms.template.manage` | A | NOTIF-* |
| SCR-1313 | Автоматизации (напоминания/подтверждения — A; правила с условиями — B) | page | `/settings/automations` | O M | `comms.automation.manage` | A / B | NOTIF-* |
| SCR-1314 | Шаблоны документов (согласия, договоры, акты; переменные; версии) | page | `/settings/document-templates` | O M | `documents.template.manage` | A | DOC-* |
| SCR-1315 | Финансы: кассы, способы оплаты, скидочные программы, лимиты, фискализация | page | `/settings/finance` | O M B | `finance.settings.manage` | A | FIN-* |
| SCR-1316 | Медицина: шаблоны медзаписей, фразы, анкеты анамнеза, свои диагнозы | page | `/settings/medical` | O M; D — личные фразы/шаблоны | `medical.template.manage` | A | MED-* |
| SCR-1317 | Справочники (источники, причины отмены, причины отказа, теги, типы отсутствий) | page | `/settings/dictionaries` | O M | `org.settings.update` | A | SET-* |
| SCR-1318 | Импорт данных (Excel / Dentist Plus / прочее: загрузка → сопоставление → проверка → импорт → откат) | page (`focus`) | `/settings/import`, `/settings/import/:importId` | O M | `org.import.run` | A | SET-* (импорт), PAT-*, SVC-* |
| SCR-1319 | Экспорт данных (полный архив, по разделам) | page | `/settings/export` | O | `org.export.full` | A | SET-*, AUD-* |
| SCR-1320 | Подписка, тариф, счета платформы | page | `/settings/billing` | O | `org.subscription.manage` | A | SUB-* |
| SCR-1321 | Журнал аудита | page | `/settings/audit` | O M | `org.audit.read` | A | AUD-* |
| SCR-1322 | Доступ поддержки | page | `/settings/support-access` | O | `org.support_access.manage` | A | AUD-*, SEC-* |
| SCR-1323 | Интеграции (Kaspi Pay, Webkassa, телефония, 2GIS) | page | `/settings/integrations` | O M | `org.integrations.manage` | B | INT-* |
| SCR-1324 | Лаборатории (справочник) | page | `/settings/labs` | O M | `labs.lab.manage`, feature `labs` | B | LAB-* |
| SCR-1325 | API-ключи и вебхуки | page | `/settings/developers` | O | `org.integrations.manage`, feature `api_access` | C | INT-* |
| SCR-1326 | Единый вход (SSO) | page | `/settings/sso` | O | `org.settings.update`, feature `sso` | C | AUTH-* |

## 17. Публичная онлайн-запись (BOOK, приложение `apps/booking`)

Хост `book.tisi.kz`; маршруты относительно `/:orgSlug`. Без авторизации; язык — `?lang=ru|kk|en` или по браузеру.

| ID | Экран | Тип | Маршрут | Аудитория | Фаза | Требования |
|---|---|---|---|---|---|---|
| SCR-1401 | Клиника и выбор филиала (список/карта) | page | `/:orgSlug` | пациент | A (Should) | BOOK-* |
| SCR-1402 | Выбор услуги или «просто консультация» | page (шаг) | `/:orgSlug/:branchId/service` | пациент | A | BOOK-* |
| SCR-1403 | Выбор врача (или «любой свободный») | page (шаг) | `/:orgSlug/:branchId/doctor` | пациент | A | BOOK-* |
| SCR-1404 | Выбор даты и времени (ближайшие окна) | page (шаг) | `/:orgSlug/:branchId/time` | пациент | A | BOOK-* |
| SCR-1405 | Контакты, согласие на обработку ПДн, OTP | page (шаг) | `/:orgSlug/:branchId/contacts` | пациент | A | BOOK-*, PAT-* (согласия) |
| SCR-1406 | Готово / заявка принята | page | `/:orgSlug/done/:requestId` | пациент | A | BOOK-* |
| SCR-1407 | Управление записью по ссылке (подтвердить, перенести, отменить) | page | `/:orgSlug/manage/:token` | пациент | A | BOOK-*, CAL-* |
| SCR-1408 | Онлайн-анкета здоровья / подпись документа по ссылке | page | `/:orgSlug/form/:token` | пациент | B | PAT-*, DOC-* |

## 18. Глобальные оверлеи и системные диалоги

| ID | Экран | Тип | Вызов | Роли | Фаза | Требования |
|---|---|---|---|---|---|---|
| SCR-1501 | Глобальный поиск и командная палитра | overlay | `Ctrl/⌘+K`, `/` вне полей ввода, иконка в шапке | все | A | PAT-*, NFR-* |
| SCR-1502 | Центр уведомлений | popover (desktop) / page (mobile `/notifications`) | колокольчик, `G` затем `N` | все | A | NOTIF-* |
| SCR-1503 | Переключатель филиала | popover | шапка, `Ctrl/⌘+B` | все с >1 филиалом | A | BR-*, TEN-* |
| SCR-1504 | Меню пользователя (профиль, тема, язык, плотность, организация, выход) | popover | аватар в шапке | все | A | SET-*, I18N-* |
| SCR-1505 | Справка по горячим клавишам | modal | `?` (Shift+/) | все | A | NFR-* |
| SCR-1506 | Конфликт версий (`409 VERSION_CONFLICT`) | modal | автоматически | все | A | NFR-* |
| SCR-1507 | Офлайн / потеря соединения / переподключение real-time | banner | автоматически | все | A | NFR-* |
| SCR-1508 | Подтверждение опасного действия (общий диалог) | modal | — | все | A | NFR-*, AUD-* |

## 19. Лаборатории (LAB, фаза B)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-1601 | Наряды в лабораторию (реестр, сроки, просрочки) | page | `/labs/orders` (`labs.orders`) | O M A D(own) S | `labs.order.manage`, feature `labs` | B | LAB-* |
| SCR-1602 | Наряд — карточка (зубы, цвет VITA, материал, статусы, файлы) | drawer | `/labs/orders?order=:id` | O M A D(own) S | `labs.order.manage` | B | LAB-* |
| SCR-1603 | Создание наряда из позиции плана/визита | modal | — | D(own) S | `labs.order.manage` | B | LAB-*, TP-* |

## 20. Документы и подписи (DOC)

| ID | Экран | Тип | Маршрут | Роли | Права | Фаза | Требования |
|---|---|---|---|---|---|---|---|
| SCR-1701 | Генерация документа из шаблона (выбор шаблона, предпросмотр, язык пациента) | modal | — | O M A D(own) S B | `documents.document.generate` | A | DOC-* |
| SCR-1702 | Подпись пациентом на планшете (киоск) | page (`kiosk`) | `/sign/:documentId` (`documents.sign`) | запускает сотрудник; подписывает пациент | `documents.document.generate` | A | DOC-* |
| SCR-1703 | Просмотр PDF документа (печать, отправка в WhatsApp/email, аннулирование) | drawer | `?document=:id` | O M A D(own) S B | `documents.document.read` | A | DOC-* |

## 21. Матрица «роль → стартовый экран после входа»

| Роль (первая по приоритету `owner > manager > doctor > admin > assistant > accountant > storekeeper`) | Desktop | Mobile (< 768 px) |
|---|---|---|
| owner | SCR-101 Дашборд владельца | SCR-101 (мобильная раскладка) |
| manager | SCR-102 | SCR-102 |
| admin | SCR-201 Календарь — день | SCR-103 Ресепшн сегодня (список) |
| doctor | SCR-104 Мой день | SCR-104 |
| assistant | SCR-106 | SCR-106 |
| accountant | SCR-105 | SCR-105 |
| storekeeper | SCR-901 Остатки (B); до фазы B — SCR-1001 | SCR-901 |

Пользователь может закрепить свой стартовый экран в SCR-1301 (`users.locale` рядом — см. «Предложения к модели данных»).

## 22. Открытые вопросы

1. Номера требований PRD (`CAL-001…`) — проставить в колонке «Требования» после публикации `docs/03-product/prd/` (ответственный — BA, срок — до начала спринта 1).
2. Нужен ли отдельный экран «Визиты» (как у конкурентов) в дополнение к SCR-204 «Список записей»? Решение UX: нет — визит = запись (`appointments`) + медзапись; отдельный реестр усложняет меню (ср. перегруженность Dentist Plus, raw-dentist-plus.md §25 п.14). Подтвердить с PM.
3. Сетевая аналитика (SCR-108) — этап C, но управляющим сетей из 2–3 филиалов сравнение нужно раньше. Предложение: упрощённое сравнение филиалов в SCR-102 уже в фазе A.
4. Нужна ли платформенная админка (поддержка Tisi) в этой карте? Сейчас — вне области: отдельное приложение `apps/platform-admin`, будет описано в 06-security.

## 23. Предложения к модели данных

| Изменение | Зачем | Экран |
|---|---|---|
| `memberships.ui_preferences jsonb` (`{start_screen, density, theme, calendar:{resource, step, columns_hidden[]}, dashboard_variant}`) | Хранить пользовательские настройки интерфейса на сервере, а не только в `localStorage` (переход между устройствами врача/админа) | SCR-1301, SCR-201, SCR-101 |
| `users.theme text CHECK IN ('system','light','dark')` — либо в `ui_preferences` | Тема интерфейса следует за пользователем | SCR-1504 |
