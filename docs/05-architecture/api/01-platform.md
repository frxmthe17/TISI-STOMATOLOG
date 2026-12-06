# API 01 — Платформа: AUTH, TEN, SUB, BR, RBAC, EMP, SET, DASH, AUD, I18N

> Версия 1.0 · 2026-12-07 · Каталог endpoint к [PRD 01 — Платформа](../../03-product/prd/01-platform.md).
> Общие правила (аутентификация, формат, пагинация, ошибки, идемпотентность, лимиты, локализация, WebSocket) — [api-specification.md, часть 1](../api-specification.md); здесь не повторяются. Имена полей — как в [database-design.md](../database-design.md) (snake_case); коды прав — [user-roles.md](../../03-product/user-roles.md); функции тарифа — PRD 01 §3.2.

## 0. Соглашения этого каталога

- Базовый URL: `https://api.tisi.kz/api/v1`; в каталоге пути указаны полностью (`/api/v1/...`).
- Заголовки по умолчанию: `Authorization: Bearer <access_token>`, `Accept-Language: ru|kk|en`, `X-Branch-Id` (текущий филиал, необязателен), `If-Match: "v<version>"` — для всех `PATCH` и переходов статусов изменяемых объектов (в каталоге не повторяется), `Idempotency-Key` — где отмечено «идемпотентно».
- Столбец «Право»: код права и минимальный scope; `—` — только аутентификация; `гость` — без токена; `сам` — действие над собственной учётной записью; `reauth` — требуется свежая повторная аутентификация (≤ 10 мин, AUTH-017, ответ `401 REAUTH_REQUIRED`).
- Столбец «Функция»: `feature` тарифа; при отсутствии — `403 FEATURE_NOT_IN_PLAN`.
- Общие ошибки любого аутентифицированного endpoint (PRD 01 §0.2) у endpoint не перечисляются: `401 UNAUTHENTICATED`, `401 MFA_REQUIRED`, `403 MFA_ENROLLMENT_REQUIRED`, `403 FORBIDDEN`, `403 SUBSCRIPTION_INACTIVE` (для записи), `404 NOT_FOUND`, `422 VALIDATION_ERROR`, `429 RATE_LIMITED`, `500 INTERNAL`, `503 MAINTENANCE`. Для `PATCH` — также `409 VERSION_CONFLICT`.
- Примеры: идентификаторы сокращены (`"0193…a1"`), деньги — строки (`"15000.00"`), время — UTC `Z`.

### 0.1. Коды ошибок, дополняющие api-specification §1.7

| HTTP | `code` | Когда | Источник |
|---|---|---|---|
| 401 | `MFA_FAILED` | Неверный или повторно использованный код TOTP / восстановления | AUTH-005, AUTH-006, AUTH-017 |
| 401 | `REAUTH_REQUIRED` | Чувствительное действие без свежей повторной аутентификации | AUTH-017 |
| 403 | `EMAIL_NOT_VERIFIED` | Вход с верным паролем, email не подтверждён | AUTH-003 |
| 403 | `MFA_ENROLLMENT_REQUIRED` | Обязательная 2FA не подключена после льготного периода | AUTH-008, SEC-009 |
| 403 | `SUPPORT_SESSION_RESTRICTED` | Действие запрещено в сессии поддержки; `details.action` | AUD-007 (ПМД-29) |
| 409 | `REFRESH_RACE` | Параллельная ротация refresh-токена в пределах окна 10 с | AUTH-009 |
| 409 | `REQUEST_IN_PROGRESS` | Параллельный повтор с тем же `Idempotency-Key` | api-specification §1.9 |
| 410 | `TOKEN_INVALID` | Токен email/сброса/приглашения/разблокировки неизвестен, использован или истёк | AUTH-002, AUTH-012, AUTH-018 |

Значения `details.rule` при `422 BUSINESS_RULE_VIOLATION`, используемые в каталоге: `LAST_OWNER`, `SELF_ASSIGNMENT`, `PRIVILEGE_ESCALATION`, `ALREADY_MEMBER`, `ACCOUNT_EXISTS_LOGIN_REQUIRED`, `INVITATION_EMAIL_MISMATCH`, `MFA_REQUIRED_BY_POLICY`, `CURRENT_SESSION`, `SLUG_CHANGE_TOO_FREQUENT`, `ORG_NAME_MISMATCH`, `EXPORT_REQUIRED`, `BRANCHES_BELOW_ACTIVE`, `DOWNGRADE_BLOCKED`, `BRANCH_BILLING_CONFIRMATION_REQUIRED`, `TIMEZONE_CHANGE_HAS_FUTURE_APPOINTMENTS`, `BRANCH_HAS_FUTURE_APPOINTMENTS`, `OPEN_CASH_SHIFT`, `STOCK_NOT_EMPTY`, `BRANCH_LAST_ACTIVE`, `ROOM_HAS_CHAIRS`, `CHAIR_HAS_FUTURE_APPOINTMENTS`, `SYSTEM_ROLE_PROTECTED`, `ROLE_IN_USE`, `ROLES_LIMIT`, `SYSTEM_OBJECT`, `EMPLOYEE_HAS_FUTURE_APPOINTMENTS`, `EMPLOYEE_ALREADY_LINKED`, `EMPLOYEE_NOT_FIRED`, `NO_LINKED_EMPLOYEE`, `SHIFT_OVERLAP`, `CLOSED_DAY_CONFIRMATION_REQUIRED`, `IMPORT_IN_PROGRESS`, `VALIDATION_STALE`, `ROLLBACK_WINDOW_EXPIRED`, `ALREADY_REVERSED`, `PAYOUT_EXCEEDS_DUE`, `CASH_SHIFT_NOT_OPEN`.

## 1. Каталог endpoint

### 1.1. AUTH — аутентификация, сессии, приглашения

| # | Метод | Путь | Назначение | Право | Функция |
|---|---|---|---|---|---|
| 1 | POST | `/api/v1/auth/register` | Регистрация клиники и владельца | гость | — |
| 2 | POST | `/api/v1/auth/email/verify` | Подтверждение email по токену | гость | — |
| 3 | POST | `/api/v1/auth/email/resend` | Повторная отправка письма подтверждения | гость | — |
| 4 | POST | `/api/v1/auth/login` | Вход по email и паролю | гость | — |
| 5 | POST | `/api/v1/auth/unlock` | Разблокировка учётной записи по ссылке из письма | гость | — |
| 6 | POST | `/api/v1/auth/mfa/verify` | Подтверждение входа TOTP / кодом восстановления | гость с `mfa_token` | — |
| 7 | POST | `/api/v1/auth/mfa/totp/setup` | Начать подключение TOTP | сам, reauth | — |
| 8 | POST | `/api/v1/auth/mfa/totp/confirm` | Подтвердить TOTP, получить коды восстановления | сам | — |
| 9 | DELETE | `/api/v1/auth/mfa/totp` | Отключить 2FA | сам, reauth | — |
| 10 | POST | `/api/v1/auth/mfa/recovery-codes/regenerate` | Перевыпуск кодов восстановления | сам, reauth | — |
| 11 | POST | `/api/v1/auth/refresh` | Ротация refresh-токена, новый access-токен | cookie | — |
| 12 | POST | `/api/v1/auth/switch-organization` | Смена активной организации | активное членство | — |
| 13 | GET | `/api/v1/auth/me` | Текущий пользователь, организация, права, подписка | — | — |
| 14 | POST | `/api/v1/auth/password/forgot` | Запрос ссылки сброса пароля | гость | — |
| 15 | POST | `/api/v1/auth/password/reset` | Новый пароль по ссылке | гость | — |
| 16 | POST | `/api/v1/auth/password/change` | Смена пароля в профиле | сам | — |
| 17 | POST | `/api/v1/auth/email/change` | Запрос смены email | сам, reauth | — |
| 18 | POST | `/api/v1/auth/email/change/confirm` | Подтверждение нового email | гость (токен) | — |
| 19 | POST | `/api/v1/auth/email/change/cancel` | Отмена смены email со старого адреса | гость (токен) | — |
| 20 | GET | `/api/v1/auth/sessions` | Активные сессии пользователя | сам | — |
| 21 | DELETE | `/api/v1/auth/sessions/{id}` | Завершить сессию на другом устройстве | сам | — |
| 22 | POST | `/api/v1/auth/logout` | Выход из текущей сессии | — | — |
| 23 | POST | `/api/v1/auth/logout-all` | Выход со всех устройств | сам | — |
| 24 | POST | `/api/v1/auth/reauth` | Повторная аутентификация | — | — |
| 25 | GET | `/api/v1/auth/events` | История входов пользователя (90 дней) | сам | — |
| 26 | GET | `/api/v1/invitations/lookup` | Сведения о приглашении по токену | гость (токен) | — |
| 27 | POST | `/api/v1/invitations/accept` | Принять приглашение (новый или вошедший пользователь) | гость (токен) / — | — |
| 28 | POST | `/api/v1/invitations/{id}/decline` | Отклонить приглашение (существующий пользователь) | сам | — |
| 29 | GET | `/api/v1/invitations` | Приглашения организации | `staff.invitation.manage` branch | — |
| 30 | POST | `/api/v1/invitations` | Пригласить пользователя | `staff.invitation.manage` branch + `rbac.membership.assign`; reauth для `owner`/`manager`/`accountant` | — |
| 31 | POST | `/api/v1/invitations/{id}/resend` | Повторно отправить приглашение | `staff.invitation.manage` branch | — |
| 32 | POST | `/api/v1/invitations/{id}/revoke` | Отозвать приглашение | `staff.invitation.manage` branch | — |

### 1.2. TEN — организация, онбординг, поддержка, экспорт

| # | Метод | Путь | Назначение | Право | Функция |
|---|---|---|---|---|---|
| 33 | GET | `/api/v1/organization` | Карточка организации | `org.settings.read` | — |
| 34 | PATCH | `/api/v1/organization` | Изменить карточку и реквизиты | `org.settings.update` | — |
| 35 | GET | `/api/v1/organization/onboarding` | Состояние мастера онбординга | `org.settings.update` | — |
| 36 | PATCH | `/api/v1/organization/onboarding` | Отметить шаг мастера | `org.settings.update` | — |
| 37 | POST | `/api/v1/organization/delete` | Удалить организацию | `org.delete`, reauth | — |
| 38 | GET | `/api/v1/support-access` | Гранты доступа поддержки | `org.support_access.manage` | — |
| 39 | POST | `/api/v1/support-access` | Открыть доступ поддержке | `org.support_access.manage`, reauth | — |
| 40 | DELETE | `/api/v1/support-access/{id}` | Отозвать грант | `org.support_access.manage` | — |
| 41 | GET | `/api/v1/support-access/{id}/sessions` | Сессии поддержки по гранту | `org.support_access.manage` | — |
| 42 | GET | `/api/v1/data-exports` | Список экспортов | по `scope` (см. §5) | — |
| 43 | POST | `/api/v1/data-exports` | Запросить экспорт (`full`, `patients`, `finance`, `patient_single`, `audit`) | по `scope`; reauth для `full`, `patients`, `patient_single` | `audit_export` (для `audit` > 13 мес.) |
| 44 | GET | `/api/v1/data-exports/{id}` | Статус экспорта | инициатор или `org.export.full` | — |
| 45 | POST | `/api/v1/data-exports/{id}/download-url` | Ссылка на скачивание (5 мин) | инициатор | — |

### 1.3. SUB — подписка

| # | Метод | Путь | Назначение | Право | Функция |
|---|---|---|---|---|---|
| 46 | GET | `/api/v1/subscription/plans` | Каталог тарифов, цены, функции | — | — |
| 47 | GET | `/api/v1/subscription` | Текущая подписка, лимиты и потребление | `org.subscription.manage` (полностью); прочие — краткая форма в `/auth/me` | — |
| 48 | POST | `/api/v1/subscription/preview` | Расчёт стоимости и состава счёта | `org.subscription.manage` | — |
| 49 | POST | `/api/v1/subscription/checkout` | Оформить подписку, выставить счёт (идемпотентно) | `org.subscription.manage` | — |
| 50 | POST | `/api/v1/subscription/change` | Сменить тариф/филиалы/врачей | `org.subscription.manage` | — |
| 51 | POST | `/api/v1/subscription/cancel` | Отменить в конце периода | `org.subscription.manage`, reauth | — |
| 52 | POST | `/api/v1/subscription/resume` | Возобновить до конца периода | `org.subscription.manage` | — |
| 53 | GET | `/api/v1/subscription/invoices` | Счета платформы | `org.subscription.manage` | — |
| 54 | GET | `/api/v1/subscription/invoices/{id}` | Счёт платформы | `org.subscription.manage` | — |
| 55 | POST | `/api/v1/subscription/invoices/{id}/download-url` | PDF счёта | `org.subscription.manage` | — |

Платформенный endpoint подтверждения оплаты (`POST /platform/v1/subscription-invoices/{id}/payments`, SUB-005) и входа поддержки (`POST /platform/v1/support/sessions`, AUD-007) относятся к API админки платформы и описаны в §12.

### 1.4. BR — филиалы, кабинеты, кресла, нерабочие дни

| # | Метод | Путь | Назначение | Право | Функция |
|---|---|---|---|---|---|
| 56 | GET | `/api/v1/branches` | Доступные филиалы | `branches.branch.read` branch | — |
| 57 | GET | `/api/v1/branches/{id}` | Филиал | `branches.branch.read` branch | — |
| 58 | POST | `/api/v1/branches` | Создать филиал | `branches.branch.manage` org | `branches` (лимит) |
| 59 | PATCH | `/api/v1/branches/{id}` | Изменить филиал, часы, юрлицо, переопределения настроек | `branches.branch.manage` | — |
| 60 | POST | `/api/v1/branches/{id}/archive` | Архивировать филиал | `branches.branch.manage`, reauth | — |
| 61 | POST | `/api/v1/branches/{id}/restore` | Восстановить филиал | `branches.branch.manage` | `branches` (лимит) |
| 62 | PATCH | `/api/v1/memberships/me/last-branch` | Запомнить текущий филиал | — | — |
| 63 | GET | `/api/v1/rooms` | Кабинеты филиала | `branches.branch.read` | — |
| 64 | POST | `/api/v1/rooms` | Создать кабинет | `branches.branch.manage` | — |
| 65 | PATCH | `/api/v1/rooms/{id}` | Изменить кабинет | `branches.branch.manage` | — |
| 66 | POST | `/api/v1/rooms/{id}/archive` | Архивировать кабинет | `branches.branch.manage` | — |
| 67 | POST | `/api/v1/rooms/{id}/restore` | Восстановить кабинет | `branches.branch.manage` | — |
| 68 | GET | `/api/v1/chairs` | Кресла филиала | `branches.branch.read` | — |
| 69 | POST | `/api/v1/chairs` | Создать кресло | `branches.branch.manage` | — |
| 70 | PATCH | `/api/v1/chairs/{id}` | Изменить кресло | `branches.branch.manage` | — |
| 71 | POST | `/api/v1/chairs/{id}/archive` | Архивировать кресло | `branches.branch.manage` | — |
| 72 | POST | `/api/v1/chairs/{id}/restore` | Восстановить кресло | `branches.branch.manage` | — |
| 73 | POST | `/api/v1/chairs/reorder` | Порядок кресел (колонок календаря) | `branches.branch.manage` | — |
| 74 | GET | `/api/v1/branches/{id}/closures` | Нерабочие дни филиала | `branches.branch.read` | — |
| 75 | POST | `/api/v1/branches/{id}/closures` | Добавить нерабочие дни | `branches.branch.manage` | — |
| 76 | DELETE | `/api/v1/branches/{id}/closures/{closure_id}` | Удалить нерабочие дни | `branches.branch.manage` | — |
| 77 | POST | `/api/v1/branches/{id}/closures/import-holidays` | Добавить государственные праздники года | `branches.branch.manage` | — |

### 1.5. RBAC — права, роли, членства

| # | Метод | Путь | Назначение | Право | Функция |
|---|---|---|---|---|---|
| 78 | GET | `/api/v1/permissions` | Каталог прав | `rbac.role.manage` | — |
| 79 | GET | `/api/v1/roles` | Роли организации | `rbac.membership.assign` branch | — |
| 80 | GET | `/api/v1/roles/{id}` | Роль с правами | `rbac.membership.assign` branch | — |
| 81 | POST | `/api/v1/roles` | Создать кастомную роль | `rbac.role.manage`, reauth | `custom_roles` |
| 82 | PATCH | `/api/v1/roles/{id}` | Изменить права/название роли | `rbac.role.manage`, reauth | `custom_roles` (для кастомных) |
| 83 | POST | `/api/v1/roles/{id}/reset` | Сбросить системную роль к шаблону | `rbac.role.manage`, reauth | — |
| 84 | POST | `/api/v1/roles/{id}/archive` | Архивировать кастомную роль | `rbac.role.manage` | `custom_roles` |
| 85 | POST | `/api/v1/roles/{id}/restore` | Восстановить кастомную роль | `rbac.role.manage` | `custom_roles` |
| 86 | GET | `/api/v1/memberships` | Члены организации | `rbac.membership.assign` branch или `staff.employee.read` (краткая форма) | — |
| 87 | GET | `/api/v1/memberships/{id}` | Член организации | `rbac.membership.assign` branch | — |
| 88 | GET | `/api/v1/memberships/{id}/sessions` | Устройства члена (без сессий других организаций) | `rbac.membership.assign` branch | — |
| 89 | PATCH | `/api/v1/memberships/{id}` | Роли, филиалы, связь с сотрудником | `rbac.membership.assign` branch; reauth для привилегированных ролей | — |
| 90 | POST | `/api/v1/memberships/{id}/suspend` | Приостановить доступ | `rbac.membership.assign` branch | — |
| 91 | POST | `/api/v1/memberships/{id}/reactivate` | Возобновить доступ | `rbac.membership.assign` branch | — |
| 92 | POST | `/api/v1/memberships/{id}/remove` | Исключить из организации | `rbac.membership.assign` branch | — |
| 93 | POST | `/api/v1/memberships/me/leave` | Покинуть организацию | сам | — |

### 1.6. EMP — сотрудники, графики, отсутствия, зарплата

| # | Метод | Путь | Назначение | Право | Функция |
|---|---|---|---|---|---|
| 94 | GET | `/api/v1/employees` | Список сотрудников | `staff.employee.read` branch | — |
| 95 | GET | `/api/v1/employees/{id}` | Карточка сотрудника | `staff.employee.read` branch | — |
| 96 | POST | `/api/v1/employees` | Создать сотрудника | `staff.employee.manage` branch | — |
| 97 | PATCH | `/api/v1/employees/{id}` | Изменить сотрудника, филиалы, профиль онлайн-записи | `staff.employee.manage` branch; reauth для `iin` | — |
| 98 | POST | `/api/v1/employees/{id}/fire` | Уволить | `staff.employee.manage` branch | — |
| 99 | POST | `/api/v1/employees/{id}/rehire` | Восстановить на работе | `staff.employee.manage` branch | — |
| 100 | POST | `/api/v1/employees/{id}/archive` | Архивировать карточку | `staff.employee.manage` branch | — |
| 101 | POST | `/api/v1/employees/{id}/restore` | Восстановить из архива | `staff.employee.manage` branch | — |
| 102 | GET | `/api/v1/employees/{id}/kpi` | Показатели сотрудника | `reports.operational.read` own | — |
| 103 | GET | `/api/v1/specializations` | Справочник специализаций | — | — |
| 104 | POST | `/api/v1/specializations` | Добавить специализацию | `org.settings.update` | — |
| 105 | PATCH | `/api/v1/specializations/{id}` | Изменить специализацию | `org.settings.update` | — |
| 106 | POST | `/api/v1/specializations/{id}/archive` | Архивировать специализацию | `org.settings.update` | — |
| 107 | GET | `/api/v1/schedules` | Шаблоны графика | `staff.schedule.read` branch | — |
| 108 | POST | `/api/v1/schedules` | Создать шаблон графика | `staff.schedule.manage` branch | — |
| 109 | PATCH | `/api/v1/schedules/{id}` | Изменить шаблон | `staff.schedule.manage` branch | — |
| 110 | POST | `/api/v1/schedules/{id}/close` | Закрыть шаблон датой | `staff.schedule.manage` branch | — |
| 111 | POST | `/api/v1/schedules/{id}/regenerate` | Принудительная перегенерация смен | `staff.schedule.manage` org/branch (O, M) | — |
| 112 | GET | `/api/v1/shifts` | Смены за период (`employee_id=me` — свои) | `staff.schedule.read` branch | — |
| 113 | POST | `/api/v1/shifts` | Создать ручную смену | `staff.schedule.manage` branch | — |
| 114 | PATCH | `/api/v1/shifts/{id}` | Изменить смену | `staff.schedule.manage` branch | — |
| 115 | DELETE | `/api/v1/shifts/{id}` | Удалить смену | `staff.schedule.manage` branch | — |
| 116 | POST | `/api/v1/shifts/copy-week` | Копировать неделю смен | `staff.schedule.manage` branch | — |
| 117 | GET | `/api/v1/breaks` | Перерывы | `staff.schedule.read` branch | — |
| 118 | POST | `/api/v1/breaks` | Создать перерыв | `staff.schedule.manage` own | — |
| 119 | PATCH | `/api/v1/breaks/{id}` | Изменить перерыв | `staff.schedule.manage` own | — |
| 120 | DELETE | `/api/v1/breaks/{id}` | Удалить перерыв | `staff.schedule.manage` own | — |
| 121 | GET | `/api/v1/absences` | Отсутствия | `staff.schedule.read` branch | — |
| 122 | POST | `/api/v1/absences` | Оформить отсутствие / заявку | `staff.schedule.manage` own | — |
| 123 | PATCH | `/api/v1/absences/{id}` | Изменить отсутствие | `staff.schedule.manage` own | — |
| 124 | POST | `/api/v1/absences/{id}/approve` | Утвердить заявку | `staff.schedule.manage` branch | — |
| 125 | POST | `/api/v1/absences/{id}/cancel` | Отменить / отклонить | `staff.schedule.manage` own | — |
| 126 | GET | `/api/v1/absences/{id}/affected-appointments` | Затронутые записи | `staff.schedule.manage` own + `appointments.appointment.read` | — |
| 127 | POST | `/api/v1/absences/{id}/resolve` | Пакетное решение по записям (идемпотентно) | `staff.schedule.manage` branch + `appointments.appointment.update`/`.cancel` | — |
| — | — | `/api/v1/payroll/...` | Зарплата (этап B): см. [04-finance-operations.md §1.8](04-finance-operations.md) | — | `payroll` |

### 1.7. SET — профиль, настройки, справочники, импорт, справочные данные

| # | Метод | Путь | Назначение | Право | Функция |
|---|---|---|---|---|---|
| 143 | PATCH | `/api/v1/me/profile` | Изменить свой профиль | сам | — |
| 144 | PATCH | `/api/v1/me/preferences` | Настройки интерфейса | сам | — |
| 145 | GET | `/api/v1/me/notification-preferences` | Мои уведомления | сам | — |
| 146 | PUT | `/api/v1/me/notification-preferences` | Сохранить матрицу уведомлений | сам | — |
| 147 | GET | `/api/v1/settings/organization` | Настройки организации | `org.settings.read` | — |
| 148 | PATCH | `/api/v1/settings/organization` | Изменить настройки (merge patch) | `org.settings.update` / права групп; `org.settings.security` + reauth для `access`, `security` (ПМД-19) | — |
| 149 | GET | `/api/v1/settings/schema` | Описание ключей настроек | `org.settings.read` | — |
| 150 | GET | `/api/v1/dictionaries/{type}` | Элементы справочника | — | — |
| 151 | POST | `/api/v1/dictionaries/{type}` | Добавить элемент | `org.settings.update` | — |
| 152 | PATCH | `/api/v1/dictionaries/{type}/{id}` | Изменить элемент | `org.settings.update` | — |
| 153 | POST | `/api/v1/dictionaries/{type}/{id}/archive` | Архивировать элемент | `org.settings.update` | — |
| 154 | POST | `/api/v1/dictionaries/{type}/reorder` | Порядок элементов | `org.settings.update` | — |
| 155 | GET | `/api/v1/imports/templates/{type}` | XLSX-шаблон импорта | `org.import.run` | — |
| 156 | POST | `/api/v1/imports` | Создать импорт из загруженного файла | `org.import.run` | — |
| 157 | GET | `/api/v1/imports` | История импортов | `org.import.run` | — |
| 158 | GET | `/api/v1/imports/{id}` | Импорт: статус, сопоставление, статистика | `org.import.run` | — |
| 159 | PATCH | `/api/v1/imports/{id}/mapping` | Сопоставление столбцов и значений | `org.import.run` | — |
| 160 | POST | `/api/v1/imports/{id}/validate` | Проверка | `org.import.run` | — |
| 161 | POST | `/api/v1/imports/{id}/run` | Выполнить импорт (идемпотентно) | `org.import.run` | — |
| 162 | GET | `/api/v1/imports/{id}/errors-file` | Ссылка на файл ошибок | `org.import.run` | — |
| 163 | POST | `/api/v1/imports/{id}/rollback` | Откат импорта | `org.import.run`, reauth | — |
| 164 | GET | `/api/v1/reference/timezones` | Часовые пояса страны и города | — / гость | — |

### 1.8. DASH — дашборды

| # | Метод | Путь | Назначение | Право | Функция |
|---|---|---|---|---|---|
| 165 | GET | `/api/v1/dashboard/owner` | Дашборд владельца | `dashboard.owner.read` | — |
| 166 | GET | `/api/v1/dashboard/manager` | Дашборд управляющего | `dashboard.owner.read` + `reports.operational.read` | — |
| 167 | GET | `/api/v1/dashboard/admin` | «Ресепшн сегодня» | `appointments.appointment.read` branch | — |
| 168 | GET | `/api/v1/dashboard/doctor` | «Мой день» врача / ассистента | `appointments.appointment.read` own | — |
| 169 | GET | `/api/v1/dashboard/finance` | Финансовый дашборд | `finance.reports.read` | — |
| 170 | GET | `/api/v1/dashboard/network` | Сравнение филиалов | `dashboard.owner.read` org | `multi_branch_analytics` |
| 171 | GET | `/api/v1/dashboard/alerts` | Мои пороговые уведомления | доступ к варианту дашборда | — |
| 172 | POST | `/api/v1/dashboard/alerts` | Создать правило | доступ к варианту дашборда | — |
| 173 | DELETE | `/api/v1/dashboard/alerts/{id}` | Удалить правило | владелец правила | — |

### 1.9. AUD — аудит

| # | Метод | Путь | Назначение | Право | Функция |
|---|---|---|---|---|---|
| 174 | GET | `/api/v1/audit-logs` | Журнал аудита | `org.audit.read` | — |
| 175 | GET | `/api/v1/audit-logs/{id}` | Запись журнала | `org.audit.read` | — |
| 176 | GET | `/api/v1/audit-logs/actions` | Каталог действий для фильтра | `org.audit.read` | — |
| 177 | GET | `/api/v1/audit-logs/entity/{entity_type}/{entity_id}` | История изменений объекта | право чтения объекта | — |
| 178 | POST | `/api/v1/audit-logs/patient-report` | Отчёт «кто просматривал данные пациента» (PDF) | `org.audit.read` | — |
| 179 | POST | `/api/v1/audit-logs/exports` | Экспорт журнала | `org.audit.read` + `org.export.full` | `audit_export` (архив, `jsonl`) |
| 180 | GET | `/api/v1/audit-logs/integrity` | Статус проверки целостности | `org.audit.read` | — |

**Итого в каталоге клиники: 180 endpoint** (+ 2 платформенных в §12).

## 2. AUTH — детали endpoint

### 2.1. `POST /api/v1/auth/register` (AUTH-001, TEN-001)

Запрос:
```json
{
  "email": "owner@smile.kz",
  "password": "Correct-Horse-Battery-9",
  "first_name": "Айгерим",
  "last_name": "Садыкова",
  "phone": "+77011234567",
  "clinic_name": "Смайл Дент",
  "country_code": "KZ",
  "city": "Алматы",
  "locale": "ru",
  "slug": "smile-dent",
  "accept_terms": true,
  "captcha_token": "0.xYz…"
}
```
Ответ `202 Accepted` (одинаковый для занятого и свободного email, AUTH-BR-03):
```json
{ "status": "verification_sent", "email": "owner@smile.kz", "resend_available_at": "2026-12-07T05:01:00Z" }
```
Ошибки: `422 VALIDATION_ERROR` (`password_too_short`, `password_too_weak`, `password_breached`, `password_contains_identity`, `invalid_phone`, `slug_taken`, `slug_reserved`, `captcha_failed`, `terms_not_accepted`), `429 RATE_LIMITED`.

### 2.2. `POST /api/v1/auth/email/verify` (AUTH-002)

Запрос: `{ "token": "ev_6f1c…" }`
Ответ `200` (сессия создаётся, cookie `__Host-tisi_rt` выставляется):
```json
{
  "access_token": "eyJhbGciOiJFZERTQSJ9…",
  "token_type": "Bearer",
  "expires_in": 900,
  "user": { "id": "0193…u1", "email": "owner@smile.kz", "email_verified_at": "2026-12-07T05:03:10Z", "locale": "ru" },
  "active_organization_id": "0193…o1",
  "next": "onboarding"
}
```
Ошибки: `410 TOKEN_INVALID`, `429 RATE_LIMITED`.

### 2.3. `POST /api/v1/auth/email/resend` (AUTH-002)

Запрос: `{ "email": "owner@smile.kz" }` · Ответ `202`: `{ "status": "sent_if_exists" }` · Ошибки: `429 RATE_LIMITED` (1 раз в 60 с, 5 в сутки на email).

### 2.4. `POST /api/v1/auth/login` (AUTH-003, AUTH-004, AUTH-005)

Запрос (заголовок `X-Requested-With: tisi-web`):
```json
{ "email": "admin@smile.kz", "password": "••••••••", "organization_id": "0193…o1" }
```
Ответ `200` (без 2FA):
```json
{
  "access_token": "eyJ…",
  "token_type": "Bearer",
  "expires_in": 900,
  "user": { "id": "0193…u2", "email": "admin@smile.kz", "first_name": "Динара", "last_name": "Ким", "locale": "ru", "mfa_enabled": false },
  "active_organization_id": "0193…o1",
  "memberships": [
    { "id": "0193…m2", "organization": { "id": "0193…o1", "name": "Смайл Дент", "status": "active" }, "roles": ["admin"], "status": "active" }
  ],
  "start_screen": "calendar_day"
}
```
Ответ `401 MFA_REQUIRED` (включена 2FA):
```json
{ "type": "https://docs.tisi.kz/errors/MFA_REQUIRED", "title": "Требуется код подтверждения", "status": 401, "code": "MFA_REQUIRED", "request_id": "req_01JF…", "details": { "mfa_token": "eyJ0eXAiOiJtZmFfY2hhbGxlbmdlIn0…", "methods": ["totp", "recovery_code"], "expires_in": 300 } }
```
Ошибки: `401 UNAUTHENTICATED` (неверная пара — единый ответ), `403 EMAIL_NOT_VERIFIED`, `423 LOCKED` (`details.locked_until`), `429 RATE_LIMITED` (5/15 мин на email+IP, 20/15 мин на IP).

### 2.5. `POST /api/v1/auth/unlock` (AUTH-004)

Запрос: `{ "token": "ul_93ab…" }` · Ответ `200`: `{ "status": "unlocked" }` · Ошибки: `410 TOKEN_INVALID`.

### 2.6. `POST /api/v1/auth/mfa/verify` (AUTH-005)

Запрос:
```json
{ "mfa_token": "eyJ0eXAiOiJtZmFfY2hhbGxlbmdlIn0…", "method": "totp", "code": "492117" }
```
Ответ `200` — как успешный `login` + `"amr": ["pwd","mfa"]`; при `method="recovery_code"` — `"recovery_codes_remaining": 3`.
Ошибки: `401 MFA_FAILED`, `401 UNAUTHENTICATED` (`mfa_token` истёк), `423 LOCKED`, `429 RATE_LIMITED` (5/5 мин на сессию).

### 2.7. `POST /api/v1/auth/mfa/totp/setup` (AUTH-006)

Запрос: `{}` · Ответ `201`:
```json
{ "factor_id": "0193…f1", "secret": "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP", "otpauth_uri": "otpauth://totp/Tisi:owner@smile.kz?secret=JBSW…&issuer=Tisi&digits=6&period=30", "expires_at": "2026-12-07T05:20:00Z" }
```
Ошибки: `401 REAUTH_REQUIRED`, `409 STATE_CONFLICT` (2FA уже включена).

### 2.8. `POST /api/v1/auth/mfa/totp/confirm` (AUTH-006)

Запрос: `{ "factor_id": "0193…f1", "code": "381904" }` · Ответ `200`:
```json
{ "mfa_enabled": true, "recovery_codes": ["7KQ2-M9XA-PL", "…"], "recovery_codes_count": 10 }
```
Ошибки: `401 MFA_FAILED`, `404 NOT_FOUND` (фактор истёк), `409 STATE_CONFLICT`.

### 2.9. `DELETE /api/v1/auth/mfa/totp` (AUTH-007)

Запрос: без тела · Ответ `204` · Ошибки: `401 REAUTH_REQUIRED`, `422 BUSINESS_RULE_VIOLATION` `rule=MFA_REQUIRED_BY_POLICY`, `409 STATE_CONFLICT` (2FA не включена).

### 2.10. `POST /api/v1/auth/mfa/recovery-codes/regenerate` (AUTH-007)

Запрос: `{}` · Ответ `200`: `{ "recovery_codes": ["Q4TT-2LMV-8C", "…"], "recovery_codes_count": 10 }` · Ошибки: `401 REAUTH_REQUIRED`, `409 STATE_CONFLICT`.

### 2.11. `POST /api/v1/auth/refresh` (AUTH-009)

Запрос (cookie `__Host-tisi_rt`, заголовок `X-Requested-With: tisi-web`): `{ "organization_id": "0193…o1" }`
Ответ `200` (новая cookie):
```json
{ "access_token": "eyJ…", "token_type": "Bearer", "expires_in": 900, "active_organization_id": "0193…o1" }
```
Ошибки: `400 BAD_REQUEST` (нет заголовка), `401 UNAUTHENTICATED` (токен неизвестен/истёк/сессия отозвана/повтор — при повторе вся сессия отзывается, `token_reuse_detected`), `409 REFRESH_RACE`, `429 RATE_LIMITED` (30/мин на сессию).

### 2.12. `POST /api/v1/auth/switch-organization` (AUTH-010)

Запрос: `{ "organization_id": "0193…o2" }` · Ответ `200`:
```json
{ "access_token": "eyJ…", "expires_in": 900, "active_organization_id": "0193…o2", "membership_id": "0193…m7" }
```
Ошибки: `404 NOT_FOUND` (нет активного членства), `403 SUBSCRIPTION_INACTIVE` (`cancelled` не владельцу, `deleted`).

### 2.13. `GET /api/v1/auth/me` (AUTH-011)

Запрос: без параметров · Ответ `200`:
```json
{
  "user": { "id": "0193…u1", "email": "owner@smile.kz", "first_name": "Айгерим", "last_name": "Садыкова", "middle_name": null, "phone": "+77011234567", "locale": "ru", "avatar_url": null, "mfa_enabled": true, "mfa_required": true, "mfa_grace_until": null },
  "session": { "id": "0193…s1", "amr": ["pwd", "mfa"], "reauth_valid_until": "2026-12-07T05:13:00Z" },
  "organization": { "id": "0193…o1", "name": "Смайл Дент", "slug": "smile-dent", "status": "trial", "default_locale": "ru", "default_timezone": "Asia/Almaty", "currency": "KZT", "logo_url": null },
  "membership": { "id": "0193…m1", "roles": [{ "id": "0193…r1", "code": "owner", "name": "Владелец" }], "branch_scope": "all", "employee_id": "0193…e1", "ui_preferences": { "start_screen": "dashboard", "theme": "system", "density": "comfortable" } },
  "permissions": { "patients.patient.read": "org", "org.subscription.manage": "org" },
  "branches": [{ "id": "0193…b1", "name": "Центр", "timezone": "Asia/Almaty" }],
  "subscription": { "plan_code": "standard", "status": "trialing", "trial_ends_at": "2026-12-21T05:03:10Z", "current_period_end": null, "features": ["online_booking", "fiscalization", "tasks"], "limits": { "branches_count": 1, "active_doctors": { "included": 5, "max": 8 }, "storage_gb": 50 } },
  "support_session_active": false,
  "memberships": [{ "id": "0193…m1", "organization_id": "0193…o1", "organization_name": "Смайл Дент", "status": "active" }]
}
```
Ошибки: общие.

### 2.14. `POST /api/v1/auth/password/forgot` (AUTH-012)

Запрос: `{ "email": "admin@smile.kz", "captcha_token": "0.ab…" }` · Ответ `202`: `{ "status": "sent_if_exists" }` · Ошибки: `429 RATE_LIMITED` (3/час на email, 10/час на IP).

### 2.15. `POST /api/v1/auth/password/reset` (AUTH-012)

Запрос: `{ "token": "rp_51d0…", "new_password": "New-Strong-Pass-2027" }` · Ответ `200`: `{ "status": "password_changed", "sessions_revoked": 3 }` · Ошибки: `410 TOKEN_INVALID`, `422 VALIDATION_ERROR` (`password_too_weak`, `password_reused`, `password_breached`), `429 RATE_LIMITED`.

### 2.16. `POST /api/v1/auth/password/change` (AUTH-013)

Запрос: `{ "current_password": "••••", "new_password": "••••", "revoke_other_sessions": true }` · Ответ `200`: `{ "password_changed_at": "2026-12-07T06:00:00Z", "sessions_revoked": 2 }` · Ошибки: `422 VALIDATION_ERROR` (`invalid_password` по `current_password`, `password_reused`), `423 LOCKED`.

### 2.17. `POST /api/v1/auth/email/change` (AUTH-014)

Запрос: `{ "new_email": "aigerim@smile.kz" }` · Ответ `202`: `{ "status": "confirmation_sent", "new_email": "aigerim@smile.kz", "expires_at": "2026-12-08T06:00:00Z" }` · Ошибки: `401 REAUTH_REQUIRED`, `422 VALIDATION_ERROR` (`invalid_email`, `same_email`), `429 RATE_LIMITED`.

### 2.18. `POST /api/v1/auth/email/change/confirm` (AUTH-014)

Запрос: `{ "token": "ce_77aa…" }` · Ответ `200`: `{ "email": "aigerim@smile.kz", "sessions_revoked": 2 }` · Ошибки: `410 TOKEN_INVALID`, `422 VALIDATION_ERROR` (`email_unavailable` — адрес занят к моменту подтверждения).

### 2.19. `POST /api/v1/auth/email/change/cancel` (AUTH-014)

Запрос: `{ "token": "cc_0b12…" }` · Ответ `200`: `{ "status": "cancelled", "email": "owner@smile.kz", "sessions_revoked": 4 }` · Ошибки: `410 TOKEN_INVALID`.

### 2.20. `GET /api/v1/auth/sessions` (AUTH-015)

Ответ `200`:
```json
{ "data": [
  { "id": "0193…s1", "current": true, "device_label": "Chrome · Windows", "ip": "95.56.1.20", "city": "Алматы", "created_at": "2026-12-01T03:00:00Z", "last_seen_at": "2026-12-07T05:59:00Z", "amr": ["pwd", "mfa"] },
  { "id": "0193…s2", "current": false, "device_label": "Safari · iPhone", "ip": "37.99.4.7", "city": "Астана", "created_at": "2026-11-28T10:00:00Z", "last_seen_at": "2026-12-06T16:20:00Z", "amr": ["pwd", "mfa"] }
] }
```
Ошибки: общие.

### 2.21. `DELETE /api/v1/auth/sessions/{id}` (AUTH-015)

Ответ `204` · Ошибки: `404 NOT_FOUND` (чужая/уже завершённая), `422 BUSINESS_RULE_VIOLATION` `rule=CURRENT_SESSION`.

### 2.22. `POST /api/v1/auth/logout` (AUTH-016)

Запрос: без тела (cookie) · Ответ `204` (идемпотентно; cookie очищается) · Ошибки: нет (уже отозванная сессия — `204`).

### 2.23. `POST /api/v1/auth/logout-all` (AUTH-016)

Запрос: `{ "include_current": true }` · Ответ `200`: `{ "sessions_revoked": 4 }` · Ошибки: общие.

### 2.24. `POST /api/v1/auth/reauth` (AUTH-017)

Запрос: `{ "method": "totp", "code": "551203" }` или `{ "method": "password", "password": "••••" }` · Ответ `200`: `{ "reauth_valid_until": "2026-12-07T06:10:00Z" }` · Ошибки: `401 MFA_FAILED`, `422 VALIDATION_ERROR` (`invalid_password`, `method_not_allowed` — пароль при включённой 2FA), `423 LOCKED`, `429 RATE_LIMITED` (5/5 мин).

### 2.25. `GET /api/v1/auth/events` (AUTH-020)

Запрос: `?limit=50&cursor=…&event=login_success,login_failed` · Ответ `200`:
```json
{ "data": [ { "id": "0193…ae1", "event": "login_success", "event_localized": "Успешный вход", "created_at": "2026-12-07T03:00:00Z", "ip": "95.56.1.20", "city": "Алматы", "device_label": "Chrome · Windows" } ], "page": { "next_cursor": null, "has_more": false, "limit": 50 } }
```
Ошибки: общие.

### 2.26. `GET /api/v1/invitations/lookup` (AUTH-018)

Запрос: `?token=inv_8d2e…` · Ответ `200`:
```json
{ "organization": { "name": "Смайл Дент", "logo_url": null }, "invited_by": "Айгерим Садыкова", "email": "d.ivanov@mail.kz", "roles": ["Врач"], "branches": ["Центр"], "expires_at": "2026-12-14T05:00:00Z", "employee_prefill": { "first_name": "Дмитрий", "last_name": "Иванов" }, "locale": "ru" }
```
Ошибки: `410 TOKEN_INVALID`.

### 2.27. `POST /api/v1/invitations/accept` (AUTH-018, AUTH-019)

Новый пользователь (без Bearer):
```json
{ "token": "inv_8d2e…", "password": "Strong-Pass-2027", "first_name": "Дмитрий", "last_name": "Иванов", "phone": "+77017654321", "locale": "ru", "accept_privacy_policy": true }
```
Существующий пользователь (с Bearer): `{ "token": "inv_8d2e…" }` (или `{ "invitation_id": "0193…i1" }` из SCR-007).
Ответ `200`:
```json
{ "membership": { "id": "0193…m9", "organization_id": "0193…o1", "status": "active", "roles": ["doctor"], "branch_scope": "selected", "branch_ids": ["0193…b1"], "employee_id": "0193…e5" }, "access_token": "eyJ…", "expires_in": 900, "mfa_enrollment_required": false }
```
Ошибки: `410 TOKEN_INVALID`, `422 BUSINESS_RULE_VIOLATION` `rule=ACCOUNT_EXISTS_LOGIN_REQUIRED` | `INVITATION_EMAIL_MISMATCH` | `ALREADY_MEMBER`, `422 VALIDATION_ERROR`.

### 2.28. `POST /api/v1/invitations/{id}/decline` (AUTH-019)

Запрос: `{}` · Ответ `200`: `{ "id": "0193…i1", "status": "revoked", "declined": true }` · Ошибки: `404 NOT_FOUND`, `409 STATE_CONFLICT` (не `pending`).

### 2.29. `GET /api/v1/invitations` (RBAC-005)

Запрос: `?status=pending,expired&q=ivanov&limit=50` · Ответ `200`:
```json
{ "data": [ { "id": "0193…i1", "email": "d.ivanov@mail.kz", "role_ids": ["0193…r4"], "branch_scope": "selected", "branch_ids": ["0193…b1"], "employee_id": "0193…e5", "status": "pending", "expires_at": "2026-12-14T05:00:00Z", "invited_by": { "id": "0193…m1", "name": "Айгерим Садыкова" }, "send_count": 1, "last_sent_at": "2026-12-07T05:00:00Z", "created_at": "2026-12-07T05:00:00Z" } ], "page": { "next_cursor": null, "has_more": false, "limit": 50 } }
```
Ошибки: общие.

### 2.30. `POST /api/v1/invitations` (RBAC-004, EMP-005)

Запрос:
```json
{ "email": "d.ivanov@mail.kz", "role_ids": ["0193…r4"], "branch_scope": "selected", "branch_ids": ["0193…b1"], "employee_id": "0193…e5", "locale": "ru" }
```
Ответ `201`: объект приглашения (как в 2.29). Ошибки: `422 BUSINESS_RULE_VIOLATION` `rule=ALREADY_MEMBER` | `PRIVILEGE_ESCALATION` | `EMPLOYEE_ALREADY_LINKED`, `409 STATE_CONFLICT` (есть `pending`), `401 REAUTH_REQUIRED`, `429 RATE_LIMITED` (50/сутки на организацию).

### 2.31. `POST /api/v1/invitations/{id}/resend` (RBAC-005)

Запрос: `{}` · Ответ `200`: приглашение с новым `expires_at` и `send_count` · Ошибки: `409 STATE_CONFLICT` (не `pending`), `429 RATE_LIMITED` (3/сутки).

### 2.32. `POST /api/v1/invitations/{id}/revoke` (RBAC-005)

Запрос: `{ "reason": "Ошибочный адрес" }` · Ответ `200`: `{ "id": "0193…i1", "status": "revoked" }` · Ошибки: `409 STATE_CONFLICT`.

## 3. TEN — детали endpoint

### 3.1. `GET /api/v1/organization` (TEN-002)

Ответ `200` (`ETag: "v7"`):
```json
{
  "id": "0193…o1", "slug": "smile-dent", "name": "Смайл Дент", "legal_name": "ТОО «Смайл Дент»", "bin_iin": "123456789012",
  "country_code": "KZ", "currency": "KZT", "default_locale": "ru", "default_timezone": "Asia/Almaty",
  "status": "active", "trial_ends_at": null, "logo_file_id": null, "logo_url": null,
  "legal_details": { "address": "г. Алматы, пр. Абая, 10", "bank_name": "АО «Kaspi Bank»", "iban": "KZ12722S000012345678", "bik": "CASPKZKA", "kbe": "17", "director_full_name": "Садыкова А. М.", "license_number": "21012345", "license_issued_at": "2021-03-01", "vat_payer": false },
  "support_access_until": null, "created_at": "2026-12-07T05:03:10Z", "updated_at": "2026-12-07T07:00:00Z", "version": 7
}
```
Пользователи без `org.settings.update` получают объект без `legal_details.iban`, `bik`, `kbe`. Ошибки: общие.

### 3.2. `PATCH /api/v1/organization` (TEN-002, TEN-004)

Запрос (`If-Match: "v7"`):
```json
{ "legal_name": "ТОО «Смайл Дент»", "bin_iin": "123456789012", "default_locale": "kk", "slug": "smile", "confirm_slug_change": true }
```
Ответ `200`: объект 3.1 с `version: 8`. Ошибки: `409 VERSION_CONFLICT`, `422 VALIDATION_ERROR` (`invalid_bin`, `slug_taken`, `slug_reserved`, `invalid_iban`), `422 BUSINESS_RULE_VIOLATION` `rule=SLUG_CHANGE_TOO_FREQUENT`.

### 3.3. `GET /api/v1/organization/onboarding` (TEN-003)

Ответ `200`:
```json
{ "current": "team", "steps": { "clinic": "completed", "branch": "completed", "team": "pending", "services": "pending", "import": "pending", "done": "pending" }, "checklist": { "first_appointment_created": false, "price_list_filled": false }, "version": 4 }
```
Ошибки: общие.

### 3.4. `PATCH /api/v1/organization/onboarding` (TEN-003)

Запрос: `{ "step": "team", "status": "skipped" }` · Ответ `200`: объект 3.3 · Ошибки: `422 VALIDATION_ERROR` (`unknown_step`, `invalid_status`), `409 VERSION_CONFLICT`.

### 3.5. `POST /api/v1/organization/delete` (TEN-012)

Запрос:
```json
{ "confirm_name": "Смайл Дент", "reason_code": "switching_provider", "reason_text": "Переходим в сеть", "export_id": "0193…x1" }
```
Ответ `202`: `{ "status": "deleted", "deleted_at": "2026-12-07T08:00:00Z", "purge_after": "2027-01-06T08:00:00Z", "export_download_available_until": "2027-01-06T08:00:00Z" }`
Ошибки: `401 REAUTH_REQUIRED`, `422 BUSINESS_RULE_VIOLATION` `rule=ORG_NAME_MISMATCH` | `EXPORT_REQUIRED`.

### 3.6. `GET /api/v1/support-access` (TEN-010)

Ответ `200`:
```json
{ "active_grant": { "id": "0193…g1", "scope": "read_only", "include_medical": false, "reason": "Обращение #4512", "expires_at": "2026-12-08T05:00:00Z", "granted_by": { "membership_id": "0193…m1", "name": "Айгерим Садыкова" }, "created_at": "2026-12-07T05:00:00Z" },
  "history": [ { "id": "0193…g0", "scope": "full", "include_medical": false, "reason": "Обращение #4380", "expires_at": "2026-11-20T09:00:00Z", "revoked_at": "2026-11-20T07:12:00Z", "sessions_count": 1 } ] }
```
Ошибки: общие.

### 3.7. `POST /api/v1/support-access` (TEN-010)

Запрос: `{ "hours": 24, "scope": "read_only", "include_medical": false, "reason": "Обращение #4512" }` · Ответ `201`: объект `active_grant` · Ошибки: `401 REAUTH_REQUIRED`, `422 VALIDATION_ERROR` (`hours` ∉ {1,4,24,72}, `reason` 3–500), `403 SUPPORT_SESSION_RESTRICTED` (вызов из сессии поддержки).

### 3.8. `DELETE /api/v1/support-access/{id}` (TEN-010)

Ответ `204` (сессии поддержки разрываются) · Ошибки: `404 NOT_FOUND`, `409 STATE_CONFLICT` (уже отозван/истёк).

### 3.9. `GET /api/v1/support-access/{id}/sessions` (TEN-010, AUD-008)

Ответ `200`:
```json
{ "data": [ { "id": "0193…ss1", "support_agent": { "name": "Ерлан Т.", "title": "Инженер поддержки" }, "started_at": "2026-12-07T06:00:00Z", "ended_at": "2026-12-07T06:25:00Z", "end_reason": "logout", "ip": "10.20.0.5", "summary": { "changes": 2, "patients_viewed": 3, "denied_actions": 1 }, "audit_link": "/settings/audit?support_grant_id=0193…g1" } ] }
```
Ошибки: общие.

### 3.10. `GET /api/v1/data-exports` (TEN-011, SET-013)

Запрос: `?scope=full,patients&status=ready&limit=20` · Ответ `200`:
```json
{ "data": [ { "id": "0193…x1", "scope": "full", "format": "zip_json_csv", "status": "ready", "requested_by": { "membership_id": "0193…m1", "name": "Айгерим Садыкова" }, "password_protected": true, "row_count": null, "created_at": "2026-12-07T07:00:00Z", "expires_at": "2026-12-08T07:30:00Z" } ], "page": { "next_cursor": null, "has_more": false, "limit": 20 } }
```
Видимость: свои экспорты; все — при `org.export.full`. Ошибки: общие.

### 3.11. `POST /api/v1/data-exports` (TEN-011, SET-013, AUD-005)

Запрос:
```json
{ "scope": "patients", "format": "xlsx", "filters": { "branch_ids": ["0193…b1"], "created_from": "2026-01-01" } }
```
Варианты: `{ "scope": "full", "format": "zip_json_csv" }`; `{ "scope": "patient_single", "patient_id": "0193…p1", "format": "zip_json_csv" }`; `{ "scope": "finance", "format": "xlsx", "filters": { "date_from": "2026-11-01", "date_to": "2026-11-30" } }`.
Права по `scope`: `full` — `org.export.full` + reauth; `patients`, `patient_single` — `patients.patient.export` + reauth; `finance` — `reports.export` + `finance.reports.read`.
Ответ `202`:
```json
{ "id": "0193…x2", "scope": "patients", "format": "xlsx", "status": "pending", "password": "k7Q-29m-Lp4", "password_shown_once": true, "created_at": "2026-12-07T08:00:00Z" }
```
Ошибки: `401 REAUTH_REQUIRED`, `403 FORBIDDEN`, `403 SUPPORT_SESSION_RESTRICTED`, `404 NOT_FOUND` (`patient_id`), `422 VALIDATION_ERROR` (`period_too_long` > 366 дней), `429 RATE_LIMITED` (`full` — 1/сутки на организацию, `details.next_available_at`; разделы — 10/сутки).

### 3.12. `GET /api/v1/data-exports/{id}` (TEN-011)

Ответ `200`: объект экспорта (как в 3.10) + `"error": null`, `"file_size_bytes": 1840221` · Ошибки: общие.

### 3.13. `POST /api/v1/data-exports/{id}/download-url` (TEN-011)

Запрос: `{}` · Ответ `200`: `{ "url": "https://s3.kz…/exports/…?X-Amz-Signature=…", "expires_at": "2026-12-07T08:05:00Z" }` · Ошибки: `409 STATE_CONFLICT` (`details.from` = `pending`/`processing`/`expired`/`failed`), `403 SUPPORT_SESSION_RESTRICTED`.

## 4. SUB — детали endpoint

### 4.1. `GET /api/v1/subscription/plans` (SUB-001)

Запрос: `?billing_period=month` · Ответ `200`:
```json
{ "data": [
  { "code": "standard", "name": { "ru": "Стандарт", "kk": "Стандарт", "en": "Standard" }, "name_localized": "Стандарт",
    "price_per_branch": "29900.00", "price_extra_doctor": "3900.00", "currency": "KZT", "billing_period": "month",
    "included_doctors": 5, "max_doctors": 8, "storage_gb": 50,
    "features": ["online_booking", "fiscalization", "kaspi_pay", "automations", "tasks", "document_signature", "advanced_reports"], "is_public": true }
] }
```
Ошибки: общие (доступно и в `suspended`). Цены — из `platform.plan_prices` (пример иллюстративный; актуальные — pricing-strategy).

### 4.2. `GET /api/v1/subscription` (SUB-004, SUB-009, SUB-011)

Ответ `200`:
```json
{ "id": "0193…sub1", "plan_code": "standard", "status": "active", "billing_period": "month", "branches_count": 2, "extra_doctors": 1, "addons": [{ "feature": "storage_gb", "qty": 50 }],
  "current_period_start": "2026-12-01T00:00:00Z", "current_period_end": "2027-01-01T00:00:00Z", "cancel_at_period_end": false, "payment_provider": "invoice",
  "scheduled_change": null,
  "usage": { "active_doctors": { "month": "2026-12", "current": 6, "included": 10, "max": 16, "doctors": [{ "employee_id": "0193…e1", "name": "Иванов Д." }] }, "storage_bytes": 18253611008, "storage_limit_bytes": 107374182400, "branches_active": 2 },
  "next_invoice_estimate": { "amount": "63700.00", "currency": "KZT" }, "version": 3 }
```
Ошибки: общие.

### 4.3. `POST /api/v1/subscription/preview` (SUB-004, SUB-012)

Запрос: `{ "plan_code": "professional", "billing_period": "year", "branches_count": 2, "extra_doctors": 0, "addons": [] }`
Ответ `200`:
```json
{ "lines": [ { "kind": "plan", "description": "Профессиональный × 2 филиала × 12 мес.", "amount": "1052160.00" }, { "kind": "proration_credit", "description": "Остаток текущего периода", "amount": "-41200.00" } ],
  "total": "1010960.00", "currency": "KZT", "effective_at": "2026-12-07T08:00:00Z", "is_downgrade": false, "blocked_by": [] }
```
`blocked_by` при понижении: `[{ "rule": "DOWNGRADE_BLOCKED", "feature": "inventory", "detail": "Используется склад: 2 склада, 340 позиций" }]`. Ошибки: `422 VALIDATION_ERROR` (`plan_not_public`, `branches_count_range`), `422 BUSINESS_RULE_VIOLATION` `rule=BRANCHES_BELOW_ACTIVE`.

### 4.4. `POST /api/v1/subscription/checkout` (SUB-004), `Idempotency-Key` обязателен

Запрос:
```json
{ "plan_code": "standard", "billing_period": "month", "branches_count": 1, "extra_doctors": 0, "addons": [], "payer": { "legal_name": "ТОО «Смайл Дент»", "bin_iin": "123456789012", "email": "buh@smile.kz" } }
```
Ответ `201`:
```json
{ "subscription": { "id": "0193…sub1", "status": "trialing", "plan_code": "standard" }, "invoice": { "id": "0193…si1", "number": "TS-2026-000184", "amount": "29900.00", "currency": "KZT", "status": "open", "due_at": "2026-12-14T00:00:00Z", "payment_instructions": { "iban": "KZ…", "kbe": "17", "knp": "859", "purpose": "Оплата по счёту TS-2026-000184" } } }
```
Ошибки: `422 VALIDATION_ERROR`, `422 BUSINESS_RULE_VIOLATION` `rule=BRANCHES_BELOW_ACTIVE` | `DOWNGRADE_BLOCKED`, `409 STATE_CONFLICT` (оплаченный счёт на период уже есть), `409 IDEMPOTENCY_KEY_REUSED`.

### 4.5. `POST /api/v1/subscription/change` (SUB-012)

Запрос: `{ "plan_code": "start", "billing_period": "month", "branches_count": 1, "extra_doctors": 0 }` · Ответ `200`:
```json
{ "subscription": { "id": "0193…sub1", "plan_code": "standard", "scheduled_change": { "plan_code": "start", "billing_period": "month", "branches_count": 1, "extra_doctors": 0, "effective_at": "2027-01-01T00:00:00Z" } }, "invoice": null }
```
(повышение — `invoice` на доплату и немедленное применение). Ошибки: `422 BUSINESS_RULE_VIOLATION` `rule=DOWNGRADE_BLOCKED` | `BRANCHES_BELOW_ACTIVE`, `409 STATE_CONFLICT` (`expired`/`cancelled` — используйте checkout).

### 4.6. `POST /api/v1/subscription/cancel` (SUB-013)

Запрос: `{ "reason_code": "too_expensive", "reason_text": "" }` · Ответ `200`: `{ "cancel_at_period_end": true, "current_period_end": "2027-01-01T00:00:00Z" }` · Ошибки: `401 REAUTH_REQUIRED`, `409 STATE_CONFLICT` (уже отменена / триал).

### 4.7. `POST /api/v1/subscription/resume` (SUB-013)

Запрос: `{}` · Ответ `200`: `{ "cancel_at_period_end": false }` · Ошибки: `409 STATE_CONFLICT` (период истёк — используйте checkout).

### 4.8. `GET /api/v1/subscription/invoices` (SUB-014)

Запрос: `?status=open,paid&limit=20` · Ответ `200`:
```json
{ "data": [ { "id": "0193…si1", "number": "TS-2026-000184", "period_start": "2026-12-01", "period_end": "2026-12-31", "amount": "29900.00", "currency": "KZT", "status": "open", "due_at": "2026-12-14T00:00:00Z", "paid_at": null } ], "page": { "next_cursor": null, "has_more": false, "limit": 20 } }
```
Ошибки: общие.

### 4.9. `GET /api/v1/subscription/invoices/{id}` (SUB-014)

Ответ `200`: объект 4.8 + `"lines": [{ "kind": "plan", "description": "Стандарт × 1 филиал", "qty": 1, "amount": "29900.00" }, { "kind": "extra_doctor_overage", "description": "1 врач сверх лимита (ноябрь)", "qty": 1, "amount": "3900.00" }]`, `"payments": [{ "amount": "29900.00", "provider": "invoice", "provider_payment_ref": "PP-55102", "status": "completed", "created_at": "…" }]` · Ошибки: общие.

### 4.10. `POST /api/v1/subscription/invoices/{id}/download-url` (SUB-014)

Запрос: `{ "document": "invoice" }` (`invoice` | `act`) · Ответ `200`: `{ "url": "https://s3.kz…", "expires_at": "2026-12-07T08:05:00Z" }` · Ошибки: `409 STATE_CONFLICT` (акт до оплаты).

## 5. BR — детали endpoint

### 5.1. `GET /api/v1/branches` (BR-001)

Запрос: `?include_archived=false` · Ответ `200` (заголовок `X-Branch-Id-Applied`):
```json
{ "data": [ { "id": "0193…b1", "name": "Центр", "code": "CTR", "city": "Алматы", "address": "пр. Абая, 10", "phone": "+77272500000", "timezone": "Asia/Almaty", "locale": null, "online_booking_enabled": true, "archived_at": null, "version": 5 } ], "current_branch_id": "0193…b1" }
```
Ошибки: общие.

### 5.2. `GET /api/v1/branches/{id}` (BR-001, BR-003)

Ответ `200`:
```json
{ "id": "0193…b1", "name": "Центр", "code": "CTR", "city": "Алматы", "address": "пр. Абая, 10", "geo": { "lat": 43.2389, "lng": 76.8897 }, "phone": "+77272500000",
  "timezone": "Asia/Almaty", "locale": null,
  "working_hours": { "mon": [["09:00","20:00"]], "tue": [["09:00","20:00"]], "wed": [["09:00","20:00"]], "thu": [["09:00","20:00"]], "fri": [["09:00","20:00"]], "sat": [["10:00","16:00"]], "sun": [] },
  "online_booking_enabled": true, "legal_entity": null, "settings_overrides": { "calendar.slot_step_minutes": 10 },
  "counts": { "rooms": 3, "chairs": 4, "employees": 9 }, "archived_at": null, "version": 5 }
```
Ошибки: общие.

### 5.3. `POST /api/v1/branches` (BR-002)

Запрос:
```json
{ "name": "Север", "code": "NRT", "city": "Алматы", "address": "ул. Сейфуллина, 500", "geo": { "lat": 43.29, "lng": 76.94 }, "phone": "+77272500001",
  "timezone": "Asia/Almaty", "locale": "kk",
  "working_hours": { "mon": [["09:00","18:00"]], "tue": [["09:00","18:00"]], "wed": [["09:00","18:00"]], "thu": [["09:00","18:00"]], "fri": [["09:00","18:00"]], "sat": [], "sun": [] },
  "online_booking_enabled": false, "legal_entity": null, "confirm_billing_change": true }
```
Ответ `201`: объект 5.2 (`version: 1`) + `"billing": { "branches_count": 3, "next_invoice_delta": "29900.00" }`.
Ошибки: `422 VALIDATION_ERROR` (`name_taken`, `code_taken`, `intervals_overlap`, `no_working_days`, `address_required_for_booking`), `422 BUSINESS_RULE_VIOLATION` `rule=BRANCH_BILLING_CONFIRMATION_REQUIRED` (`details.price_delta`), `403 FEATURE_NOT_IN_PLAN` (`feature="branches"`, в триале > 3).

### 5.4. `PATCH /api/v1/branches/{id}` (BR-003, BR-008, SET-007)

Запрос (`If-Match: "v5"`):
```json
{ "working_hours": { "sat": [] }, "timezone": "Asia/Almaty", "settings_overrides": { "calendar.slot_step_minutes": 10 }, "legal_entity": { "name": "ТОО «Смайл Север»", "bin": "210340012345", "address": "ул. Сейфуллина, 500", "bank": { "name": "АО «Halyk Bank»", "iban": "KZ946010002000123456", "bik": "HSBKKZKX", "kbe": "17" }, "license_number": "22011111" } }
```
Ответ `200`: объект 5.2 + `"warnings": { "appointments_outside_hours": [ { "appointment_id": "0193…a7", "start": "2026-12-12T05:00:00Z", "doctor": "Иванов Д.", "patient": "Ахметова А." } ] }`.
Ошибки: `409 VERSION_CONFLICT`, `422 VALIDATION_ERROR` (`invalid_bin`, `invalid_iban`, `override_not_allowed`), `422 BUSINESS_RULE_VIOLATION` `rule=TIMEZONE_CHANGE_HAS_FUTURE_APPOINTMENTS` (`details.count`; повтор с `confirm_timezone_change=true`, только владелец).

### 5.5. `POST /api/v1/branches/{id}/archive` и `POST /api/v1/branches/{id}/restore` (BR-004)

Запрос: `{ "reason": "Закрытие филиала" }` (archive) / `{}` (restore) · Ответ `200`: объект 5.2 с `archived_at` (или `null`).
Ошибки: `401 REAUTH_REQUIRED` (archive), `422 BUSINESS_RULE_VIOLATION` `rule=BRANCH_HAS_FUTURE_APPOINTMENTS` | `OPEN_CASH_SHIFT` | `STOCK_NOT_EMPTY` | `BRANCH_LAST_ACTIVE`, `403 FEATURE_NOT_IN_PLAN` (restore сверх лимита), `409 STATE_CONFLICT`.

### 5.6. `PATCH /api/v1/memberships/me/last-branch` (BR-001)

Запрос: `{ "branch_id": "0193…b2" }` · Ответ `204` · Ошибки: `404 NOT_FOUND` (филиал вне доступа).

### 5.7. Кабинеты: `GET|POST /api/v1/rooms`, `PATCH /api/v1/rooms/{id}`, `POST /api/v1/rooms/{id}/archive|restore` (BR-005)

`GET` запрос: `?branch_id=0193…b1&include_archived=false` · ответ `200`: `{ "data": [ { "id": "0193…rm1", "branch_id": "0193…b1", "name": "Кабинет 1", "color": "#4F7DF3", "chairs_count": 2, "archived_at": null, "version": 1 } ] }`.
`POST` запрос: `{ "branch_id": "0193…b1", "name": "Кабинет 3", "color": "#22A06B" }` → `201` объект. `PATCH` запрос: `{ "name": "Хирургия" }` → `200` объект. `archive`/`restore` запрос `{}` → `200` объект.
Ошибки: `422 VALIDATION_ERROR` (`name_taken`, `invalid_color`), `422 BUSINESS_RULE_VIOLATION` `rule=ROOM_HAS_CHAIRS` (archive), `409 STATE_CONFLICT`, `409 VERSION_CONFLICT`.

### 5.8. Кресла: `GET|POST /api/v1/chairs`, `PATCH /api/v1/chairs/{id}`, `POST /api/v1/chairs/{id}/archive|restore` (BR-006)

`GET` запрос: `?branch_id=0193…b1&bookable=true` · ответ `200`:
```json
{ "data": [ { "id": "0193…c1", "branch_id": "0193…b1", "room_id": "0193…rm1", "name": "Кресло 1", "is_bookable": true, "color": "#4F7DF3", "sort": 1, "archived_at": null, "version": 2 } ] }
```
`POST` запрос: `{ "branch_id": "0193…b1", "room_id": "0193…rm1", "name": "Кресло 5", "is_bookable": true, "color": "#F59E0B" }` → `201`. `PATCH` запрос: `{ "is_bookable": false }` → `200` + `warnings.future_appointments` (число записей на кресло). `archive` → `200`; ошибки archive: `422 BUSINESS_RULE_VIOLATION` `rule=CHAIR_HAS_FUTURE_APPOINTMENTS`.
Ошибки: `422 VALIDATION_ERROR` (`name_taken`, `room_not_in_branch`), `409 STATE_CONFLICT`, `409 VERSION_CONFLICT`.

### 5.9. `POST /api/v1/chairs/reorder` (BR-006)

Запрос: `{ "branch_id": "0193…b1", "chair_ids": ["0193…c2", "0193…c1", "0193…c3"] }` · Ответ `204` · Ошибки: `422 VALIDATION_ERROR` (`ids_mismatch` — список не совпадает с неархивными креслами филиала).

### 5.10. `GET /api/v1/branches/{id}/closures` (BR-007)

Запрос: `?date_from=2026-12-01&date_to=2027-12-31` · Ответ `200`: `{ "data": [ { "id": "0193…cl1", "date_from": "2026-12-16", "date_to": "2026-12-17", "reason": "День Независимости" } ] }` · Ошибки: общие.

### 5.11. `POST /api/v1/branches/{id}/closures` (BR-007)

Запрос: `{ "date_from": "2026-12-31", "date_to": "2027-01-02", "reason": "Новогодние каникулы" }` · Ответ `201`:
```json
{ "closure": { "id": "0193…cl2", "date_from": "2026-12-31", "date_to": "2027-01-02", "reason": "Новогодние каникулы" }, "conflicts": { "appointments": [ { "appointment_id": "0193…a9", "start": "2027-01-02T04:00:00Z", "doctor": "Иванов Д." } ], "manual_shifts": [] } }
```
Ошибки: `422 VALIDATION_ERROR` (`date_range_invalid`, `range_too_long`, `overlaps_existing_closure`).

### 5.12. `DELETE /api/v1/branches/{id}/closures/{closure_id}` (BR-007)

Ответ `204` (смены дат перегенерируются, EMP-008) · Ошибки: `404 NOT_FOUND`.

### 5.13. `POST /api/v1/branches/{id}/closures/import-holidays` (BR-007)

Запрос: `{ "year": 2027, "dates": ["2027-01-01", "2027-01-02", "2027-03-08"] }` (пустой `dates` — вернуть предложение без сохранения) · Ответ `200`: `{ "suggested": [ { "date": "2027-03-08", "name": "Международный женский день" } ], "created": [ { "id": "0193…cl3", "date_from": "2027-03-08", "date_to": "2027-03-08" } ], "skipped_existing": 1 }` · Ошибки: `422 VALIDATION_ERROR` (`year_out_of_range`, `date_not_holiday`).

## 6. RBAC — детали endpoint

### 6.1. `GET /api/v1/permissions` (RBAC-001)

Ответ `200`:
```json
{ "data": [ { "code": "patients.patient.read", "module": "patients", "description": { "ru": "Просмотр карточек пациентов", "kk": "…", "en": "View patient records" }, "description_localized": "Просмотр карточек пациентов", "allowed_scopes": ["own", "branch", "org"], "is_sensitive": false, "feature": null } ] }
```
Ошибки: общие.

### 6.2. `GET /api/v1/roles` и `GET /api/v1/roles/{id}` (RBAC-002)

Список — `?include_archived=false`: `{ "data": [ { "id": "0193…r4", "code": "doctor", "name": "Врач", "is_system": true, "memberships_count": 6, "archived_at": null, "version": 3 } ] }`.
Роль:
```json
{ "id": "0193…r4", "code": "doctor", "name": "Врач", "description": "Стоматолог", "is_system": true, "permissions": [ { "permission_code": "patients.patient.read", "scope": "own" }, { "permission_code": "medical.record.sign", "scope": "own" } ], "differs_from_template": false, "version": 3 }
```
Ошибки: общие.

### 6.3. `POST /api/v1/roles` (RBAC-003)

Запрос: `{ "name": "Старший администратор", "description": "Администратор с правом возвратов", "copy_from_role_id": "0193…r3", "permissions": [ { "permission_code": "finance.refund.create", "scope": "branch" } ] }` · Ответ `201`: объект роли (`code`: `custom_starshii-administrator`).
Ошибки: `403 FEATURE_NOT_IN_PLAN` (`custom_roles`), `401 REAUTH_REQUIRED`, `422 VALIDATION_ERROR` (`name_taken`, `unknown_permission`, `scope_not_allowed`), `422 BUSINESS_RULE_VIOLATION` `rule=ROLES_LIMIT` | `PRIVILEGE_ESCALATION`.

### 6.4. `PATCH /api/v1/roles/{id}` (RBAC-002, RBAC-003)

Запрос: `{ "name": "Врач", "permissions": [ { "permission_code": "patients.patient.read", "scope": "org" } ] }` (`permissions` — полный список, заменяет) · Ответ `200`: роль + `"affected_memberships": 6`.
Ошибки: `401 REAUTH_REQUIRED`, `409 VERSION_CONFLICT`, `422 BUSINESS_RULE_VIOLATION` `rule=SYSTEM_ROLE_PROTECTED` (`owner`), `422 VALIDATION_ERROR`.

### 6.5. `POST /api/v1/roles/{id}/reset` (RBAC-002)

Запрос: `{}` · Ответ `200`: роль с правами шаблона user-roles §3 · Ошибки: `401 REAUTH_REQUIRED`, `422 BUSINESS_RULE_VIOLATION` `rule=SYSTEM_OBJECT` (не системная роль — сброс не применим).

### 6.6. `POST /api/v1/roles/{id}/archive` и `/restore` (RBAC-003)

Запрос: `{}` · Ответ `200`: роль с `archived_at` · Ошибки: `422 BUSINESS_RULE_VIOLATION` `rule=ROLE_IN_USE` (`details.memberships_count`) | `SYSTEM_ROLE_PROTECTED`, `409 STATE_CONFLICT`.

### 6.7. `GET /api/v1/memberships` (RBAC-006)

Запрос: `?status=active,suspended&role_id=0193…r4&branch_id=0193…b1&q=иван&limit=50` · Ответ `200`:
```json
{ "data": [ { "id": "0193…m9", "user": { "id": "0193…u9", "first_name": "Дмитрий", "last_name": "Иванов", "email": "d.ivanov@mail.kz", "phone": "+77017654321", "mfa_enabled": false, "last_login_at": "2026-12-06T03:10:00Z" },
  "employee_id": "0193…e5", "roles": [ { "id": "0193…r4", "code": "doctor", "name": "Врач" } ], "branch_scope": "selected", "branch_ids": ["0193…b1"], "status": "active", "joined_at": "2026-11-02T04:00:00Z", "inactive_over_90_days": false, "version": 2 } ],
  "page": { "next_cursor": null, "has_more": false, "limit": 50 } }
```
С правом только `staff.employee.read` — краткая форма (`id`, ФИО, роли, `status`). Ошибки: общие.

### 6.8. `GET /api/v1/memberships/{id}` и `GET /api/v1/memberships/{id}/sessions` (RBAC-006)

Членство — объект как в 6.7. Сессии: `{ "data": [ { "device_label": "Chrome · Windows", "city": "Алматы", "last_seen_at": "2026-12-07T05:00:00Z" } ] }` (без IP и сессий других организаций). Ошибки: общие.

### 6.9. `PATCH /api/v1/memberships/{id}` (RBAC-007, RBAC-009, EMP-005)

Запрос (`If-Match: "v2"`):
```json
{ "role_ids": ["0193…r4", "0193…r3"], "branch_scope": "selected", "branch_ids": ["0193…b1", "0193…b2"], "employee_id": "0193…e5" }
```
Ответ `200`: объект членства (6.7) + `"mfa_grace_started": false`.
Ошибки: `401 REAUTH_REQUIRED`, `409 VERSION_CONFLICT`, `422 BUSINESS_RULE_VIOLATION` `rule=LAST_OWNER` | `SELF_ASSIGNMENT` | `PRIVILEGE_ESCALATION` | `EMPLOYEE_ALREADY_LINKED`, `403 SUPPORT_SESSION_RESTRICTED`.

### 6.10. `POST /api/v1/memberships/{id}/suspend`, `/reactivate`, `/remove` (RBAC-008)

Запрос: `{ "reason": "Увольнение" }` (suspend, remove) / `{}` (reactivate) · Ответ `200`: `{ "id": "0193…m9", "status": "suspended", "sessions_revoked": 2 }`.
Ошибки: `422 BUSINESS_RULE_VIOLATION` `rule=LAST_OWNER` | `SELF_ASSIGNMENT`, `409 STATE_CONFLICT` (`details.from`, `details.allowed`).

### 6.11. `POST /api/v1/memberships/me/leave` (RBAC-008)

Запрос: `{ "confirm": true }` · Ответ `200`: `{ "status": "left", "remaining_memberships": 1 }` (текущий access-токен этой организации отзывается) · Ошибки: `422 BUSINESS_RULE_VIOLATION` `rule=LAST_OWNER`.

## 7. EMP — детали endpoint

### 7.1. `GET /api/v1/employees` (EMP-001, EMP-016)

Запрос: `?status=working&branch_id=0193…b1&is_doctor=true&specialization_id=…&has_account=true&license_expiring_days=60&q=иван&sort=last_name&limit=50`
Ответ `200`:
```json
{ "data": [ { "id": "0193…e5", "last_name": "Иванов", "first_name": "Дмитрий", "middle_name": "Петрович", "position": "Врач-терапевт", "is_doctor": true,
  "specializations": [ { "id": "0193…sp1", "code": "therapist", "name_localized": "Терапевт" } ], "branch_ids": ["0193…b1"], "phone": "+77017654321", "email": "d.ivanov@mail.kz",
  "color": "#4F7DF3", "photo_url": null, "account_status": "active", "hired_at": "2025-03-01", "fired_at": null, "license_expires_at": "2027-01-06", "archived_at": null, "version": 4 } ],
  "page": { "next_cursor": "eyJ…", "has_more": true, "limit": 50 } }
```
`account_status` ∈ `none`, `invited`, `active`, `suspended`. Без `staff.employee.manage` поля `hired_at`, `license_expires_at` отсутствуют. Ошибки: общие.

### 7.2. `GET /api/v1/employees/{id}` (EMP-003)

Запрос: `?reveal=iin` (только `staff.employee.manage`, аудит `employee.iin_viewed`) · Ответ `200`:
```json
{ "id": "0193…e5", "last_name": "Иванов", "first_name": "Дмитрий", "middle_name": "Петрович", "position": "Врач-терапевт", "is_doctor": true,
  "specialization_ids": ["0193…sp1"], "branch_ids": ["0193…b1"], "phone": "+77017654321", "email": "d.ivanov@mail.kz", "iin": "••••••••1234",
  "color": "#4F7DF3", "default_chair_id": "0193…c1", "default_appointment_minutes": 30, "hired_at": "2025-03-01", "fired_at": null,
  "online_booking_visible": true, "bio": { "ru": "Лечение кариеса, эндодонтия", "kk": null, "en": null }, "photo_file_id": null,
  "license_info": { "number": "KZ-0012345", "issued_at": "2022-01-06", "expires_at": "2027-01-06", "category": "первая" },
  "membership": { "id": "0193…m9", "status": "active" }, "pending_invitation": null, "version": 4 }
```
Ошибки: общие.

### 7.3. `POST /api/v1/employees` (EMP-002)

Запрос:
```json
{ "last_name": "Иванов", "first_name": "Дмитрий", "middle_name": "Петрович", "position": "Врач-терапевт", "is_doctor": true, "specialization_ids": ["0193…sp1"],
  "branch_ids": ["0193…b1"], "phone": "+77017654321", "email": "d.ivanov@mail.kz", "iin": "850101300123", "color": "#4F7DF3", "default_chair_id": "0193…c1",
  "default_appointment_minutes": 30, "hired_at": "2026-12-08", "license_info": { "number": "KZ-0012345", "issued_at": "2022-01-06", "expires_at": "2027-01-06" },
  "online_booking_visible": false, "create_schedule_from_branch_hours": true }
```
Ответ `201`: объект 7.2 + `"schedule": { "id": "0193…ws1", "generated_shifts": 64 }`.
Ошибки: `422 VALIDATION_ERROR` (`email_taken`, `iin_taken`, `invalid_iin`, `branch_not_in_scope`, `specializations_require_doctor`, `chair_not_in_branch`, `booking_requires_doctor`).

### 7.4. `PATCH /api/v1/employees/{id}` (EMP-003, EMP-004, EMP-014)

Запрос (`If-Match: "v4"`): `{ "branch_ids": ["0193…b1", "0193…b2"], "color": "#22A06B", "online_booking_visible": true, "bio": { "ru": "…", "kk": "…" } }`
Ответ `200`: объект 7.2 + `"warnings": { "manual_shifts_removed": 0, "no_shifts_next_30_days": false }`.
Ошибки: `409 VERSION_CONFLICT`, `401 REAUTH_REQUIRED` (изменение `iin`), `422 VALIDATION_ERROR` (`branch_ids_min`, `branch_not_in_scope`), `422 BUSINESS_RULE_VIOLATION` `rule=EMPLOYEE_HAS_FUTURE_APPOINTMENTS` (`details.appointments[]` ≤ 20, `details.count`).

### 7.5. `POST /api/v1/employees/{id}/fire` (EMP-006)

Запрос: `{ "fired_at": "2026-12-31", "reason": "По собственному желанию", "suspend_membership": true, "confirm_affected": false }`
Ответ `200`: `{ "id": "0193…e5", "fired_at": "2026-12-31", "schedules_closed": 1, "shifts_removed": 12, "membership": { "id": "0193…m9", "status": "suspended" }, "appointments_left_out_of_schedule": 0, "version": 5 }`
Ошибки: `422 BUSINESS_RULE_VIOLATION` `rule=EMPLOYEE_HAS_FUTURE_APPOINTMENTS` (`details.appointments[]`; повтор с `confirm_affected=true`) | `LAST_OWNER`, `409 STATE_CONFLICT` (уже уволен), `422 VALIDATION_ERROR` (`fired_before_hired`, `fired_too_far`).

### 7.6. `POST /api/v1/employees/{id}/rehire`, `/archive`, `/restore` (EMP-006)

Запрос: `{}` (`rehire` — допускается `{ "hired_at": "2027-02-01" }`) · Ответ `200`: объект 7.2.
Ошибки: `409 STATE_CONFLICT` (`rehire` не уволенного; `restore` не архивного), `422 BUSINESS_RULE_VIOLATION` `rule=EMPLOYEE_NOT_FIRED` (archive).

### 7.7. `GET /api/v1/employees/{id}/kpi` (EMP-015)

Запрос: `?date_from=2026-11-01&date_to=2026-11-30&compare=previous_period` · Ответ `200`:
```json
{ "employee_id": "0193…e5", "period": { "from": "2026-11-01", "to": "2026-11-30" }, "data_as_of": "2026-12-07T07:55:00Z",
  "metrics": [
    { "code": "M02", "value": "1840000.00", "compare_value": "1620000.00", "delta_percent": 13.6 },
    { "code": "M08", "value": "38333.33", "compare_value": "36000.00", "delta_percent": 6.5 },
    { "code": "M22", "value": 78.4, "compare_value": 71.0, "delta_percent": 10.4 },
    { "code": "M23", "value": 70.2 }, { "code": "M26", "value": 6.1 }, { "code": "M28", "value": 54.5 }, { "code": "M34", "value": "12500.00" },
    { "code": "patients_seen", "value": 112 } ] }
```
Денежные метрики отсутствуют без `reports.financial.read` (кроме своих для врача). Ошибки: `403 FORBIDDEN` (чужая карточка при scope `own`), `422 VALIDATION_ERROR` (`period_too_long`).

### 7.8. Специализации: `GET|POST /api/v1/specializations`, `PATCH /api/v1/specializations/{id}`, `POST /api/v1/specializations/{id}/archive` (EMP-013)

`GET` ответ `200`: `{ "data": [ { "id": "0193…sp1", "code": "therapist", "name": { "ru": "Терапевт", "kk": "Терапевт", "en": "Therapist" }, "name_localized": "Терапевт", "is_system": true, "archived_at": null, "version": 1 } ] }`.
`POST` запрос: `{ "name": { "ru": "Детский ортодонт", "kk": "Балалар ортодонты" } }` → `201` (`code`: `custom_detskii-ortodont`). `PATCH` запрос: `{ "name": { "ru": "Терапевт-эндодонтист" } }` → `200`. `archive` `{}` → `200`.
Ошибки: `422 VALIDATION_ERROR` (`name_taken`, `unsupported_locale`, `name_ru_required`), `422 BUSINESS_RULE_VIOLATION` `rule=SYSTEM_OBJECT` (archive системной).

### 7.9. `GET /api/v1/schedules` (EMP-007)

Запрос: `?employee_id=0193…e5&branch_id=0193…b1&active_on=2026-12-07` · Ответ `200`:
```json
{ "data": [ { "id": "0193…ws1", "employee_id": "0193…e5", "branch_id": "0193…b1", "pattern_type": "weekly",
  "pattern": { "weekly": { "mon": [ { "from": "09:00", "to": "14:00", "chair_id": "0193…c1", "breaks": [] } ], "tue": [], "wed": [ { "from": "14:00", "to": "20:00", "chair_id": "0193…c2", "breaks": [ { "from": "17:00", "to": "17:30", "reason": "break" } ] } ], "thu": [], "fri": [ { "from": "09:00", "to": "14:00", "chair_id": "0193…c1", "breaks": [] } ], "sat": [], "sun": [] } },
  "valid_from": "2026-12-08", "valid_to": null, "version": 1 } ] }
```
Ошибки: общие.

### 7.10. `POST /api/v1/schedules` (EMP-007)

Запрос (цикл 2/2):
```json
{ "employee_id": "0193…e5", "branch_id": "0193…b1", "pattern_type": "cycle",
  "pattern": { "cycle": { "days_on": 2, "days_off": 2, "from": "09:00", "to": "21:00", "chair_id": "0193…c1", "anchor": "2027-01-01", "breaks": [ { "from": "14:00", "to": "15:00", "reason": "lunch" } ] } },
  "valid_from": "2027-01-01", "valid_to": null }
```
Ответ `201`: шаблон + `"meta": { "generated_shifts": 45 }`, `"warnings": { "closed_schedule_id": "0193…ws1", "outside_branch_hours": ["2027-01-04"] }`.
Ошибки: `422 VALIDATION_ERROR` (`intervals_overlap`, `schedule_overlap`, `cross_branch_overlap`, `chair_not_in_branch`, `employee_not_in_branch`, `invalid_cycle`), `403 FORBIDDEN` (администратор при `admins_manage_schedules=false`).

### 7.11. `PATCH /api/v1/schedules/{id}` и `POST /api/v1/schedules/{id}/close` (EMP-007)

`PATCH` запрос: `{ "pattern": { … }, "valid_to": "2027-06-30" }` → `200` шаблон + `meta.generated_shifts`, `meta.removed_shifts`, `warnings.appointments_outside_hours[]`.
`close` запрос: `{ "valid_to": "2027-03-31" }` → `200` шаблон; будущие сгенерированные смены после даты удалены (`meta.removed_shifts`).
Ошибки: `409 VERSION_CONFLICT`, `422 VALIDATION_ERROR` (как 7.10; `valid_to_before_from`), `409 STATE_CONFLICT` (шаблон уже закрыт раньше даты).

### 7.12. `POST /api/v1/schedules/{id}/regenerate` (EMP-008)

Запрос: `{ "date_from": "2026-12-08", "date_to": "2027-03-07" }` · Ответ `202`: `{ "job_id": "gen_01JF…", "status": "queued" }` (результат — WS `work_shift.generated` с `{ created, removed, kept_due_to_appointments }`) · Ошибки: `422 VALIDATION_ERROR` (`range_too_long` > 90 дней), `429 RATE_LIMITED` (1/мин на шаблон).

### 7.13. `GET /api/v1/shifts` (EMP-009, EMP-017)

Запрос: `?branch_id=0193…b1&date_from=2026-12-07&date_to=2026-12-20&employee_id=me` · Ответ `200`:
```json
{ "data": [ { "id": "0193…sh1", "employee_id": "0193…e5", "branch_id": "0193…b1", "chair_id": "0193…c1", "start": "2026-12-07T04:00:00Z", "end": "2026-12-07T09:00:00Z", "timezone": "Asia/Almaty", "source": "generated", "schedule_id": "0193…ws1", "version": 1 } ],
  "absences": [ { "id": "0193…ab1", "employee_id": "0193…e5", "type": "vacation", "status": "approved", "start": "2026-12-15T19:00:00Z", "end": "2026-12-20T19:00:00Z" } ],
  "breaks": [ { "id": "0193…br1", "employee_id": "0193…e5", "start": "2026-12-09T11:00:00Z", "end": "2026-12-09T11:30:00Z", "reason": "break" } ],
  "totals": [ { "employee_id": "0193…e5", "week": "2026-W50", "hours": 25.0 } ] }
```
Ошибки: `422 VALIDATION_ERROR` (`range_too_long` > 62 дней), `422 BUSINESS_RULE_VIOLATION` `rule=NO_LINKED_EMPLOYEE` (`employee_id=me`).

### 7.14. `POST /api/v1/shifts` и `PATCH /api/v1/shifts/{id}` (EMP-009)

Запрос: `{ "employee_id": "0193…e5", "branch_id": "0193…b1", "chair_id": "0193…c2", "start": "2026-12-12T10:00:00+05:00", "end": "2026-12-12T15:00:00+05:00", "confirm_closed_day": false }` (PATCH — изменяемые поля)
Ответ `201`/`200`: объект смены (`source: "manual"`) + `"warnings": { "affected_appointments": [] }`.
Ошибки: `422 VALIDATION_ERROR` (`shift_crosses_midnight`, `shift_too_short`, `shift_too_long`, `chair_not_in_branch`, `employee_not_in_branch`), `422 BUSINESS_RULE_VIOLATION` `rule=SHIFT_OVERLAP` (`details.conflicting_shift_id`) | `CLOSED_DAY_CONFIRMATION_REQUIRED`, `409 VERSION_CONFLICT`.

### 7.15. `DELETE /api/v1/shifts/{id}` (EMP-009)

Ответ `200`: `{ "deleted": true, "warnings": { "affected_appointments": [ { "appointment_id": "0193…a7", "start": "2026-12-12T05:00:00Z", "patient": "Ахметова А." } ] } }` · Ошибки: `404 NOT_FOUND`.

### 7.16. `POST /api/v1/shifts/copy-week` (EMP-009)

Запрос: `{ "branch_id": "0193…b1", "source_week_start": "2026-12-07", "target_week_starts": ["2026-12-14", "2026-12-21"], "employee_ids": ["0193…e5"] }`
Ответ `200`: `{ "created": 10, "skipped_days": [ { "employee_id": "0193…e5", "date": "2026-12-16", "reason": "existing_shift" } ] }`
Ошибки: `422 VALIDATION_ERROR` (`week_start_not_monday` с учётом `locale.week_start`, `too_many_weeks` > 8).

### 7.17. Перерывы: `GET|POST /api/v1/breaks`, `PATCH|DELETE /api/v1/breaks/{id}` (EMP-010)

`GET` запрос: `?employee_id=…&date_from=…&date_to=…` → `200` `{ "data": [ { "id": "0193…br1", "employee_id": "0193…e5", "start": "…", "end": "…", "reason": "lunch", "comment": null, "source": "manual", "version": 1 } ] }`.
`POST` запрос: `{ "employee_id": "0193…e5", "start": "2026-12-09T13:00:00+05:00", "end": "2026-12-09T14:00:00+05:00", "reason": "lunch" }` → `201` объект + `warnings.affected_appointments`. `PATCH` → `200`; `DELETE` → `204`.
Ошибки: `422 VALIDATION_ERROR` (`break_outside_shift`, `breaks_overlap`, `break_too_long`, `comment_required` для `other`), `403 FORBIDDEN` (врач при `doctors_manage_own_schedule=false`).

### 7.18. `GET /api/v1/absences` (EMP-011)

Запрос: `?employee_id=…&branch_id=…&status=planned,approved&date_from=2026-12-01&date_to=2026-12-31&unresolved=true` · Ответ `200`:
```json
{ "data": [ { "id": "0193…ab1", "employee_id": "0193…e5", "type": "vacation", "all_day": true, "date_from": "2026-12-16", "date_to": "2026-12-20", "start": "2026-12-15T19:00:00Z", "end": "2026-12-20T19:00:00Z",
  "status": "approved", "comment": "Ежегодный отпуск", "approved_by": "0193…m1", "approved_at": "2026-12-07T06:00:00Z", "cancel_reason": null, "unresolved_appointments": 1, "version": 2 } ] }
```
Ошибки: общие.

### 7.19. `POST /api/v1/absences` и `PATCH /api/v1/absences/{id}` (EMP-011)

Запрос: `{ "employee_id": "0193…e5", "type": "vacation", "all_day": true, "date_from": "2026-12-16", "date_to": "2026-12-20", "comment": "Ежегодный отпуск" }` (интервал внутри дня — `"all_day": false, "start": "…", "end": "…"`)
Ответ `201`/`200`:
```json
{ "absence": { "id": "0193…ab1", "status": "approved", "version": 1 }, "affected_count": 4,
  "affected_appointments": [ { "appointment_id": "0193…a7", "start": "2026-12-16T04:00:00Z", "branch_id": "0193…b1", "patient": { "id": "0193…p1", "name": "Ахметова А." }, "services": ["Лечение кариеса"], "status": "confirmed" } ] }
```
(`patient.name` — только при `patients.patient.read` на пациента, иначе `"Пациент"`). Ошибки: `422 VALIDATION_ERROR` (`absences_overlap`, `comment_required`, `period_too_long`, `start_too_old`), `409 VERSION_CONFLICT`.

### 7.20. `POST /api/v1/absences/{id}/approve` и `/cancel` (EMP-011)

`approve` запрос: `{}` → `200` `{ "id": "0193…ab2", "status": "approved", "approved_by": "0193…m1", "approved_at": "…" }`. `cancel` запрос: `{ "cancel_reason": "Нет замены на эти даты" }` → `200` `{ "status": "cancelled" }`.
Ошибки: `409 STATE_CONFLICT` (`approve` не `planned`; `cancel` уже `cancelled`), `403 FORBIDDEN` (утверждение своей заявки / scope `own`), `422 VALIDATION_ERROR` (`cancel_reason` 3–500 при отклонении чужой заявки).

### 7.21. `GET /api/v1/absences/{id}/affected-appointments` (EMP-012)

Ответ `200`:
```json
{ "data": [ { "appointment_id": "0193…a7", "start": "2026-12-16T04:00:00Z", "end": "2026-12-16T05:00:00Z", "patient": { "id": "0193…p1", "name": "Ахметова А.", "phone_masked": "+7 701 ••• 45 67" },
  "services": ["Лечение кариеса"], "specialization_codes": ["therapist"], "status": "confirmed",
  "suggestions": { "reassign": [ { "doctor_id": "0193…e7", "name": "Ли С." } ], "move": [ { "start": "2026-12-21T04:00:00Z", "doctor_id": "0193…e5" } ] } } ] }
```
Ошибки: общие.

### 7.22. `POST /api/v1/absences/{id}/resolve` (EMP-012), `Idempotency-Key` обязателен

Запрос:
```json
{ "items": [
  { "appointment_id": "0193…a7", "action": "reassign", "doctor_id": "0193…e7" },
  { "appointment_id": "0193…a8", "action": "move", "start": "2026-12-21T09:00:00+05:00", "doctor_id": "0193…e5", "chair_id": "0193…c1" },
  { "appointment_id": "0193…a9", "action": "cancel", "notify_patient": true },
  { "appointment_id": "0193…aa", "action": "keep" },
  { "appointment_id": "0193…ab", "action": "task", "assignee_membership_id": "0193…m2" } ] }
```
Ответ `200`:
```json
{ "results": [
  { "appointment_id": "0193…a7", "action": "reassign", "status": "ok", "new_appointment_id": null },
  { "appointment_id": "0193…a8", "action": "move", "status": "error", "error_code": "APPOINTMENT_CONFLICT" },
  { "appointment_id": "0193…a9", "action": "cancel", "status": "ok" },
  { "appointment_id": "0193…aa", "action": "keep", "status": "ok" },
  { "appointment_id": "0193…ab", "action": "task", "status": "ok", "task_id": "0193…t1" } ],
  "unresolved_appointments": 1 }
```
Ошибки (всего запроса): `422 VALIDATION_ERROR` (`too_many_items` > 200, `appointment_not_affected`), `409 IDEMPOTENCY_KEY_REUSED`, `409 REQUEST_IN_PROGRESS`; ошибки по элементам — в `results[].error_code` (`APPOINTMENT_CONFLICT`, `STATE_CONFLICT`, `APPOINTMENT_HAS_PROCEDURES`, `FORBIDDEN`).

### 7.23. Зарплата (EMP-101…111)

Эндпоинты зарплаты (`/api/v1/payroll/...`, `/api/v1/employees/{id}/payroll-assignments`) описаны в [04-finance-operations.md §1.8 и §8](04-finance-operations.md). Здесь не дублируются.

## 8. SET — детали endpoint

### 8.1. `PATCH /api/v1/me/profile` (SET-001, I18N-002)

Запрос: `{ "first_name": "Айгерим", "last_name": "Садыкова", "middle_name": "Маратовна", "phone": "+77011234567", "locale": "kk", "avatar_file_id": "0193…f9", "sync_employee_organization_ids": ["0193…o1"] }`
Ответ `200`: объект `user` из `/auth/me` + `"synced_employees": ["0193…e1"]`. Ошибки: `422 VALIDATION_ERROR` (`invalid_phone`, `unsupported_locale`, `file_not_ready`, `file_too_large`), `409 VERSION_CONFLICT`.

### 8.2. `PATCH /api/v1/me/preferences` (SET-003)

Запрос: `{ "start_screen": "calendar_week", "theme": "dark", "density": "compact", "calendar": { "resource": "chairs", "step": 15, "columns_hidden": [] }, "dashboard_variant": "manager", "quiet_hours": { "from": "22:00", "to": "08:00" } }` (merge patch)
Ответ `200`: `{ "ui_preferences": { … } }` · Ошибки: `422 VALIDATION_ERROR` (`too_large` > 16 КБ, `unknown_start_screen`, `invalid_time`).

### 8.3. `GET|PUT /api/v1/me/notification-preferences` (SET-009)

`GET` ответ `200`:
```json
{ "data": [ { "type": "appointment.created_for_me", "type_localized": "Новая запись ко мне", "in_app": true, "email": false, "push": true, "mandatory_channels": [] },
            { "type": "subscription.past_due", "type_localized": "Просрочка оплаты подписки", "in_app": true, "email": true, "push": false, "mandatory_channels": ["email"] } ] }
```
`PUT` запрос: `{ "data": [ { "type": "appointment.created_for_me", "in_app": true, "email": false, "push": true } ] }` → `200` (как GET).
Ошибки: `422 VALIDATION_ERROR` (`unknown_type`, `mandatory_notification`).

### 8.4. `GET /api/v1/settings/organization` (SET-004…SET-007)

Ответ `200` (`ETag: "v12"`):
```json
{ "settings": {
    "doctors_see_all_patients": false, "hide_other_doctors_patients": false, "admins_see_xray": true, "admins_manage_schedules": false, "doctors_manage_own_schedule": true, "doctors_create_invoices": false,
    "security": { "mfa_required_roles": ["owner", "manager", "accountant"], "mfa_grace_days": 7, "idle_lock_minutes": 120, "session_max_days": 90, "allowed_ip_ranges": [] },
    "calendar": { "slot_step_minutes": 15, "show_cancelled": false, "reset_confirmation_on_move": true },
    "patients": { "required_fields": ["last_name", "first_name", "phone"], "card_number_mode": "auto" },
    "staff": { "absences_require_approval": true },
    "locale": { "date_format": "dd.MM.yyyy", "time_format": "24h", "week_start": "mon", "name_order": "last_first" },
    "refund_approval_threshold": "50000.00", "discount_limits": { "admin": 10, "doctor": 15, "manager": 30, "accountant": 0, "owner": 100 } },
  "version": 12 }
```
(сокращено; полный перечень ключей — `GET /settings/schema`). Ошибки: общие.

### 8.5. `PATCH /api/v1/settings/organization` (SET-004…SET-007), `Content-Type: application/merge-patch+json`

Запрос (`If-Match: "v12"`): `{ "doctors_see_all_patients": true, "calendar": { "slot_step_minutes": 10 } }`
Ответ `200`: объект 8.4 (`version: 13`) + `"applied_groups": ["access", "calendar"]`.
Ошибки: `409 VERSION_CONFLICT`, `403 FORBIDDEN` (`details.group` — нет права на группу), `401 REAUTH_REQUIRED` (группа `security`), `422 VALIDATION_ERROR` (`below_baseline`, `would_lock_out_self`, `required_minimum`, `card_format_locked`, `out_of_range`, `unknown_key`), `403 SUPPORT_SESSION_RESTRICTED` (`security`, `access`).

### 8.6. `GET /api/v1/settings/schema` (SET-007)

Ответ `200`:
```json
{ "keys": [ { "key": "calendar.slot_step_minutes", "group": "calendar", "type": "integer", "enum": [5, 10, 15, 20, 30, 60], "default": 15, "permission": "org.settings.update", "branch_overridable": true, "description_localized": "Шаг сетки календаря" },
            { "key": "security.idle_lock_minutes", "group": "security", "type": "integer", "min": 15, "max": 720, "default": 120, "permission": "org.settings.security", "requires_reauth": true, "branch_overridable": false } ] }
```
Ошибки: общие.

### 8.7. Справочники: `GET|POST /api/v1/dictionaries/{type}`, `PATCH /api/v1/dictionaries/{type}/{id}`, `POST /api/v1/dictionaries/{type}/{id}/archive`, `POST /api/v1/dictionaries/{type}/reorder` (SET-008)

`type` ∈ `patient_sources`, `cancel_reasons`, `refusal_reasons`, `patient_tags`, `absence_types`. `GET` → `200` `{ "data": [ { "id": "0193…d1", "code": "instagram", "name": { "ru": "Instagram" }, "name_localized": "Instagram", "color": null, "sort": 3, "is_system": false, "archived_at": null, "version": 1 } ] }`.
`POST` запрос `{ "name": { "ru": "2ГИС", "kk": "2ГИС" }, "color": "#22A06B" }` → `201`. `PATCH` → `200`. `archive` `{}` → `200`. `reorder` запрос `{ "ids": ["0193…d3", "0193…d1"] }` → `204`.
Ошибки: `404 NOT_FOUND` (неизвестный `type`), `422 VALIDATION_ERROR` (`name_taken`, `name_ru_required`, `ids_mismatch`), `422 BUSINESS_RULE_VIOLATION` `rule=SYSTEM_OBJECT`, `403 FORBIDDEN` (`absence_types` — только переименование, `POST` запрещён).

### 8.8. `GET /api/v1/imports/templates/{type}` (SET-010)

Запрос: `?locale=kk` · Ответ `200`: `{ "url": "https://s3.kz…/templates/patients_kk.xlsx", "expires_at": "…" }` · Ошибки: `404 NOT_FOUND` (тип).

### 8.9. `POST /api/v1/imports` (SET-010)

Запрос: `{ "type": "patients", "source_system": "dentist_plus", "file_id": "0193…f20" }` (файл загружен через `POST /files/upload-url`, категория `import`)
Ответ `201`:
```json
{ "id": "0193…im1", "type": "patients", "source_system": "dentist_plus", "status": "uploaded", "file": { "name": "patients.xlsx", "rows": 4874, "encoding": "utf-8" },
  "mapping": { "columns": [ { "source": "Фамилия", "target": "last_name", "confidence": 1.0 }, { "source": "Телефон", "target": "phone", "confidence": 0.95 }, { "source": "Примечание", "target": null } ], "values": {} },
  "preview": [ { "Фамилия": "Ахметова", "Телефон": "8 701 123 45 67" } ], "version": 1 }
```
Ошибки: `422 VALIDATION_ERROR` (`unsupported_file`, `too_many_rows`, `file_too_large`, `file_not_ready`), `409 STATE_CONFLICT` `rule=IMPORT_IN_PROGRESS`.

### 8.10. `GET /api/v1/imports` и `GET /api/v1/imports/{id}` (SET-010…SET-012)

Список: `?status=completed&limit=20` → `{ "data": [ { "id": "0193…im1", "type": "patients", "source_system": "dentist_plus", "status": "completed", "stats": { "total": 4874, "imported": 4812, "duplicates": 37, "errors": 25, "kept_on_rollback": null }, "created_by": "0193…m1", "created_at": "…", "rollback_available_until": "2027-01-06T08:00:00Z" } ] }`. Импорт — объект 8.9 + `stats`, `progress` (`{ "processed": 2500, "total": 4812 }`).
Ошибки: общие.

### 8.11. `PATCH /api/v1/imports/{id}/mapping` (SET-010)

Запрос (`If-Match: "v1"`):
```json
{ "columns": [ { "source": "Фамилия", "target": "last_name" }, { "source": "Телефон", "target": "phone" }, { "source": "Откуда узнали", "target": "source_id" } ],
  "values": { "source_id": { "Инстаграм": { "action": "map", "id": "0193…d1" }, "Сарафан": { "action": "create" }, "?": { "action": "skip" } } },
  "duplicate_mode": "skip" }
```
Ответ `200`: импорт с сохранённым `mapping` · Ошибки: `422 VALIDATION_ERROR` (`required_field_unmapped`, `target_used_twice`, `unknown_target`), `409 STATE_CONFLICT` (не `uploaded`/`validated`).

### 8.12. `POST /api/v1/imports/{id}/validate` (SET-011)

Запрос: `{}` · Ответ `202`: `{ "id": "0193…im1", "status": "validating", "job_id": "imp_01JF…" }`; итог (WS `import.validated` и `GET`): `status: "validated"`, `stats: { "total": 1000, "valid": 985, "errors": 10, "duplicates": 5, "warnings": 12 }`, `errors_file_available: true`.
Ошибки: `409 STATE_CONFLICT`, `422 VALIDATION_ERROR` (`required_field_unmapped`).

### 8.13. `POST /api/v1/imports/{id}/run` (SET-011), `Idempotency-Key` обязателен

Запрос: `{ "duplicate_mode": "skip" }` · Ответ `202`: `{ "status": "importing", "job_id": "imp_01JF…" }`; прогресс — WS `import.progress`, итог — `import.completed` / `import.failed`.
Ошибки: `409 STATE_CONFLICT` (не `validated`), `422 BUSINESS_RULE_VIOLATION` `rule=VALIDATION_STALE`, `409 IDEMPOTENCY_KEY_REUSED`.

### 8.14. `GET /api/v1/imports/{id}/errors-file` (SET-011)

Ответ `200`: `{ "url": "https://s3.kz…/imports/…/errors.xlsx", "expires_at": "…" }` · Ошибки: `409 STATE_CONFLICT` (проверка не выполнена).

### 8.15. `POST /api/v1/imports/{id}/rollback` (SET-012)

Запрос: `{}` · Ответ `202`: `{ "status": "rolling_back" }`; итог: `status: "rolled_back"`, `stats.removed: 982`, `stats.kept: 3`, `kept_items: [ { "entity_type": "patient", "entity_id": "0193…p77", "reason": "has_appointments" } ]`.
Ошибки: `401 REAUTH_REQUIRED`, `409 STATE_CONFLICT`, `422 BUSINESS_RULE_VIOLATION` `rule=ROLLBACK_WINDOW_EXPIRED`.

### 8.16. `GET /api/v1/reference/timezones` (I18N-004)

Запрос: `?country_code=KZ&city=Актау` (доступно гостю — для регистрации) · Ответ `200`:
```json
{ "suggested": "Asia/Aqtau", "data": [ { "id": "Asia/Almaty", "name_localized": "Алматы, Астана (UTC+5)", "utc_offset": "+05:00" }, { "id": "Asia/Aqtau", "name_localized": "Актау (UTC+5)", "utc_offset": "+05:00" } ] }
```
Ошибки: `422 VALIDATION_ERROR` (`unsupported_country`).

## 9. DASH — детали endpoint

Общие параметры всех `GET /dashboard/*` (DASH-001): `date_from`, `date_to` (`YYYY-MM-DD`, ≤ 366 дней; по умолчанию — вариант-специфично), `branch_ids` (через запятую; в scope), `compare` ∈ `previous_period` (по умолчанию), `previous_year`, `none`. Общий формат плитки: `{ "code", "metric", "value", "compare_value", "delta_percent", "unit": "money|percent|count|minutes", "sparkline": [ … ] }`; `metric` — код словаря REP §6.3 (M01…M38) или D-xx (PRD DASH-003). Общие ошибки: `422 VALIDATION_ERROR` (`period_too_long`, `invalid_range`), `403 FORBIDDEN` (`branch_ids` вне scope). Кэш 60 с; заголовок `X-Data-As-Of`.

### 9.1. `GET /api/v1/dashboard/owner` (DASH-002)

Запрос: `?date_from=2026-12-01&date_to=2026-12-07&compare=previous_period` · Ответ `200`:
```json
{ "period": { "from": "2026-12-01", "to": "2026-12-07" }, "compare_period": { "from": "2026-11-01", "to": "2026-11-07" }, "data_as_of": "2026-12-07T07:55:00Z", "currency": "KZT",
  "tiles": [
    { "code": "T1", "metric": "M01", "value": "4280000.00", "compare_value": "3910000.00", "delta_percent": 9.5, "unit": "money", "sparkline": ["520000.00", "610000.00", "580000.00", "640000.00", "700000.00", "690000.00", "540000.00"] },
    { "code": "T2", "metric": "M03", "value": "3950000.00", "compare_value": "3700000.00", "delta_percent": 6.8, "unit": "money", "extra": { "M05": "3890000.00" } },
    { "code": "T3", "metric": "M01-M13", "value": "2130000.00", "unit": "money", "simplified": true },
    { "code": "T4", "metric": "M19/M20", "value": { "new": 38, "returning": 214 }, "unit": "count" },
    { "code": "T5", "metric": "M08", "value": "41200.00", "unit": "money" },
    { "code": "T6", "metric": "M22", "value": 74.3, "unit": "percent" },
    { "code": "T7", "metric": "M31", "value": "1820000.00", "unit": "money", "extra": { "bucket_90_plus": "310000.00" } },
    { "code": "T8", "metric": "M28/M29", "value": { "count": 52.4, "amount": 47.9 }, "unit": "percent" },
    { "code": "T9", "metric": "M26", "value": 5.8, "unit": "percent" } ],
  "blocks": {
    "revenue_by_day": [ { "date": "2026-12-01", "M01": "520000.00", "M03": "480000.00" } ],
    "branches": [ { "branch_id": "0193…b1", "name": "Центр", "M01": "2900000.00", "M03": "2700000.00", "M19": 22, "M22": 79.1, "M26": 4.9, "M31": "1100000.00" } ],
    "doctors": [ { "employee_id": "0193…e5", "name": "Иванов Д.", "M02": "1840000.00", "M22": 78.4, "M08": "38333.33" } ],
    "signals": [ { "kind": "refunds_pending_approval", "count": 2, "link": "/finance/refunds?status=pending_approval" }, { "kind": "unsigned_medical_records", "count": 5, "link": "/medical-records?status=draft&older_than=24h" }, { "kind": "license_expiring", "count": 1, "link": "/staff?license_expiring_days=60" } ] } }
```
Без `reports.financial.read` плитки T1, T2, T3, T5, T7 и денежные поля блоков отсутствуют.

### 9.2. `GET /api/v1/dashboard/manager` (DASH-003)

Запрос: `?date_from=2026-12-01&date_to=2026-12-07&branch_ids=0193…b1` · Ответ `200`:
```json
{ "period": { "from": "2026-12-01", "to": "2026-12-07" }, "data_as_of": "2026-12-07T07:55:00Z",
  "tiles": [ { "code": "T2", "metric": "M22", "value": 76.0, "unit": "percent", "extra": { "M24": 68.2 } }, { "code": "T3", "metric": "M25", "value": 7.4, "unit": "percent", "extra": { "late_cancellations": 3.1, "M26": 5.0, "M27": 8.2 } }, { "code": "T4", "metric": "M19", "value": 22, "unit": "count" }, { "code": "T5", "metric": "M28", "value": 50.0, "unit": "percent" } ],
  "blocks": {
    "staff": { "doctors": [ { "employee_id": "0193…e5", "name": "Иванов Д.", "M22": 78.4, "M23": 70.2, "M26": 6.1, "M34": "12500.00", "plans_presented": 11, "plans_accepted": 6 } ],
               "admins": [ { "membership_id": "0193…m2", "name": "Ким Д.", "D-01": 84, "D-02": 91.5, "D-03_minutes": 7 } ] },
    "problems": { "D-04": 3, "D-05": 12, "D-06": 2, "D-07": [ { "employee_id": "0193…e5", "count": 3 } ], "D-08": [ { "membership_id": "0193…m2", "count": 4 } ], "D-09": 1, "D-10": 0, "D-11": 2 },
    "free_slots": [ { "date": "2026-12-08", "free_minutes": 640 } ] } }
```

### 9.3. `GET /api/v1/dashboard/admin` (DASH-004)

Запрос: `?branch_id=0193…b1&date=2026-12-07` (по умолчанию — сегодня в поясе филиала) · Ответ `200`:
```json
{ "branch_id": "0193…b1", "date": "2026-12-07", "timezone": "Asia/Almaty", "generated_at": "2026-12-07T05:12:00Z",
  "tiles": { "T1": { "total": 46, "arrived": 12, "expected": 31, "no_show": 3 }, "T2": { "today": 4, "tomorrow": 17 }, "T3": 2, "T4": 3, "T5": { "today": 5, "tomorrow": 9 }, "T6": { "booking_requests": 2, "leads": 1 } },
  "blocks": {
    "timeline": [ { "appointment_id": "0193…a1", "start": "2026-12-07T05:00:00Z", "end": "2026-12-07T05:45:00Z", "status": "confirmed", "late_minutes": 12, "doctor": { "id": "0193…e5", "name": "Иванов Д." }, "chair": "Кресло 1", "patient": { "id": "0193…p1", "name": "Ахметова А.", "has_debt": true } } ],
    "debts": [ { "patient_id": "0193…p1", "name": "Ахметова А.", "debt": "12000.00" } ],
    "waitlist_candidates": [ { "waitlist_entry_id": "0193…w1", "patient": "Серикбаев Н.", "fits_slot": "2026-12-07T09:00:00Z" } ],
    "cash_shift": { "id": "0193…cs1", "status": "open", "received": "184000.00" } } }
```
Без `finance.invoice.read` — `debts[].debt` отсутствует, `has_debt` сохраняется; без прав CRM — `T6.leads` отсутствует. Ошибки: `422 VALIDATION_ERROR` (`branch_required`, `date_out_of_range` ±31 день).

### 9.4. `GET /api/v1/dashboard/doctor` (DASH-006, DASH-007)

Запрос: `?date=2026-12-07` (врач — свой `employee_id`); ассистент: `?doctor_id=0193…e5&date=2026-12-07` · Ответ `200`:
```json
{ "doctor": { "id": "0193…e5", "name": "Иванов Д." }, "date": "2026-12-07",
  "schedule": [ { "appointment_id": "0193…a1", "branch": "Центр", "start": "2026-12-07T05:00:00Z", "end": "2026-12-07T05:45:00Z", "status": "arrived", "is_next": true,
    "patient": { "id": "0193…p1", "name": "Ахметова Алия", "age": 34, "alert_categories": ["allergy"], "has_debt": true }, "reason": "Боль 36", "services": ["Лечение кариеса"] } ],
  "unfinished_records": [ { "appointment_id": "0193…a0", "patient": "Серикбаев Н.", "completed_at": "2026-12-07T03:40:00Z", "medical_record_id": null } ],
  "treatment_plans": { "presented_stale": [ { "plan_id": "0193…tp1", "patient": "Ли В.", "presented_at": "2026-11-20" } ], "accepted_without_appointment": 2 },
  "tasks": [ { "task_id": "0193…t3", "title": "Контрольный снимок", "due_at": "2026-12-08T04:00:00Z" } ],
  "recent_patients": [ { "patient_id": "0193…p1", "name": "Ахметова Алия", "last_visit": "2026-12-07" } ],
  "my_metrics": { "period": "2026-12", "M02": "1840000.00", "M22": 78.4, "M26": 6.1, "M28": 54.5 },
  "upcoming_shifts": [ { "date": "2026-12-08", "branch": "Центр", "start": "09:00", "end": "14:00" } ],
  "prep_checklist": [ { "appointment_id": "0193…a1", "missing": ["informed_consent"] } ] }
```
`my_metrics` не возвращается ассистенту; `prep_checklist` — только ассистенту. Ошибки: `422 BUSINESS_RULE_VIOLATION` `rule=NO_LINKED_EMPLOYEE`, `403 FORBIDDEN` (`doctor_id` вне scope ассистента).

### 9.5. `GET /api/v1/dashboard/finance` (DASH-008)

Запрос: `?date_from=2026-12-01&date_to=2026-12-07` · Ответ `200`:
```json
{ "period": { "from": "2026-12-01", "to": "2026-12-07" }, "data_as_of": "2026-12-07T07:55:00Z",
  "tiles": [ { "code": "M03", "value": "3950000.00" }, { "code": "M04", "value": "60000.00" }, { "code": "M05", "value": "3890000.00" }, { "code": "M06", "value": "21400.00" }, { "code": "M13", "value": "640000.00" }, { "code": "M31", "value": "1820000.00", "buckets": { "0_30": "1200000.00", "31_60": "210000.00", "61_90": "100000.00", "90_plus": "310000.00" } }, { "code": "M14", "value": "0.00" } ],
  "blocks": { "open_shifts": [ { "cash_shift_id": "0193…cs1", "register": "Наличные · Центр", "expected_balance": "184000.00" } ], "discrepancies": [ { "cash_shift_id": "0193…cs0", "closed_at": "2026-12-05T15:00:00Z", "difference": "-58.02" } ], "refunds_pending": 2, "payments_by_method": [ { "method": "kaspi_qr", "share": 46.2 } ], "employees_without_payroll_scheme": null } }
```

### 9.6. `GET /api/v1/dashboard/network` (DASH-005)

Запрос: `?date_from=2026-11-01&date_to=2026-11-30&sort_metric=M01` · Ответ `200`:
```json
{ "period": { "from": "2026-11-01", "to": "2026-11-30" },
  "rows": [ { "branch_id": "0193…b1", "name": "Центр", "M01": "12400000.00", "M03": "11900000.00", "M16": null, "M08": "40100.00", "M19": 96, "M22": 79.0, "M24": 70.5, "M26": 4.8, "M28": 55.0, "M31": "1100000.00", "outliers": [] },
           { "branch_id": "0193…b2", "name": "Север", "M01": "6100000.00", "M26": 15.0, "outliers": ["M26"] } ],
  "network": { "M01": "18500000.00", "M22": 57.5, "M26": 7.9 },
  "monthly_trend": [ { "month": "2026-06", "branch_id": "0193…b1", "M01": "11000000.00" } ] }
```
Ошибки: `403 FEATURE_NOT_IN_PLAN` (`multi_branch_analytics`, `required_plan="professional"`).

### 9.7. `GET|POST /api/v1/dashboard/alerts`, `DELETE /api/v1/dashboard/alerts/{id}` (DASH-009)

`POST` запрос: `{ "metric_code": "M26", "branch_ids": ["0193…b2"], "window": "week", "operator": ">", "threshold": 10, "channels": ["in_app", "email"] }` → `201` `{ "id": "0193…al1", …, "last_triggered_at": null }`. `GET` → `{ "data": [ … ] }`. `DELETE` → `204`.
Ошибки: `422 VALIDATION_ERROR` (`unknown_metric`, `too_many_alerts` > 20, `invalid_operator`), `403 FORBIDDEN` (метрика недоступна по правам).

## 10. AUD — детали endpoint

### 10.1. `GET /api/v1/audit-logs` (AUD-003, AUD-004, AUD-008, AUD-009)

Запрос: `?date_from=2026-12-01&date_to=2026-12-07&actor_membership_id=…&patient_id=…&action=payment.refunded,patient.updated&entity_type=invoice&entity_id=…&branch_id=…&actor_type=support&support_grant_id=…&only_sensitive=true&ip=95.56.1.20&limit=100&cursor=…`
Ответ `200`:
```json
{ "data": [ { "id": "0193…al9", "created_at": "2026-12-07T06:10:00Z", "action": "payment.refunded", "action_localized": "Возврат оплаты",
  "actor": { "type": "user", "user_id": "0193…u2", "membership_id": "0193…m2", "name": "Ким Динара", "roles": ["admin"] }, "impersonated_by": null, "support_grant_id": null,
  "entity_type": "refund", "entity_id": "0193…rf1", "entity_accessible": true, "patient_id": "0193…p1", "branch_id": "0193…b1",
  "changes": { "status": { "old": "pending_approval", "new": "completed" }, "amount": { "old": null, "new": "6841.98" } }, "ip": "95.56.1.20", "request_id": "req_01JF…" } ],
  "page": { "next_cursor": "eyJ…", "has_more": true, "limit": 100 } }
```
Ошибки: `422 VALIDATION_ERROR` (`use_archive_export` — период > 13 мес., `period_required`).

### 10.2. `GET /api/v1/audit-logs/{id}` (AUD-003)

Ответ `200`: объект записи (10.1) + `"user_agent"`, `"meta"`, `"hash"` (hex) · Ошибки: общие.

### 10.3. `GET /api/v1/audit-logs/actions` (AUD-003)

Ответ `200`: `{ "data": [ { "code": "patient.medical_viewed", "group": "medical", "name_localized": "Просмотр медданных пациента", "is_sensitive_read": true } ] }` · Ошибки: общие.

### 10.4. `GET /api/v1/audit-logs/entity/{entity_type}/{entity_id}` (AUD-010)

Запрос: `?limit=50&cursor=…` · Ответ `200`: как 10.1, только действия изменений; поля без права (медсодержимое, ИИН) — `"changes": { "iin": { "hidden": true } }`.
Ошибки: `404 NOT_FOUND` (объект вне scope чтения), `422 VALIDATION_ERROR` (`unknown_entity_type`).

### 10.5. `POST /api/v1/audit-logs/patient-report` (AUD-004)

Запрос: `{ "patient_id": "0193…p1", "date_from": null, "date_to": null, "locale": "kk", "version": "patient" }` (`version` ∈ `patient`, `internal`)
Ответ `202`: `{ "report_id": "0193…rp1", "status": "pending" }`; готовность — уведомление и `GET /api/v1/data-exports/{id}` (тип `audit`, формат `pdf`).
Ошибки: `404 NOT_FOUND` (пациент), `422 VALIDATION_ERROR`.

### 10.6. `POST /api/v1/audit-logs/exports` (AUD-005)

Запрос: `{ "date_from": "2026-11-01", "date_to": "2026-11-30", "filters": { "action": ["access.denied"] }, "format": "csv" }` · Ответ `202`: `{ "export_id": "0193…x9", "status": "pending", "password": "Zx8-31q-Lm0", "password_shown_once": true }`
Ошибки: `403 FEATURE_NOT_IN_PLAN` (`audit_export` — архив > 13 мес. или `jsonl`), `403 SUPPORT_SESSION_RESTRICTED`, `429 RATE_LIMITED` (2/сутки).

### 10.7. `GET /api/v1/audit-logs/integrity` (AUD-006)

Ответ `200`: `{ "status": "ok", "last_checked_at": "2026-12-07T22:10:00Z", "checked_range": { "from": "2026-12-05T00:00:00Z", "to": "2026-12-07T21:59:59Z" }, "head_hash": "9f2c…", "anchor_id": "anc_2026-12-07", "sample_history_checked_percent": 1.0 }` (`status` ∈ `ok`, `broken`, `investigating`) · Ошибки: общие.

## 11. WebSocket-события модулей платформы

Канал — api-specification §1.14; комнаты `org:{org_id}:user:{membership_id}` и `org:{org_id}:branch:{branch_id}:staff` (ПМД — новая комната для графиков, создаётся при `subscribe { room: "staff_schedule", branch_id }`).

| Событие | Комната | Полезная нагрузка | Источник |
|---|---|---|---|
| `rbac.changed` | user | `{ membership_id, version }` — SPA перечитывает `/auth/me` | RBAC-007, SET-004 |
| `settings.changed` | org (все user-комнаты) | `{ groups: ["calendar"], version }` | SET-BR-04 |
| `session.revoked` | user | `{ session_id, reason }` — немедленный выход | AUTH-015, RBAC-008 |
| `support.session_started` / `support.session_ended` | org | `{ grant_id, until }` — баннер | AUD-007 |
| `work_shift.created|updated|deleted`, `work_shift.generated` | staff_schedule | смена / агрегат генерации | EMP-008, EMP-009 |
| `employee_absence.created|approved|cancelled` | staff_schedule | отсутствие + `affected_count` | EMP-011 |
| `employee.updated` | staff_schedule | `{ id, color, is_doctor, version }` | EMP-003 |
| `import.progress|validated|completed|failed` | user (инициатор) | `{ import_id, status, progress, stats }` | SET-011 |
| `export.ready` | user | `{ export_id }` | TEN-011, SET-013 |
| `dashboard.invalidate` | branch | `{ blocks: ["T1","T6"] }` | DASH-BR-02 |

## 12. Платформенные endpoint (API админки `apps/platform-admin`, вне `/api/v1` клиники)

### 12.1. `POST /platform/v1/subscription-invoices/{id}/payments` (SUB-005)

Право: `users.is_platform_admin=true` с ролью платформы `billing`. Запрос: `{ "amount": "29900.00", "provider": "invoice", "provider_payment_ref": "PP-55102", "paid_at": "2026-12-09T10:00:00+05:00" }` · Ответ `201`: `{ "invoice": { "id": "0193…si1", "status": "paid" }, "subscription": { "status": "active", "current_period_end": "2027-01-09T00:00:00Z" }, "organization_status": "active" }` · Ошибки: `409 STATE_CONFLICT` (`void`/`paid`), `422 VALIDATION_ERROR` (`duplicate_payment_ref`).

### 12.2. `POST /platform/v1/support/sessions` (AUD-007, ПМД-28)

Право: `users.is_platform_admin=true`, 2FA. Запрос: `{ "organization_id": "0193…o1", "ticket": "#4512" }` · Ответ `201`: `{ "support_session_id": "0193…ss1", "access_token": "eyJ…(amr: [\"support\"], act: {sub: platform_user_id})", "expires_in": 3600, "grant": { "scope": "read_only", "include_medical": false, "expires_at": "2026-12-08T05:00:00Z" } }` · Ошибки: `403 FORBIDDEN` (нет активного гранта; аудит `support.access_expired` при истёкшем), `401 MFA_REQUIRED`.

## 13. Открытые вопросы и предложения к api-specification

1. Добавить в api-specification §1.7 коды из §0.1 (в т.ч. `SUPPORT_SESSION_RESTRICTED` — ПМД-29, `TOKEN_INVALID`, `REAUTH_REQUIRED`, `MFA_FAILED`, `REFRESH_RACE`, `EMAIL_NOT_VERIFIED`, `MFA_ENROLLMENT_REQUIRED`) и в §1.10 — лимиты экспорта разделов (10/сутки), экспорта аудита (2/сутки), `POST /schedules/{id}/regenerate` (1/мин).
2. `PATCH /settings/organization` использует `application/merge-patch+json` — единственное место с этим типом; согласовать, принимать ли его и на других `PATCH` (сейчас — частичный JSON по умолчанию).
3. Новая WS-комната `staff_schedule` (§11) — дополнить api-specification §1.14.
4. Отчёт «кто смотрел данные пациента» (10.5) переиспользует `data_exports` с форматом `pdf` — расширить `data_exports.format` (ПМД-27).
5. Права дашбордов: см. PRD 01 «Открытые вопросы» п. 2; право `org.settings.security` для групп настроек `access`/`security` — ПМД-19.
