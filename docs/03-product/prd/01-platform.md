# PRD 01 — Платформа: AUTH, TEN, SUB, BR, RBAC, EMP, SET, DASH, AUD, I18N

> Версия 1.0 · 2026-12-06 · Автор: бизнес/системный аналитик.
> Канонические источники (при противоречии прав источник, а не этот документ): [../../decision-log.md](../../decision-log.md), [../../05-architecture/database-design.md](../../05-architecture/database-design.md), [../user-roles.md](../user-roles.md), [../../05-architecture/api-specification.md](../../05-architecture/api-specification.md) (часть 1), [../../06-security/security-requirements.md](../../06-security/security-requirements.md) (SEC-001…SEC-136), [../../05-architecture/multi-tenancy.md](../../05-architecture/multi-tenancy.md), [../../04-design/screen-map.md](../../04-design/screen-map.md).
> Каталог endpoint этого документа: [../../05-architecture/api/01-platform.md](../../05-architecture/api/01-platform.md). Нефункциональные требования: [05-nfr.md](05-nfr.md).

## 0. Как читать документ

### 0.1. Формат требования

Каждое функциональное требование имеет ID `<ПРЕФИКС>-NNN` (сквозная нумерация внутри префикса, D-009) и поля:

| Поле | Содержание |
|---|---|
| **История** | User story «Как …, я хочу …, чтобы …» |
| **Приоритет** | MoSCoW + этап (A — MVP, B — Growth, C — Enterprise, REG — регуляторный трек) |
| **Права / функция тарифа** | Код права из user-roles.md и scope; `feature` из `platform.features`, если требуется |
| **Экраны / API** | SCR-ID из screen-map.md; endpoint из api/01-platform.md |
| **Сценарий** | Пронумерованные шаги |
| **Входные данные и проверки** | Поля (имена = поля БД), точные правила валидации |
| **Результат** | Что создаётся/меняется, что возвращается |
| **Ошибки** | HTTP + `code` (api-specification §1.7) и `details.rule` для `BUSINESS_RULE_VIOLATION` |
| **Состояния UI** | loading / empty / error / success |
| **Аудит** | Действие в `audit.audit_logs.action` и/или событие `auth_events.event` |
| **Связи** | Другие модули и требования |
| **Критерии приёмки** | Given / When / Then, включая негативные случаи |

Бизнес-правила модуля нумеруются `<ПРЕФИКС>-BR-NN` и действуют для всех требований модуля.

### 0.2. Общие правила (не повторяются в каждом требовании)

1. **Общие ошибки любого аутентифицированного endpoint**: `401 UNAUTHENTICATED` (нет/просрочен токен), `401 MFA_REQUIRED`, `403 MFA_ENROLLMENT_REQUIRED` (SEC-009), `403 FORBIDDEN` (`details.required_permission`, `details.scope`), `404 NOT_FOUND` (нет объекта, другая организация или вне scope чтения — SEC-023), `403 SUBSCRIPTION_INACTIVE` (запись при `suspended`/`cancelled`/`deleted`, TEN-008), `422 VALIDATION_ERROR`, `429 RATE_LIMITED`, `500 INTERNAL`, `503 MAINTENANCE`. В требованиях перечислены только специфичные ошибки.
2. **Изменение существующих объектов** — с `If-Match: "v<version>"`; несовпадение → `409 VERSION_CONFLICT`, UI — диалог SCR-1506.
3. **Архивирование вместо удаления** мастер-данных (`archived_at`, `archived_by`); `DELETE` — только для объектов без юридического значения (api-specification §1.16).
4. **Общие состояния UI**: *loading* — скелетон формы/таблицы (не спиннер на весь экран), кнопка действия блокируется со спиннером на время запроса; *error* — тост с текстом `title` ошибки и `request_id` (копируется по клику), введённые данные формы сохраняются; ошибки `VALIDATION_ERROR` — под полями по `errors[].field`; *success* — тост «Сохранено» и обновление данных через инвалидацию кэша TanStack Query; *offline* — баннер SCR-1507, кнопки записи блокируются.
5. **Аудит изменений** пишется в той же транзакции, что и бизнес-изменение; `changes` — `{"field":{"old":…,"new":…}}`, чувствительные значения (ИИН, секреты) маскируются (SEC-092, SEC-093).
6. **Время** хранится в UTC; отображается в часовом поясе филиала (`branches.timezone`), для объектов уровня организации — в `organizations.default_timezone` (I18N-004).
7. Организация определяется только из access-токена (claim `org`); `organization_id` в теле запроса игнорируется (SEC-024).
8. Пометки о фактах конкурентов: [подтверждено] — наблюдалось в продукте/документации вендора, [заявление вендора] — маркетинг, [гипотеза] — вывод аналитика.

---

## 1. AUTH — Аутентификация и сессии

**Назначение.** Создание учётных записей, вход, второй фактор, сессии и токены, восстановление доступа, смена организации. Глобальная учётная запись `users` + членства `memberships` (D-005): один логин — несколько клиник.

**Пользователи.** Владелец, регистрирующий клинику (гость → `owner`); приглашённый сотрудник (любая роль); любой пользователь с членством; сотрудник поддержки Tisi (`users.is_platform_admin`) — только через AUD-007.

**Бизнес-цель.** Регистрация → первая запись в календаре ≤ 15 минут (user-journeys, метрика), при этом защита уровня медицинской системы: 2FA, ротация токенов, отзыв доступа ≤ 60 с. Конкуренты: у OdontoFlow нет 2FA, управления сессиями и журнала действий [подтверждено, research/raw-odontoflow-app.md §9]; у Dentist Plus 2FA TOTP появилась в 02.2026, ограничение по IP, автовыход при бездействии [подтверждено, research/raw-dentist-plus.md §12.2] — для нас это базовая планка, а не преимущество.

### 1.1. Бизнес-правила AUTH

- **AUTH-BR-01.** Учётная запись глобальна в пределах ячейки (`users.email` UNIQUE, citext). Пользователь двух ячеек (KZ и UZ) — две независимые учётные записи (multi-tenancy §7.3).
- **AUTH-BR-02.** Регистрация создаёт **новую организацию** и делает регистрирующего её владельцем. Сотрудник существующей клиники **не регистрируется сам** — он принимает приглашение (AUTH-018/019). Самостоятельного «вступления» в организацию нет.
- **AUTH-BR-03.** Ответы на `register`, `login`, `password/forgot` не раскрывают существование учётной записи (SEC-004): одинаковые тело, код и время ответа.
- **AUTH-BR-04.** Вход в организацию невозможен без подтверждённого email (`users.email_verified_at`), кроме принятия приглашения — там владение адресом доказано токеном приглашения (SEC-007).
- **AUTH-BR-05.** Пароль: 10–128 символов Unicode после NFC-нормализации, проверка по локальному списку утёкших паролей и zxcvbn ≥ 3, не содержит email и имя (SEC-001). Хэш argon2id (SEC-002). Принудительной периодической смены нет.
- **AUTH-BR-06.** Access-токен — JWT EdDSA, 15 мин, только в памяти SPA; refresh — cookie `__Host-tisi_rt`, 30 дней скользящий, абсолютный предел сессии 90 дней, ротация при каждом обновлении, повторное использование → отзыв сессии (api-specification §1.3, SEC-011–SEC-013).
- **AUTH-BR-07.** Не более 10 активных сессий на пользователя; при открытии 11-й отзывается самая давно неактивная (SEC-014).
- **AUTH-BR-08.** 2FA (TOTP) обязательна для пользователей с ролью `owner`, `manager`, `accountant` в любой организации (и кастомных ролей с правами `rbac.*`, `org.export.full`, `org.support_access.manage`, `org.delete`); льготный период 7 дней; организация может расширить список ролей и сократить период до 0 (SEC-009).
- **AUTH-BR-09.** Чувствительные действия требуют повторной аутентификации, если с последней проверки в сессии прошло > 10 мин (SEC-016): смена пароля/email, 2FA, полный экспорт, экспорт пациентов, удаление пациента, управление ролями, выдача ролей `owner`/`manager`/`accountant`, доступ поддержки, удаление организации, учётные данные интеграций, списание долга, смена платёжных данных подписки.
- **AUTH-BR-10.** Отзыв доступа (смена пароля, приостановка членства, смена ролей, блокировка пользователя) действует на REST ≤ 60 с и на WebSocket немедленно (SEC-015).
- **AUTH-BR-11.** Все события аутентификации пишутся в `auth_events` (SEC-019); пароли, коды и токены не пишутся никогда.
- **AUTH-BR-12.** Лимиты: login 5/15 мин на (email, IP) и 20/15 мин на IP, 10 неудач подряд → блокировка 15 мин; forgot 3/час на email и 10/час на IP; mfa/verify 5/5 мин на сессию (api-specification §1.10, SEC-005).
- **AUTH-BR-13.** Одноразовые email-токены (`email_tokens`): 256 бит, в БД — SHA-256, передаются во фрагменте URL (`#token=`), TTL: `verify_email` — 24 ч, `reset_password` — 30 мин, `change_email` — 24 ч, разблокировка — 30 мин. Новый токен той же цели инвалидирует предыдущие.

### 1.2. Диаграммы AUTH

#### Регистрация клиники (AUTH-001, AUTH-002, TEN-001)

```mermaid
sequenceDiagram
    autonumber
    actor G as Гость (будущий владелец)
    participant SPA as SPA (SCR-008)
    participant API as api: AuthController
    participant DB as PostgreSQL (kz1)
    participant Q as worker (mail-system)
    G->>SPA: email, пароль, ФИО, телефон, название клиники, согласие с офертой
    SPA->>API: POST /api/v1/auth/register (+captcha_token)
    API->>API: rate limit, captcha, валидация пароля (SEC-001)
    alt email уже зарегистрирован
        API->>Q: письмо «У вас уже есть аккаунт — войдите или восстановите пароль»
    else новый email
        API->>DB: BEGIN; INSERT users (email_verified_at=NULL)
        API->>DB: set_config('app.organization_id', new_org_id, true)
        API->>DB: INSERT organizations (status='trial', trial_ends_at=NULL), roles×7, role_permissions,<br/>branches (первый), memberships(owner, branch_scope='all'), membership_roles,<br/>number_sequences, справочники, шаблоны, subscriptions(status='trialing')
        API->>DB: INSERT email_tokens(purpose='verify_email'), outbox organization.created; COMMIT
        API->>Q: письмо со ссылкой подтверждения (#token=…)
    end
    API-->>SPA: 202 {"status":"verification_sent"} (одинаково в обеих ветках)
    SPA-->>G: экран «Проверьте почту» + «Отправить ещё раз»
    G->>SPA: переход по ссылке (SCR-005)
    SPA->>API: POST /api/v1/auth/email/verify {token}
    API->>DB: email_verified_at=now(); trial_ends_at=now()+14d; subscriptions.current_period_end=+14d;<br/>INSERT auth_sessions, refresh_tokens
    API-->>SPA: 200 access_token + Set-Cookie __Host-tisi_rt
    SPA-->>G: мастер онбординга (SCR-009)
```

#### Вход с 2FA (AUTH-003, AUTH-005)

```mermaid
sequenceDiagram
    autonumber
    actor U as Пользователь
    participant SPA as SPA (SCR-001/002)
    participant API as api: AuthController
    participant R as Redis (rate limit)
    participant DB as PostgreSQL
    U->>SPA: email + пароль
    SPA->>API: POST /api/v1/auth/login {email, password, organization_id?}
    API->>R: проверка лимитов (email+IP, IP)
    API->>DB: SELECT users; argon2id verify (фиктивная проверка, если нет пользователя)
    alt неверно
        API->>DB: failed_login_count+1; auth_events login_failed; при 10 → locked_until=+15 мин, event locked
        API-->>SPA: 401 UNAUTHENTICATED (или 423 LOCKED)
    else верно, mfa_enabled = true
        API->>DB: INSERT auth_sessions (mfa_verified_at=NULL)
        API-->>SPA: 401 MFA_REQUIRED {details: mfa_token (5 мин), methods}
        U->>SPA: 6-значный код TOTP или код восстановления
        SPA->>API: POST /api/v1/auth/mfa/verify {mfa_token, code}
        API->>DB: проверка TOTP ±1 шаг, step > last_used_step
        alt код неверен
            API->>DB: auth_events mfa_failed
            API-->>SPA: 401 MFA_FAILED (5 попыток / 5 мин)
        else код верен
            API->>DB: mfa_verified_at=now(); last_used_step; INSERT refresh_tokens; failed_login_count=0;<br/>last_login_at; auth_events login_success
            API-->>SPA: 200 access_token (amr=[pwd,mfa], org, mid) + Set-Cookie
        end
    else верно, 2FA не включена
        API->>DB: INSERT auth_sessions, refresh_tokens; auth_events login_success
        API-->>SPA: 200 access_token (amr=[pwd]; mfa_enroll=true, если льготный период истёк) + Set-Cookie
    end
    SPA->>SPA: если членств > 1 и организация не выбрана → SCR-007
```

#### Ротация refresh-токена (AUTH-009)

```mermaid
sequenceDiagram
    autonumber
    participant T1 as Вкладка 1
    participant T2 as Вкладка 2
    participant SPA as SPA (navigator.locks + BroadcastChannel)
    participant API as api: POST /auth/refresh
    participant DB as PostgreSQL
    T1->>SPA: access token истекает (за 60 с до exp) или 401
    SPA->>SPA: navigator.locks.request('tisi-refresh')
    SPA->>API: POST /auth/refresh (cookie R1, X-Requested-With: tisi-web, {organization_id})
    API->>DB: BEGIN; SELECT refresh_tokens WHERE token_hash=sha256(R1) FOR UPDATE
    alt R1 не найден / истёк / сессия отозвана / выдан до password_changed_at / сессия > 90 дней
        API-->>SPA: 401 UNAUTHENTICATED + удаление cookie → SCR-001
    else R1.used_at IS NULL
        API->>DB: R1.used_at=now(); INSERT R2 (replaced_by), auth_sessions.last_seen_at; COMMIT
        API-->>SPA: 200 access_token + Set-Cookie R2
        SPA->>T2: BroadcastChannel: новый access token
    else R1.used_at IS NOT NULL, ≤ 10 с назад и тот же отпечаток (ip/24 + hash UA)
        API-->>SPA: 409 REFRESH_RACE (сессия не отзывается; клиент берёт токен из BroadcastChannel)
    else R1 уже использован (кража)
        API->>DB: auth_sessions.revoked_at, revoke_reason='reuse_detected'; auth_events token_reuse_detected
        API->>API: Redis revoked:sid; разрыв WebSocket сессии
        API-->>SPA: 401 UNAUTHENTICATED; письмо пользователю «Возможна кража сессии»
    end
```

### 1.3. Требования AUTH

#### AUTH-001. Регистрация новой клиники

- **История.** Как владелец клиники, я хочу зарегистрироваться одной формой и сразу получить настроенную организацию, чтобы начать работу в тот же день.
- **Приоритет:** Must · A. **Права:** гость (`@Public`). **Экран:** SCR-008. **API:** `POST /auth/register`.
- **Сценарий.**
  1. Гость открывает `/signup`, заполняет форму; язык формы — по I18N-002.
  2. SPA проверяет поля локально (Zod-схема `RegisterRequest` из `@tisi/contracts`) и получает токен капчи (self-hosted, SEC-055).
  3. Сервер проверяет лимит (5 регистраций/час на IP), капчу, поля.
  4. Если email свободен — в одной транзакции создаются `users` и организация по TEN-001, токен `verify_email`, письмо. Если email занят — данные не создаются, на адрес уходит письмо «у вас уже есть аккаунт».
  5. Ответ одинаковый: `202 {"status":"verification_sent"}`. SPA показывает «Проверьте почту <email>» с кнопкой повторной отправки (AUTH-002) и ссылкой «Изменить email» (возврат к форме).
- **Входные данные и проверки.**

| Поле | Обяз. | Правило |
|---|---|---|
| `email` | да | trim, lower-case, ≤ 254, формат RFC 5322 (упрощённый), домен с MX-записью — Should |
| `password` | да | AUTH-BR-05; ошибки `password_too_short`, `password_too_long`, `password_too_weak`, `password_breached`, `password_contains_identity` |
| `first_name`, `last_name` | да | 1–100 символов после trim; буквы любых алфавитов, пробел, дефис, апостроф |
| `phone` | да | E.164 через libphonenumber, регион по умолчанию KZ (D-010); код `invalid_phone` |
| `clinic_name` | да | 2–200 символов после trim → `organizations.name` |
| `country_code` | да | `KZ` (на этапе A единственное разрешённое значение; прочие страны — после открытия ячеек) |
| `city` | нет | ≤ 100; используется для предложения `default_timezone` (I18N-004) |
| `locale` | да | `ru` / `kk` / `en` → `users.locale` и `organizations.default_locale` |
| `slug` | нет | `^[a-z0-9-]{3,40}$`, не из списка зарезервированных (`api`, `app`, `www`, `admin`, `book`, `support`, `help`, `status`, `tisi`, `static`, `cdn`, `mail`); если не передан — генерируется транслитерацией `clinic_name` + числовой суффикс при занятости; занятость → `422 VALIDATION_ERROR` `{field:"slug", code:"slug_taken"}` с `details.suggestion` |
| `accept_terms` | да | `true` (оферта и договор поручения на обработку ПДн, D-015); фиксируется версия документов (см. «Предложения к модели данных», ПМД-01) |
| `captcha_token` | да | проверка на сервере; провал → `422 VALIDATION_ERROR` `{field:"captcha_token", code:"captcha_failed"}` |

- **Результат.** `users` (`status='active'`, `email_verified_at=NULL`, `locale`), организация и всё по TEN-001, `email_tokens(purpose='verify_email')`. Токены сессии **не выдаются** до подтверждения email (AUTH-BR-04, SEC-004). Неподтверждённая регистрация старше 7 дней удаляется задачей `auth.purge-unverified` (пользователь без других членств и его организация без данных).
- **Ошибки.** `422 VALIDATION_ERROR` (поля выше), `429 RATE_LIMITED`. Код «email занят» **не существует** (AUTH-BR-03).
- **Состояния UI.** loading — кнопка «Создать клинику» со спиннером; error — ошибки под полями, пароль не очищается; success — экран «Проверьте почту» с таймером повторной отправки 60 с; индикатор силы пароля обновляется по мере ввода (zxcvbn на клиенте, финальная проверка — сервер).
- **Аудит.** `auth_events`: нет (регистрация не вход). `audit_logs`: `organization.created` (`actor_type='user'`, `organization_id` = новая организация).
- **Связи.** TEN-001 (состав создаваемого), AUTH-002, SUB-002 (триал стартует после подтверждения), I18N-002.
- **Критерии приёмки.**
  - Given новый email и пароль `Kaspi-Dent!2026a`, When `POST /auth/register`, Then `202`, в БД есть `users` с `email_verified_at IS NULL`, `organizations.status='trial'`, `trial_ends_at IS NULL`, одно членство с ролью `owner`, письмо отправлено.
  - Given email уже зарегистрирован, When регистрация с этим email, Then ответ побайтно совпадает с успешным (кроме `request_id`), новой организации нет, на адрес ушло письмо «у вас уже есть аккаунт».
  - Given пароль `Qwerty12345`, When регистрация, Then `422 VALIDATION_ERROR`, `errors[0].code = "password_too_weak"`, данные не созданы.
  - Given `slug = "admin"`, When регистрация, Then `422`, `errors[0] = {field:"slug", code:"slug_reserved"}`.
  - Given 5 регистраций с одного IP за час, When 6-я, Then `429 RATE_LIMITED` с `Retry-After`.

#### AUTH-002. Подтверждение email и повторная отправка письма

- **История.** Как новый владелец, я хочу подтвердить email по ссылке и сразу попасть в мастер настройки, чтобы не вводить пароль повторно.
- **Приоритет:** Must · A. **Права:** гость. **Экраны:** SCR-005, SCR-008. **API:** `POST /auth/email/verify`, `POST /auth/email/resend`.
- **Сценарий.**
  1. Пользователь открывает ссылку `/verify-email#token=…`; SPA отправляет `POST /auth/email/verify {token}`.
  2. Сервер находит `email_tokens` по SHA-256, проверяет `purpose='verify_email'`, `used_at IS NULL`, `expires_at > now()`.
  3. В транзакции: `used_at=now()`, `users.email_verified_at=now()`; для организации, созданной при регистрации, — старт триала (SUB-002); создаётся `auth_sessions` + `refresh_tokens`.
  4. Ответ — токены (как AUTH-003); SPA открывает SCR-009 (мастер онбординга).
  5. Повторная отправка: на экране «Проверьте почту» кнопка доступна через 60 с; `POST /auth/email/resend {email}` → всегда `202`.
- **Проверки.** `token` — base64url, 43 символа; лимит resend — 3/час на email, 10/час на IP. Автовход после подтверждения выполняется, только если подтверждение произошло в течение 24 ч с момента выпуска токена (TTL токена) и у пользователя нет 2FA; иначе после подтверждения показывается SCR-001.
- **Результат.** `email_verified_at`, сессия, access-токен с `org` = организация регистрации, cookie refresh.
- **Ошибки.** `410 TOKEN_INVALID` (неизвестен, использован, истёк — один код, SEC-006), `429 RATE_LIMITED`.
- **Состояния UI.** loading — «Подтверждаем адрес…»; error `TOKEN_INVALID` — «Ссылка недействительна или устарела» + поле email и кнопка «Отправить новую ссылку»; success — переход в мастер.
- **Аудит.** `auth_events`: `login_success` (`meta.method='email_verification'`).
- **Связи.** AUTH-001, SUB-002, TEN-003.
- **Критерии приёмки.**
  - Given действующий токен, When `POST /auth/email/verify`, Then `200`, `email_verified_at` заполнен, `trial_ends_at = verified_at + 14 дней`, `subscriptions.status='trialing'`.
  - Given токен уже использован, When повторный `verify`, Then `410 TOKEN_INVALID`, сессия не создана.
  - Given выпущены два токена подряд, When используется первый, Then `410 TOKEN_INVALID` (новый инвалидирует старый).
  - Given неизвестный email, When `POST /auth/email/resend`, Then `202` с тем же телом, письма нет.

#### AUTH-003. Вход по email и паролю

- **История.** Как сотрудник клиники, я хочу войти по email и паролю и попасть на свой стартовый экран, чтобы начать работу.
- **Приоритет:** Must · A. **Права:** гость. **Экраны:** SCR-001, SCR-007. **API:** `POST /auth/login`.
- **Сценарий.**
  1. Пользователь вводит email и пароль; SPA передаёт также `organization_id` последней использованной организации из `localStorage` (подсказка, не доверенное значение).
  2. Сервер применяет лимиты (AUTH-BR-12), проверяет пароль (argon2id; при отсутствии пользователя — фиктивная проверка, SEC-004).
  3. Проверка статуса: `users.status='disabled'` → тот же ответ, что и неверный пароль; `locked_until > now()` → `423 LOCKED`; `email_verified_at IS NULL` → `403 EMAIL_NOT_VERIFIED` (пароль верен — раскрытие допустимо) с кнопкой повторной отправки письма.
  4. Если `mfa_enabled` → AUTH-005. Иначе создаётся сессия и токены.
  5. Выбор организации: активные членства (`memberships.status='active'`) пользователя; если подсказка `organization_id` совпадает с активным членством — токен для неё; если активное членство одно — для него; если > 1 без подсказки — токен без `org`, SPA показывает SCR-007; если 0 активных, но есть `invited` — SCR-007 с приглашениями (AUTH-019); если нет ни одного — экран «Нет доступа ни к одной клинике» + «Зарегистрировать клинику».
  6. Если пользователь подпадает под обязательную 2FA и льготный период истёк — токен ограниченный (AUTH-008).
  7. SPA открывает стартовый экран роли (screen-map §21) или `memberships.ui_preferences.start_screen` (SET-003).
- **Проверки.** `email` 1–254, `password` 1–128 (на входе не применяются правила силы пароля). Пароль с устаревшими параметрами argon2 перехэшируется (SEC-002).
- **Результат.** `auth_sessions` (`ip`, `user_agent`, `device_label` из UA), `refresh_tokens`, `users.last_login_at`, `failed_login_count=0`; ответ: `access_token`, `expires_in=900`, `user`, `active_organization_id`, `memberships[]` (id, организация, роли, статус); cookie `__Host-tisi_rt`. При превышении 10 сессий — отзыв самой старой (AUTH-BR-07). При входе с нового устройства — письмо (SEC-017).
- **Ошибки.** `401 UNAUTHENTICATED` (неверная пара/нет пользователя/disabled — один ответ), `401 MFA_REQUIRED`, `403 EMAIL_NOT_VERIFIED`, `423 LOCKED` (`details.locked_until`), `429 RATE_LIMITED`.
- **Состояния UI.** loading — кнопка «Войти» со спиннером; error — «Неверный email или пароль» над формой (не у поля), пароль очищается, email сохраняется; `LOCKED` — «Вход временно заблокирован до 14:35. Мы отправили письмо со ссылкой для разблокировки»; success — переход.
- **Аудит.** `auth_events`: `login_success` / `login_failed` (`email_attempted`, `meta.reason`: `bad_credentials`, `disabled`, `not_verified`) / `locked`.
- **Связи.** AUTH-004, AUTH-005, AUTH-008, AUTH-010, SET-003.
- **Критерии приёмки.**
  - Given активный пользователь с одним членством, When верные email и пароль, Then `200`, access-токен содержит `org` и `mid` этого членства, установлен cookie `__Host-tisi_rt` с `HttpOnly; Secure; SameSite=Strict`.
  - Given пользователь с двумя членствами и без подсказки, When вход, Then токен без `org`, `memberships` содержит 2 элемента, SPA показывает SCR-007.
  - Given несуществующий email и неверный пароль у существующего, When вход, Then оба ответа `401 UNAUTHENTICATED` с одинаковым телом; разница медиан времени < 15 % на 200 запросах.
  - Given `email_verified_at IS NULL`, When верный пароль, Then `403 EMAIL_NOT_VERIFIED`, сессия не создана.

#### AUTH-004. Защита от перебора, блокировка и разблокировка

- **История.** Как пользователь, я хочу, чтобы подбор моего пароля блокировался, а я мог сам разблокировать вход, чтобы злоумышленник не держал меня заблокированным.
- **Приоритет:** Must · A. **Права:** гость. **Экран:** SCR-001. **API:** `POST /auth/login`, `POST /auth/unlock`.
- **Сценарий.**
  1. Каждая неудача увеличивает `users.failed_login_count`; лимиты скользящего окна — в Redis (AUTH-BR-12).
  2. На 10-й неудаче подряд: `locked_until = now() + 15 мин`, событие `locked`, письмо со ссылками «Это не я» (сброс пароля) и «Разблокировать» (одноразовый токен, 30 мин).
  3. `POST /auth/unlock {token}` снимает блокировку (`locked_until=NULL`, `failed_login_count=0`); сессии не создаются — пользователь входит обычным способом.
  4. Неудачи 2FA считаются отдельно: 10 подряд → такая же блокировка (SEC-005).
- **Ошибки.** `423 LOCKED` (даже при верном пароле, пока блокировка активна), `410 TOKEN_INVALID` для unlock, `429 RATE_LIMITED` (лимит окна; отличается от блокировки аккаунта).
- **Состояния UI.** Таймер до разблокировки; ссылка «Восстановить пароль».
- **Аудит.** `auth_events`: `login_failed`, `locked`, `meta.unlocked_via='email'` в событии `login_success` следующего входа; `audit_logs` не пишется (событие глобального пользователя).
- **Связи.** AUTH-003, AUTH-005, AUTH-012.
- **Критерии приёмки.**
  - Given 10 неверных паролей подряд, When 11-я попытка с верным паролем, Then `423 LOCKED`, `auth_events.event='locked'`, письмо отправлено (SEC-005).
  - Given блокировка и действующая ссылка разблокировки, When `POST /auth/unlock`, Then `204`, следующий вход с верным паролем успешен.
  - Given 5 неудач с пары (email, IP) за 15 мин, When 6-я попытка, Then `429 RATE_LIMITED`, `failed_login_count` не увеличивается.

#### AUTH-005. Подтверждение входа вторым фактором

- **История.** Как пользователь с 2FA, я хочу подтвердить вход кодом из приложения-аутентификатора или кодом восстановления, чтобы украденный пароль не давал доступа.
- **Приоритет:** Must · A. **Права:** гость с `mfa_token`. **Экран:** SCR-002. **API:** `POST /auth/mfa/verify`.
- **Сценарий.**
  1. После верного пароля сервер создаёт `auth_sessions` с `mfa_verified_at=NULL` и отвечает `401 MFA_REQUIRED` с `details.mfa_token` (JWT `typ=mfa_challenge`, `sid`, TTL 5 мин) и `details.methods=["totp","recovery_code"]`.
  2. Пользователь вводит 6 цифр TOTP (автоотправка после 6-й цифры) или переключается на «Код восстановления» (10 символов base32, дефисы и регистр игнорируются).
  3. Сервер проверяет код: TOTP RFC 6238, ±1 шаг, шаг > `mfa_factors.last_used_step`; код восстановления — сравнение с `mfa_recovery_codes.code_hash` (argon2id), `used_at IS NULL`.
  4. Успех: `mfa_verified_at`, `last_used_step` или `used_at` кода, refresh-токен, access-токен с `amr=["pwd","mfa"]`. Если использован код восстановления и осталось ≤ 3 — баннер «Осталось N кодов, создайте новые» (AUTH-007).
  5. Сессии без подтверждения через 10 мин отзываются (`revoke_reason='mfa_timeout'`, ПМД-03).
- **Ошибки.** `401 MFA_FAILED` (неверный/повторный код), `401 UNAUTHENTICATED` (`mfa_token` истёк — вернуться к паролю), `429 RATE_LIMITED` (5/5 мин на сессию), `423 LOCKED` (10 неудач подряд).
- **Состояния UI.** Поле из 6 ячеек, автофокус, вставка из буфера; error — «Неверный код», поле очищается; ссылка «Не могу ввести код» → инструкция AUTH-007 (сброс через поддержку).
- **Аудит.** `auth_events`: `mfa_failed`, `login_success` (`meta.mfa_method`: `totp` / `recovery_code`).
- **Связи.** AUTH-003, AUTH-006, AUTH-007.
- **Критерии приёмки.**
  - Given верный код TOTP, When `POST /auth/mfa/verify`, Then `200`, access-токен с `amr` = `["pwd","mfa"]`.
  - Given код уже принят в этом 30-секундном шаге, When повтор того же кода, Then `401 MFA_FAILED` (SEC-008).
  - Given код восстановления использован ранее, When повтор, Then `401 MFA_FAILED`; Given неиспользованный — `200` и `used_at` заполнен.
  - Given `mfa_token` выдан 6 минут назад, When verify, Then `401 UNAUTHENTICATED`.

#### AUTH-006. Подключение 2FA (TOTP) и коды восстановления

- **История.** Как пользователь, я хочу подключить приложение-аутентификатор и получить коды восстановления, чтобы защитить учётную запись.
- **Приоритет:** Must · A. **Права:** аутентифицированный пользователь (без права организации). **Экран:** SCR-1302. **API:** `POST /auth/mfa/totp/setup`, `POST /auth/mfa/totp/confirm`.
- **Сценарий.**
  1. Пользователь в «Безопасность» нажимает «Подключить 2FA»; при необходимости — повторная аутентификация (AUTH-017).
  2. `setup` создаёт неподтверждённый `mfa_factors` (секрет 160 бит, зашифрован AES-256-GCM) и возвращает `secret` (base32) и `otpauth_uri` (`otpauth://totp/Tisi:<email>?secret=…&issuer=Tisi&digits=6&period=30`). QR-код рисуется в браузере (внешние сервисы QR запрещены). Повторный `setup` до подтверждения заменяет неподтверждённый фактор.
  3. Пользователь вводит код из приложения → `confirm`: `confirmed_at`, `users.mfa_enabled=true`, генерируются 10 кодов восстановления (хэши в `mfa_recovery_codes`).
  4. Коды показываются **один раз** с кнопками «Скачать .txt», «Копировать», «Печать»; закрыть окно можно только после отметки «Я сохранил коды».
  5. Письмо «2FA включена» (SEC-017). Текущая сессия получает `mfa_verified_at=now()`.
- **Проверки.** `code` — 6 цифр; неподтверждённый фактор живёт 15 мин.
- **Ошибки.** `401 REAUTH_REQUIRED`, `401 MFA_FAILED` (неверный код при confirm), `409 STATE_CONFLICT` (2FA уже включена).
- **Состояния UI.** Шаги «1. Отсканируйте QR → 2. Введите код → 3. Сохраните коды»; ссылка «Не получается отсканировать» показывает секрет текстом группами по 4.
- **Аудит.** `auth_events`: `mfa_enabled`.
- **Связи.** AUTH-008, AUTH-017, SET-002.
- **Критерии приёмки.**
  - Given вход 5 минут назад, When `setup` и `confirm` с верным кодом, Then `users.mfa_enabled=true`, ответ содержит 10 кодов, в БД хранятся только хэши.
  - Given вход 30 минут назад без reauth, When `setup`, Then `401 REAUTH_REQUIRED`.
  - Given неверный код при confirm, Then `401 MFA_FAILED`, `mfa_enabled` остаётся `false`.

#### AUTH-007. Отключение 2FA, перевыпуск кодов, сброс через поддержку

- **История.** Как пользователь, я хочу перевыпустить коды восстановления или отключить 2FA, а при утере телефона — восстановить доступ через поддержку, не теряя учётную запись.
- **Приоритет:** Must · A. **Права:** аутентифицированный пользователь; сброс — сотрудник платформы. **Экраны:** SCR-1302, SCR-002. **API:** `DELETE /auth/mfa/totp`, `POST /auth/mfa/recovery-codes/regenerate`.
- **Сценарий.**
  1. Перевыпуск: reauth с вводом TOTP (SEC-008) → старые коды помечаются использованными, выдаются 10 новых (показ один раз).
  2. Отключение: reauth с TOTP → `mfa_factors` удаляется (не журнал), `mfa_enabled=false`, коды удаляются, все сессии кроме текущей отзываются (`revoke_reason='mfa_change'`, ПМД-03), письмо. Отключение **запрещено**, если 2FA обязательна для пользователя (AUTH-008) и льготный период истёк.
  3. Утеря устройства без кодов: ссылка «Не могу ввести код» → инструкция обращения в поддержку. Поддержка проверяет личность (видеозвонок с документом или письменное подтверждение владельца организации), сброс выполняется с задержкой 24 ч (последнего владельца — 72 ч) и уведомлением пользователя и всех владельцев его организаций; пользователь может отменить сброс по ссылке в письме (SEC-010).
- **Ошибки.** `401 REAUTH_REQUIRED`, `422 BUSINESS_RULE_VIOLATION` `rule=MFA_REQUIRED_BY_POLICY`, `409 STATE_CONFLICT` (2FA не включена).
- **Аудит.** `auth_events`: `mfa_disabled`, `mfa_reset_by_support`; `audit_logs`: `mfa.reset_by_support` (`actor_type='support'`) в каждой организации пользователя.
- **Связи.** AUTH-006, AUTH-008, AUD-007.
- **Критерии приёмки.**
  - Given владелец после льготного периода, When `DELETE /auth/mfa/totp`, Then `422`, `details.rule="MFA_REQUIRED_BY_POLICY"`.
  - Given врач с включённой 2FA и 3 сессиями, When отключает 2FA с reauth, Then 2 другие сессии отозваны ≤ 60 с, письмо отправлено.
  - Given перевыпуск кодов, When вход со старым кодом восстановления, Then `401 MFA_FAILED`.

#### AUTH-008. Обязательная 2FA для привилегированных ролей

- **История.** Как владелец клиники, я хочу, чтобы все, кто управляет деньгами и доступами, обязательно использовали 2FA, чтобы кража пароля не приводила к утечке.
- **Приоритет:** Must · A. **Права:** система; настройка — `org.settings.update` + reauth. **Экраны:** SCR-001, SCR-1302, SCR-1305. **API:** `POST /auth/login`, `GET /auth/me`.
- **Сценарий.**
  1. При первом назначении пользователю роли из AUTH-BR-08 (в любой организации) фиксируется начало льготного периода (`users.mfa_required_since`, ПМД-02).
  2. В льготный период после каждого входа — обязательный экран «Подключите 2FA» с кнопками «Подключить» и «Напомнить позже (осталось N дней)».
  3. После льготного периода вход выдаёт ограниченный токен (`mfa_enroll=true`): доступны только `/auth/mfa/*`, `/auth/logout`, `/auth/me`; остальные → `403 MFA_ENROLLMENT_REQUIRED`; SPA показывает экран подключения без возможности отложить.
  4. Организация может расширить `settings.security.mfa_required_roles` (напр. `doctor`, `admin`) и сократить `settings.security.mfa_grace_days` (0–7) — SET-006. Ослабить базовую политику нельзя.
  5. Пользователь состоит в нескольких организациях → применяется самая строгая политика.
- **Ошибки.** `403 MFA_ENROLLMENT_REQUIRED`.
- **Аудит.** `auth_events`: `login_success` с `meta.mfa_enroll_required=true`.
- **Связи.** AUTH-006, RBAC-007, SET-006.
- **Критерии приёмки.**
  - Given пользователь получил роль `owner` 8 дней назад и не подключил 2FA, When входит и запрашивает `GET /patients`, Then `403 MFA_ENROLLMENT_REQUIRED`; When подключает TOTP, Then получает токен с `amr=["pwd","mfa"]` (SEC-009).
  - Given роль `manager` назначена 2 дня назад, When вход, Then полный доступ и экран-напоминание с «осталось 5 дней».
  - Given организация установила `mfa_grace_days=0` и `mfa_required_roles` включает `admin`, When администратор без 2FA входит, Then ограниченный токен.

#### AUTH-009. Обновление access-токена с ротацией refresh-токена

- **История.** Как пользователь, я хочу оставаться в системе весь рабочий день без повторного входа, а украденный refresh-токен должен немедленно отзываться.
- **Приоритет:** Must · A. **Права:** cookie refresh. **API:** `POST /auth/refresh`.
- **Сценарий.** См. диаграмму §1.2. SPA обновляет токен за 60 с до `exp` или при `401`, под `navigator.locks`, рассылает токен вкладкам через `BroadcastChannel`. Тело: `{organization_id}` — организация вкладки (подсказка; проверяется по активному членству, иначе токен без `org`).
- **Проверки.** Заголовок `X-Requested-With: tisi-web` обязателен (CSRF, api-specification §1.3); cookie `__Host-tisi_rt`; refresh отклоняется, если `now() - auth_sessions.last_seen_at > settings.security.idle_lock_minutes` (AUTH-021), если сессия старше 90 дней, если токен выдан раньше `users.password_changed_at`.
- **Результат.** Новый access-токен (15 мин) и новый refresh-токен (cookie), `last_seen_at`.
- **Ошибки.** `401 UNAUTHENTICATED` (cookie удаляется), `409 REFRESH_RACE`, `400 BAD_REQUEST` (нет заголовка).
- **Состояния UI.** Невидимо для пользователя; при `401` — переход на SCR-001 с сохранением текущего URL (`?redirect=`) и тостом «Сессия завершена, войдите снова»; несохранённые черновики медзаписей остаются в IndexedDB (DMP-12).
- **Аудит.** `auth_events`: `token_reuse_detected`, `session_revoked` (при отзыве).
- **Связи.** AUTH-015, AUTH-016, AUTH-021.
- **Критерии приёмки.**
  - Given токен R1 обменян на R2 60 с назад, When R1 предъявлен снова, Then сессия отозвана, R2 → `401`, событие `token_reuse_detected` (SEC-013).
  - Given R1 предъявлен повторно через 2 с из того же браузера, Then `409 REFRESH_RACE`, R2 продолжает работать.
  - Given сессия создана 91 день назад, When refresh, Then `401 UNAUTHENTICATED`.
  - Given запрос без `X-Requested-With`, Then `400 BAD_REQUEST`, токен не ротирован.

#### AUTH-010. Выбор и переключение организации

- **История.** Как врач, работающий в двух клиниках, я хочу переключаться между ними без повторного входа, чтобы данные клиник никогда не смешивались.
- **Приоритет:** Must · A. **Права:** активное членство в целевой организации. **Экраны:** SCR-007, SCR-1504. **API:** `POST /auth/switch-organization`.
- **Сценарий.**
  1. SCR-007 показывает организации пользователя (название, логотип, роли, статус членства `active`/`invited`, статус организации `past_due`/`suspended` — бейджем). Список получен через `app_private.user_memberships` (DMP-38).
  2. Выбор → `POST /auth/switch-organization {organization_id}` → новый access-токен с `org`, `mid` в той же сессии (`sid`).
  3. SPA очищает весь кэш TanStack Query и Pinia-сторы данных, переподключает WebSocket, открывает стартовый экран.
  4. В меню пользователя (SCR-1504) — пункт «Сменить клинику» при > 1 членстве. Разные вкладки могут работать в разных организациях (организация вкладки хранится в `sessionStorage`).
- **Проверки.** Членство `active`; организация не `deleted`; для `cancelled` — только при роли `owner` (TEN-008).
- **Ошибки.** `404 NOT_FOUND` (нет членства — не раскрываем существование организации), `403 SUBSCRIPTION_INACTIVE` (`cancelled`, не владелец; `deleted`).
- **Аудит.** `auth_events`: `login_success` с `meta.switch_to=<organization_id>`.
- **Связи.** AUTH-011, TEN-008, TEN-009.
- **Критерии приёмки.**
  - Given активные членства в A и B, When переключение на B, Then новый токен с `org=B`, запрос `GET /patients` возвращает только пациентов B.
  - Given членство в C `suspended`, When переключение на C, Then `404 NOT_FOUND`.
  - Given переключение A→B, Then в SPA не остаётся кэшированных данных A (проверка E2E: после переключения открытие URL пациента A → SCR-011).

#### AUTH-011. Текущий пользователь и контекст сессии

- **История.** Как SPA, я хочу одним запросом получить профиль, организацию, права, филиалы, тариф и статус подписки, чтобы построить меню и ограничения интерфейса.
- **Приоритет:** Must · A. **Права:** любой аутентифицированный (включая ограниченный токен). **API:** `GET /auth/me`.
- **Результат.** `user` (id, email, ФИО, `locale`, `mfa_enabled`, `mfa_required`, `mfa_grace_until`), `session` (`id`, `amr`, `reauth_valid_until`), `organization` (id, name, slug, status, `default_locale`, `default_timezone`, `currency`, `logo_url`), `membership` (id, роли, `branch_scope`, `employee_id`, `ui_preferences`), `permissions` (`{"patients.patient.read":"org", …}` — эффективные, RBAC-010), `branches` (доступные: id, name, timezone), `subscription` (plan_code, status, `trial_ends_at`, `current_period_end`, `features[]`, `limits`), `support_session_active` (AUD-007), `memberships[]` (для переключателя).
- **Правила.** Ответ кэшируется на клиенте до события `rbac.changed`/`subscription.changed` (WS) или до 10 мин; фронтенд не принимает решений о безопасности — только скрывает элементы (user-roles §1 п. 8).
- **Ошибки.** общие.
- **Критерии приёмки.**
  - Given администратор с филиалом «Центр», When `GET /auth/me`, Then `branches` содержит только «Центр», `permissions["appointments.appointment.create"]="branch"`.
  - Given владельцу сняли роль у администратора, When администратор получает WS `rbac.changed`, Then SPA перезапрашивает `/auth/me` и скрывает недоступные разделы без перезагрузки.

#### AUTH-012. Восстановление пароля

- **История.** Как пользователь, забывший пароль, я хочу получить ссылку на email и задать новый пароль, чтобы вернуть доступ.
- **Приоритет:** Must · A. **Права:** гость. **Экраны:** SCR-003, SCR-004. **API:** `POST /auth/password/forgot`, `POST /auth/password/reset`.
- **Сценарий.**
  1. SCR-003: ввод email → `forgot` → всегда `202` и текст «Если адрес зарегистрирован, мы отправили ссылку» (SEC-004).
  2. Для существующего адреса создаётся `email_tokens(purpose='reset_password')` (TTL 30 мин), предыдущие токены инвалидируются; письмо на `users.locale`.
  3. SCR-004 (`/reset-password#token=…`): новый пароль дважды → `reset {token, new_password}`.
  4. Сервер: проверка токена и пароля (AUTH-BR-05), `password_hash`, `password_changed_at=now()`, `failed_login_count=0`, `locked_until=NULL`, отзыв всех сессий (`revoke_reason='password_change'`), письмо «Пароль изменён».
  5. Если у пользователя 2FA — после сброса вход требует TOTP/код восстановления (сброс пароля не отключает 2FA, SEC-006). Пользователь направляется на SCR-001.
- **Проверки.** `new_password` — AUTH-BR-05; совпадение с текущим паролем → `password_reused`.
- **Ошибки.** `410 TOKEN_INVALID`, `422 VALIDATION_ERROR`, `429 RATE_LIMITED` (3/час на email, 10/час на IP).
- **Аудит.** `auth_events`: `password_reset_requested` (только для существующих), `password_changed` (`meta.via='reset'`), `session_revoked`.
- **Связи.** AUTH-004, AUTH-016.
- **Критерии приёмки.**
  - Given неизвестный email, When `forgot`, Then `202` с телом, идентичным ответу для существующего email.
  - Given сброс пароля выполнен, When старый refresh-токен предъявлен, Then `401 UNAUTHENTICATED`.
  - Given токен использован, When повторный `reset`, Then `410 TOKEN_INVALID`.
  - Given пользователь с 2FA сбросил пароль, When вход с новым паролем, Then `401 MFA_REQUIRED`.

#### AUTH-013. Смена пароля в профиле

- **История.** Как пользователь, я хочу сменить пароль, зная текущий, чтобы обезопасить учётную запись.
- **Приоритет:** Must · A. **Права:** аутентифицированный. **Экран:** SCR-1302. **API:** `POST /auth/password/change`.
- **Сценарий.** Ввод текущего и нового пароля → проверка текущего (неудачи считаются как неудачи входа, AUTH-004) → новый хэш, `password_changed_at` → отзыв **всех других** сессий (`password_change`), текущая сессия получает новый refresh-токен → письмо.
- **Проверки.** `current_password` обязателен (это и есть повторная аутентификация); `new_password` — AUTH-BR-05, ≠ текущему.
- **Ошибки.** `422 VALIDATION_ERROR` `{field:"current_password", code:"invalid_password"}` (не `401`, чтобы SPA не принял ответ за истёкшую сессию); `422 VALIDATION_ERROR` `{field:"new_password", code:"password_reused"}`; `423 LOCKED`.
- **Аудит.** `auth_events`: `password_changed` (`meta.via='profile'`).
- **Критерии приёмки.**
  - Given 3 активные сессии, When смена пароля, Then 2 другие сессии отозваны, текущая работает.
  - Given неверный текущий пароль, Then `422`, `errors[0].field="current_password"`, `failed_login_count` +1.

#### AUTH-014. Смена email

- **История.** Как пользователь, я хочу сменить email так, чтобы при захвате сессии злоумышленник не мог тихо увести учётную запись.
- **Приоритет:** Must · A. **Права:** аутентифицированный + reauth. **Экран:** SCR-1302. **API:** `POST /auth/email/change`, `POST /auth/email/change/confirm`, `POST /auth/email/change/cancel`.
- **Сценарий.**
  1. Пользователь вводит новый email (reauth, AUTH-017).
  2. На **новый** адрес — ссылка подтверждения (`email_tokens.purpose='change_email'`, 24 ч, ПМД-04 — поле `new_email`); на **старый** — уведомление со ссылкой «Отменить смену» (72 ч, `purpose='cancel_email_change'`).
  3. До подтверждения действует старый адрес. Подтверждение → `users.email = new_email`, `email_verified_at=now()`, отзыв других сессий.
  4. Отмена со старого адреса в течение 72 ч после подтверждения возвращает старый email, отзывает все сессии и требует сброса пароля.
- **Проверки.** Новый email ≠ текущему; занятый email → ответ как при успехе, на новый адрес уходит письмо «этот адрес уже используется» (SEC-004).
- **Ошибки.** `401 REAUTH_REQUIRED`, `410 TOKEN_INVALID`.
- **Аудит.** `auth_events`: `email_change_requested`, `email_changed`, `email_change_cancelled` (ПМД-05 — новые значения `auth_events.event`).
- **Критерии приёмки.**
  - Given запрошена смена, When вход со старым email до подтверждения, Then успешен.
  - Given смена подтверждена, When владелец старого адреса нажимает «Отменить» в течение 72 ч, Then email восстановлен, все сессии отозваны.

#### AUTH-015. Управление сессиями

- **История.** Как пользователь, я хочу видеть, где выполнен вход, и завершать подозрительные сессии.
- **Приоритет:** Must · A. **Права:** аутентифицированный (только свои сессии). **Экран:** SCR-1302. **API:** `GET /auth/sessions`, `DELETE /auth/sessions/{id}`.
- **Сценарий.** Список активных сессий: `device_label` (браузер, ОС), IP, город (локальная GeoIP-база, без внешних сервисов), `created_at`, `last_seen_at`, отметка «Это устройство», метод входа (`amr`). Кнопка «Завершить» у каждой, кроме текущей; «Выйти на всех других устройствах» — AUTH-016.
- **Результат.** `auth_sessions.revoked_at`, `revoke_reason='logout'`; WebSocket этой сессии разрывается немедленно, REST — ≤ 60 с.
- **Ошибки.** `404 NOT_FOUND` (чужая или уже завершённая сессия), `422 BUSINESS_RULE_VIOLATION` `rule=CURRENT_SESSION` (для текущей — используйте выход).
- **Состояния UI.** empty — невозможно (есть текущая); loading — скелетон списка.
- **Аудит.** `auth_events`: `session_revoked`.
- **Критерии приёмки.**
  - Given 2 сессии, When завершение второй, Then её refresh → `401`, access-токен перестаёт работать ≤ 60 с.
  - Given id сессии другого пользователя, When `DELETE`, Then `404`.

#### AUTH-016. Выход и выход со всех устройств

- **История.** Как пользователь, я хочу выйти на этом устройстве или сразу на всех, например после потери телефона.
- **Приоритет:** Must · A. **Права:** аутентифицированный. **Экраны:** SCR-1504, SCR-1302. **API:** `POST /auth/logout`, `POST /auth/logout-all`.
- **Сценарий.**
  1. «Выйти» → отзыв текущей сессии, удаление cookie (`Max-Age=0`), SPA очищает память, IndexedDB-кэш данных и `BroadcastChannel` оповещает другие вкладки → SCR-001.
  2. «Выйти везде» → отзыв всех сессий пользователя (`revoke_reason='logout_all'`) во всех организациях, включая текущую (параметр `keep_current=true` — оставить текущую).
- **Ошибки.** `logout` идемпотентен: при уже отозванной сессии — `204`.
- **Аудит.** `auth_events`: `session_revoked` (`meta.reason`).
- **Критерии приёмки.**
  - Given вход на ноутбуке и планшете, When `logout-all` на ноутбуке, Then на планшете следующий refresh → `401`, WebSocket разорван немедленно, REST — ≤ 60 с (SEC-011).
  - Given `logout`, When повтор запроса, Then `204`.

#### AUTH-017. Повторная аутентификация для чувствительных действий

- **История.** Как владелец, я хочу, чтобы опасные действия требовали повторного ввода пароля или кода, чтобы оставленный открытым ноутбук не позволил выгрузить базу.
- **Приоритет:** Must · A. **Права:** аутентифицированный. **Экран:** модальное окно поверх любого экрана. **API:** `POST /auth/reauth`.
- **Сценарий.**
  1. Endpoint чувствительного действия (AUTH-BR-09) отвечает `401 REAUTH_REQUIRED`, если `auth_sessions.reauth_at` (ПМД-03) старше 10 мин.
  2. SPA показывает модальное окно: при включённой 2FA — код TOTP, иначе — пароль; после успеха автоматически повторяет исходный запрос.
  3. Вход по паролю/2FA сам по себе устанавливает `reauth_at`.
- **Ошибки.** `401 MFA_FAILED`, `422 VALIDATION_ERROR` (`invalid_password`), `429 RATE_LIMITED` (5/5 мин), `423 LOCKED`.
- **Аудит.** `auth_events`: `reauth_success`, `reauth_failed`.
- **Критерии приёмки.**
  - Given вход 30 мин назад, When `POST /data-exports {scope:"full"}`, Then `401 REAUTH_REQUIRED`; после `POST /auth/reauth` с TOTP повтор → `202` (SEC-016).
  - Given reauth 5 мин назад, When `POST /roles`, Then повторный ввод не требуется.

#### AUTH-018. Принятие приглашения новым пользователем

- **История.** Как приглашённый врач без учётной записи, я хочу по ссылке из письма задать пароль и сразу попасть в клинику с назначенной ролью.
- **Приоритет:** Must · A. **Права:** гость с токеном приглашения. **Экран:** SCR-006. **API:** `GET /invitations/lookup`, `POST /invitations/accept`.
- **Сценарий.**
  1. Ссылка `/invite#token=…` → `GET /invitations/lookup?token=` возвращает название и логотип организации, имя пригласившего, названия ролей и филиалов, email приглашения, `expires_at`. Существование учётной записи не раскрывается: экран предлагает «Создать пароль» и «У меня уже есть аккаунт — войти».
  2. «Создать пароль»: ФИО (предзаполнены из карточки сотрудника, если приглашение из EMP-005), телефон, пароль, язык, согласие с политикой конфиденциальности → `POST /invitations/accept {token, password, first_name, last_name, phone, locale}`.
  3. Сервер: создаёт `users` с `email` = `invitations.email` и `email_verified_at=now()` (владение доказано токеном, SEC-007), `memberships(status='active', joined_at)`, `membership_roles`, `membership_branches` — **из приглашения, не из запроса** (SEC-018); `invitations.status='accepted'`, `accepted_user_id`; связь с `employees` (ПМД-06).
  4. Сессия и токены; если роль требует 2FA — экран AUTH-008 (льготный период стартует с этого момента).
- **Ошибки.** `410 TOKEN_INVALID` (неизвестен, принят, отозван, истёк), `422 BUSINESS_RULE_VIOLATION` `rule=ACCOUNT_EXISTS_LOGIN_REQUIRED` (на этот email уже есть учётная запись — владелец email уже доказал владение, раскрытие допустимо) → SPA переключает на вход (AUTH-019), `422 VALIDATION_ERROR`.
- **Аудит.** `audit_logs`: `membership.accepted` (`actor_user_id` = новый пользователь); `auth_events`: `login_success` (`meta.method='invitation'`).
- **Связи.** RBAC-004, RBAC-005, EMP-005.
- **Критерии приёмки.**
  - Given приглашение с ролью `doctor` и филиалом «Север», When accept с паролем, Then членство `active` с ролью `doctor` и `branch_scope='selected'` = {Север}, `email_verified_at` заполнен.
  - Given тело запроса содержит `role_ids` с `owner`, When accept, Then поле игнорируется, роли — из приглашения.
  - Given приглашение отозвано, When accept, Then `410 TOKEN_INVALID`.
  - Given приглашение выдано 8 дней назад, When lookup, Then `410 TOKEN_INVALID`, экран «Приглашение истекло — попросите выслать новое».

#### AUTH-019. Принятие приглашения существующим пользователем

- **История.** Как врач, уже работающий в другой клинике на Tisi, я хочу принять приглашение второй клиники тем же логином.
- **Приоритет:** Must · A. **Права:** аутентифицированный пользователь, `users.email` = `invitations.email`. **Экраны:** SCR-006, SCR-007. **API:** `POST /invitations/accept` (с Bearer), `POST /invitations/{id}/decline`.
- **Сценарий.**
  1. По ссылке приглашения пользователь выбирает «Войти» → SCR-001 → после входа SPA вызывает `accept {token}` с access-токеном.
  2. Альтернатива без ссылки: при входе SCR-007 показывает приглашение (членство `invited`, RBAC-004) с кнопками «Принять» / «Отклонить» (принятие по `invitation_id` без токена допустимо, т.к. пользователь аутентифицирован и email совпадает).
  3. Проверки: email пользователя совпадает с приглашением (иначе отказ); 2FA пользователя сохраняется; при принятии `memberships.status: invited → active`.
  4. После принятия SPA переключается на новую организацию (AUTH-010).
- **Ошибки.** `422 BUSINESS_RULE_VIOLATION` `rule=INVITATION_EMAIL_MISMATCH`, `rule=ALREADY_MEMBER` (активное членство уже есть), `410 TOKEN_INVALID`.
- **Аудит.** `audit_logs`: `membership.accepted` / `membership.invitation_declined`.
- **Критерии приёмки.**
  - Given вход под user@a.kz и приглашение на user@a.kz, When accept, Then членство `active`, переключение на организацию доступно.
  - Given вход под other@a.kz, When accept по токену для user@a.kz, Then `422`, `rule="INVITATION_EMAIL_MISMATCH"`, приглашение остаётся `pending`.

#### AUTH-020. История входов пользователя

- **История.** Как пользователь, я хочу видеть историю входов и неудачных попыток за 90 дней, чтобы заметить чужую активность.
- **Приоритет:** Should · A. **Права:** аутентифицированный (только свои события). **Экран:** SCR-1302 (вкладка «История входов»). **API:** `GET /auth/events`.
- **Результат.** Записи `auth_events` пользователя за 90 дней: дата, событие (локализованное), IP, город, устройство; без `email_attempted` чужих попыток с других адресов.
- **Критерии приёмки.**
  - Given 3 неудачные попытки вчера, When открыть историю, Then видны 3 записи `login_failed` с IP.
  - Given событие 100-дневной давности, Then оно не возвращается.

#### AUTH-021. Блокировка при бездействии

- **История.** Как владелец, я хочу, чтобы оставленный без присмотра компьютер ресепшена блокировался, чтобы посторонние не видели карточки пациентов.
- **Приоритет:** Should · A. **Права:** настройка — `org.settings.update`. **Экраны:** оверлей блокировки, SCR-1305.
- **Сценарий.** Настройка `settings.security.idle_lock_minutes` (по умолчанию 120, 15–720). После бездействия (нет ввода мыши/клавиатуры/касаний во всех вкладках) SPA удаляет access-токен из памяти и показывает экран блокировки с именем пользователя и полем пароля/TOTP (AUTH-017). Сервер отклоняет refresh, если `now() - last_seen_at > idle_lock_minutes` (SEC-014). Несохранённые формы сохраняются локально и восстанавливаются после разблокировки.
- **Критерии приёмки.**
  - Given `idle_lock_minutes=15` и 16 мин без активности, When пользователь двигает мышь, Then экран блокировки, данные пациента скрыты.
  - Given значение 5, When сохранение настройки, Then `422 VALIDATION_ERROR` (`min 15`).

#### AUTH-022. Вход по ЭЦП (NCALayer / eGov Mobile)

- **История.** Как врач, я хочу входить по ЭЦП, как в государственных системах, а клиника — соответствовать требованиям к МЦС.
- **Приоритет:** Should · REG (B). **Экран:** SCR-001 (кнопка «Войти по ЭЦП»).
- **Сценарий и проверки.** По SEC-020: challenge 256 бит (TTL 2 мин) подписывается в NCALayer или через QR eGov Mobile; сервер проверяет цепочку до НУЦ РК, OCSP, соответствие ИИН сертификата `employees.iin` связанного сотрудника; ЭЦП считается вторым фактором (`amr=["eds"]`). Неуспешные попытки — в `auth_events` (`login_failed`, `meta.method='eds'`). Детали — после получения требований ДСМ-80 в ред. приказа № 79 [гипотеза о составе требований, research/raw-legal.md §2].
- **Критерии приёмки.**
  - Given сертификат отозван, When вход по ЭЦП, Then отказ, событие `login_failed` с `meta.reason='certificate_revoked'`.
  - Given ИИН сертификата не совпадает с `employees.iin`, Then отказ `401 UNAUTHENTICATED`.

---

## 2. TEN — Организация (арендатор), онбординг, жизненный цикл

**Назначение.** Организация — арендатор (юрлицо/ИП или сеть), владеющий всеми данными клиники (D-005). Модуль отвечает за создание организации и предзаполнение, карточку и реквизиты, мастер онбординга, статусы и ограничения доступа, доступ поддержки, полный экспорт и удаление.

**Пользователи.** Владелец (все функции), управляющий (карточка организации, онбординг-шаги без подписки), все члены (чтение карточки), сотрудник поддержки Tisi (по гранту).

**Бизнес-цель.** Запуск клиники за один день: от регистрации до первой записи ≤ 15 мин, доля завершивших мастер ≥ 60 % (user-journeys). Гарантия «другая клиника никогда не увидит ваших пациентов» (US-X-01) и переносимость данных (самообслуживаемый экспорт — практика OdontoFlow [подтверждено, research/raw-odontoflow-app.md §10]; у Dentist Plus в оферте жёсткие условия выхода [заявление в research/raw-dentist-plus.md §25, требует проверки]).

### 2.1. Бизнес-правила TEN

- **TEN-BR-01.** Все арендные данные принадлежат ровно одной организации (`organization_id`); доступ к ним — только в контексте организации из токена; объект другой организации неотличим от несуществующего (`404`) (D-005, SEC-023, SEC-024).
- **TEN-BR-02.** `organizations.slug` уникален в ячейке, `^[a-z0-9-]{3,40}$`, используется в URL онлайн-записи `book.tisi.kz/<slug>`; смена slug ломает опубликованные ссылки — разрешена владельцу/управляющему с предупреждением, не чаще 1 раза в 30 дней.
- **TEN-BR-03.** `country_code` и `currency` неизменяемы после создания первой финансовой операции (счёта/оплаты); на этапе A — только `KZ`/`KZT`.
- **TEN-BR-04.** Статус организации (`trial`, `active`, `past_due`, `suspended`, `cancelled`, `deleted`) — производный от подписки (SUB) и действий владельца; что разрешено в каждом статусе — TEN-008.
- **TEN-BR-05.** Приостановленная организация **никогда** не теряет данные и всегда может сделать полный экспорт (кроме уже удалённой физически).
- **TEN-BR-06.** Сотрудники Tisi не имеют доступа к данным клиники без явного, ограниченного по времени гранта владельца (TEN-010, AUD-007); каждый их запрос аудируется.
- **TEN-BR-07.** Удаление организации — только владельцем, с повторной аутентификацией и вводом названия; 30 дней на восстановление через поддержку и скачивание экспорта, затем физическое удаление (multi-tenancy §5.6). Счета платформы клинике сохраняются (database-design §19).
- **TEN-BR-08.** Клиника — оператор ПДн и держатель медицинской документации; Tisi — обработчик по договору поручения (D-015). Перед удалением владелец подтверждает получение экспорта и знание обязанности хранить медкарты установленный срок.

### 2.2. Требования TEN

#### TEN-001. Создание организации и предзаполнение

- **История.** Как новый владелец, я хочу получить организацию, в которой уже есть роли, филиал, способы оплаты, шаблоны сообщений и документов, чтобы не настраивать систему с нуля.
- **Приоритет:** Must · A. **Права:** система (в рамках AUTH-001). **API:** `POST /auth/register`.
- **Сценарий (одна транзакция, контекст `app.organization_id` = id новой организации, multi-tenancy §5.3).**
  1. `organizations`: `name`, `slug`, `country_code='KZ'`, `currency='KZT'`, `default_locale`, `default_timezone` (по городу, I18N-004; по умолчанию `Asia/Almaty`), `status='trial'`, `trial_ends_at=NULL` (стартует при подтверждении email), `settings` = значения по умолчанию схемы `OrganizationSettings` (SET-004…SET-007), `onboarding_state` = `{"current":"clinic","steps":{}}`.
  2. `roles` — 7 копий системных шаблонов (`owner`, `manager`, `admin`, `doctor`, `assistant`, `accountant`, `storekeeper`, `is_system=true`) и `role_permissions` по матрице user-roles §3 (RBAC-002).
  3. `branches` — первый филиал: `name` = «Основной филиал» (переименуется в онбординге), `timezone` = `default_timezone`, `locale` = `default_locale`, `working_hours` = пн–пт 09:00–20:00, сб 09:00–15:00, вс — выходной.
  4. `memberships` (`status='active'`, `branch_scope='all'`, `joined_at`) + `membership_roles(owner)`.
  5. `number_sequences` для ключей `patient_card`, `invoice`, `payment`, `refund`, `act`, `purchase_order`, `treatment_plan`, `lead` (`next_value=1`, `prefix=""`).
  6. Справочники: `specializations` (8 кодов database-design §5.2), `acquisition_sources` (Instagram, 2GIS, Рекомендация, Сайт, Вывеска, Kaspi, Другое; `is_system=true`), `payment_methods` (`cash`, `card`, `kaspi_qr`, `kaspi_transfer`, `bank_transfer`, `deposit`) и `cash_registers` (касса «Наличные» и «Безналичные» первого филиала), `message_templates` (системные на ru/kk/en), `document_templates` (системные согласия, договор, акт, счёт, план — ru/kk), `anamnesis_templates` (по умолчанию), `price_lists` («Основной», `is_default=true`).
  7. `subscriptions`: `plan_id` = `standard`, `status='trialing'`, `branches_count=1`, `extra_doctors=0`, `billing_period='month'` (SUB-002).
  8. `outbox_events`: `organization.created` → обработчики: инициализация `reporting`, письмо-приветствие после подтверждения.
- **Ошибки.** Любая ошибка — откат всей транзакции (частично созданной организации не бывает); `422 VALIDATION_ERROR` `slug_taken` при гонке за slug.
- **Аудит.** `organization.created` (`changes` = основные поля), `rbac.role_changed` не пишется для посева ролей (системное действие отражено в `organization.created.meta.seeded`).
- **Связи.** AUTH-001, RBAC-002, BR-002, SUB-002, I18N-005.
- **Критерии приёмки.**
  - Given успешная регистрация, Then у организации ровно 7 ролей, 1 филиал, 1 членство-владелец, 8 строк `number_sequences`, подписка `trialing`, и всё это в одной транзакции (тест: принудительная ошибка на шаге 7 → ни одной строки организации в БД).
  - Given две параллельные регистрации с одинаковым явным `slug`, Then одна успешна, вторая — `422 slug_taken` с `details.suggestion`.

#### TEN-002. Карточка организации и реквизиты

- **История.** Как владелец, я хочу указать юридическое название, БИН, реквизиты и логотип, чтобы они подставлялись в договоры, счета и акты.
- **Приоритет:** Must · A. **Права:** чтение — `org.settings.read` (все роли); изменение — `org.settings.update` (O, M). **Экран:** SCR-1304. **API:** `GET /organization`, `PATCH /organization`.
- **Входные данные и проверки.**

| Поле | Правило |
|---|---|
| `name` | 1–200, trim |
| `legal_name` | ≤ 300; обязательно для генерации договоров/актов (DOC проверяет перед генерацией) |
| `bin_iin` | 12 цифр + контрольный разряд по алгоритму ИИН/БИН РК; код `invalid_bin` |
| `logo_file_id` | файл `kind='avatar'` или `document`, `status='ready'`, PNG/JPEG/WebP/SVG ≤ 2 МБ (SVG — санитизация, SEC-068+) |
| `default_locale` | `ru`/`kk`/`en` |
| `default_timezone` | IANA из списка I18N-004 |
| `slug` | TEN-BR-02; смена требует `confirm_slug_change=true` |
| `legal_details` (ПМД-07) | `address` ≤ 300, `bank_name` ≤ 200, `iban` — `^KZ\d{2}[A-Z0-9]{16}$`, `bik` — 8–11 символов SWIFT, `kbe` — 2 цифры, `director_full_name` ≤ 200, `license_number` ≤ 50, `license_issued_at` — дата ≤ сегодня, `vat_payer` bool |
| `country_code`, `currency` | только чтение (TEN-BR-03) |

- **Результат.** Обновлённая карточка, `version`+1; реквизиты используются шаблонами документов (DOC) как переменные `{{organization.legal_name}}` и т.п.; у филиала со своим юрлицом — `branches.legal_entity` (BR-008).
- **Ошибки.** `409 VERSION_CONFLICT`, `422 VALIDATION_ERROR`, `422 BUSINESS_RULE_VIOLATION` `rule=SLUG_CHANGE_TOO_FREQUENT`.
- **Состояния UI.** Форма с секциями «Основное», «Юридические данные», «Банковские реквизиты», «Лицензия»; для ролей без права — только чтение; success — тост; предупреждение при смене slug: «Ссылка онлайн-записи изменится, старая перестанет работать».
- **Аудит.** `organization.updated` (`changes`, ИИН/БИН не маскируется — это реквизит юрлица; IBAN маскируется до последних 4).
- **Связи.** BR-008, I18N-004, DOC (шаблоны), BOOK (slug).
- **Критерии приёмки.**
  - Given `bin_iin="123456789012"` с неверной контрольной цифрой, When `PATCH`, Then `422`, `errors[0].code="invalid_bin"`.
  - Given администратор, When `PATCH /organization`, Then `403 FORBIDDEN`, `details.required_permission="org.settings.update"`.
  - Given организация с проведённым счётом, When попытка изменить `currency`, Then поле отклонено `422` (`code: "immutable_field"`).

#### TEN-003. Мастер онбординга: каркас и прогресс

- **История.** Как новый владелец, я хочу пройти короткий мастер (клиника → кресла → команда → прайс → перенос данных), который можно прервать и продолжить, чтобы запуститься без обучения.
- **Приоритет:** Must · A. **Права:** `org.settings.update`. **Экран:** SCR-009 (`/onboarding/:step`). **API:** `GET /organization/onboarding`, `PATCH /organization/onboarding`.
- **Сценарий.**
  1. После подтверждения email владелец попадает на шаг `clinic`. Шаги: `clinic` (TEN-004), `branch` (TEN-005), `team` (TEN-006), `services` и `import` (TEN-007), `done`.
  2. Каждый шаг сохраняет данные своими endpoint (организация, филиалы, кресла, приглашения, прайс) и затем отмечает шаг: `PATCH /organization/onboarding {step, status: "completed"|"skipped"}`.
  3. «Пропустить мастер» в любой момент → `dismissed_at`; на дашборде остаётся виджет-чек-лист «Настройка клиники 3/6» со ссылками на шаги, пока все шаги не `completed`/`skipped` или владелец не скроет виджет.
  4. Шаг `done`: поздравление, кнопки «Создать первую запись» (SCR-205), «Пригласить ещё», «Записаться на бесплатный онбординг-звонок».
- **Данные.** `organizations.onboarding_state` = `{"current":"team","steps":{"clinic":{"status":"completed","at":"…"},"branch":{"status":"skipped","at":"…"}},"dismissed_at":null,"completed_at":null}`; Zod-схема `OnboardingState`.
- **Ошибки.** `422 VALIDATION_ERROR` (неизвестный шаг), `409 VERSION_CONFLICT`.
- **Состояния UI.** Прогресс-бар шагов; каждый шаг — режим `focus` (без бокового меню); кнопки «Назад», «Пропустить шаг», «Далее»; при ошибке сохранения шаг не отмечается.
- **Аудит.** `organization.onboarding_step` (`changes.step`, `status`).
- **Метрики продукта.** Время от `email_verified_at` до первой записи; доля организаций с `completed_at` (воронка по шагам).
- **Критерии приёмки.**
  - Given шаги `clinic` и `branch` завершены, When владелец закрывает браузер и входит снова, Then открывается шаг `team`.
  - Given мастер пропущен, Then на дашборде владельца виджет-чек-лист с числом незавершённых шагов.
  - Given управляющий (без доступа к подписке), When открывает мастер, Then доступен (право `org.settings.update`); Given администратор — SCR-010.

#### TEN-004. Онбординг, шаг «Клиника»

- **История.** Как владелец, я хочу указать адрес, телефон, часы работы и часовой пояс, а также отметить, веду ли я приём сам.
- **Приоритет:** Must · A. **Права:** `org.settings.update`, `branches.branch.manage`. **Экран:** SCR-009 `clinic`.
- **Сценарий.**
  1. Поля: название клиники (из регистрации), город, адрес и телефон первого филиала, часовой пояс (предложен по городу), часы работы по дням (шаблоны «пн–пт», «пн–сб», «без выходных»), логотип.
  2. Вопрос «Вы ведёте приём сами?» → «Да» создаёт `employees` владельца (`is_doctor=true`, ФИО из `users`), связывает `memberships.employee_id`, добавляет роль `doctor` к членству, предлагает выбрать специализации.
  3. Сохранение → `PATCH /organization`, `PATCH /branches/{id}`, при «Да» — `POST /employees` и `PATCH /memberships/{id}`.
- **Проверки.** Как в TEN-002 и BR-003 (`working_hours`: интервалы `HH:MM`, `from < to`, без пересечений, шаг 5 мин).
- **Критерии приёмки.**
  - Given «Вы ведёте приём сами?» = «Да», When шаг сохранён, Then у владельца есть карточка сотрудника с `is_doctor=true` и роли `owner`+`doctor`, он появляется колонкой в календаре.
  - Given город «Актобе», Then предложенный часовой пояс `Asia/Aqtobe`.

#### TEN-005. Онбординг, шаг «Филиал и кресла»

- **История.** Как владелец, я хочу быстро указать число кресел (и при необходимости кабинетов и других филиалов), чтобы календарь сразу имел колонки.
- **Приоритет:** Must · A. **Права:** `branches.branch.manage`. **Экран:** SCR-009 `branch`.
- **Сценарий.** Поле «Сколько кресел?» (1–30) создаёт кресла «Кресло 1…N» (`is_bookable=true`, цвета из палитры); опционально — кабинеты и привязка кресел к кабинетам; кнопка «Добавить ещё филиал» (BR-002 с проверкой лимита SUB-010).
- **Проверки.** Число кресел 1–30 за один шаг; имена уникальны в филиале (BR-006).
- **Критерии приёмки.**
  - Given ввод 3, When «Далее», Then в филиале 3 кресла, календарь в режиме «по креслам» показывает 3 колонки.
  - Given ввод 0, Then `422 VALIDATION_ERROR` (`min 1`).

#### TEN-006. Онбординг, шаг «Команда»

- **История.** Как владелец, я хочу сразу пригласить врачей и администратора по email с ролями, чтобы команда начала работать в первый день.
- **Приоритет:** Must · A. **Права:** `staff.invitation.manage`, `staff.employee.manage`. **Экран:** SCR-009 `team`.
- **Сценарий.** Таблица до 20 строк: ФИО, email, роль (`doctor`, `admin`, `assistant`, `manager`, `accountant`), «врач» (флаг `is_doctor`, по умолчанию для роли `doctor`), специализации (для врачей), филиалы (по умолчанию — все). На каждую строку: `POST /employees` + `POST /invitations` с `employee_id` (EMP-005, RBAC-004). Строки с ошибками подсвечиваются, остальные сохраняются (частичный успех, ответ по каждой строке).
- **Проверки.** Как RBAC-004 и EMP-002; email уникален в рамках строк шага; роль `owner` в мастере недоступна (передача владения — RBAC-007).
- **Критерии приёмки.**
  - Given 3 строки, одна с неверным email, When «Пригласить», Then 2 приглашения отправлены, строка с ошибкой подсвечена, данные не потеряны.
  - Given строка врача без email, Then создаётся только карточка сотрудника (врач без доступа в систему — колонка в календаре есть).

#### TEN-007. Онбординг, шаги «Прайс» и «Перенос данных»

- **История.** Как владелец, я хочу проверить предзаполненный прайс и загрузить пациентов из Excel, чтобы не вбивать их вручную.
- **Приоритет:** Must · A. **Права:** `services.price.manage`, `org.import.run`. **Экран:** SCR-009 `services`, `import`.
- **Сценарий.**
  1. `services`: выбор шаблона прайса (типовой стоматологический каталог ~60 услуг по категориям «Терапия», «Хирургия», «Ортопедия», «Ортодонтия», «Гигиена», «Детская») **без цен**; владелец вводит цены в таблице или загружает Excel (SVC, импорт `type='services'`). Услуги без цены сохраняются неактивными для онлайн-записи и не могут попасть в счёт без цены (правило SVC).
  2. `import`: переход в мастер импорта SET-010…SET-012 (`type='patients'`; источники `excel`, `dentist_plus`, `other`) или «Пропустить».
- **Критерии приёмки.**
  - Given выбран шаблон, When шаг открыт, Then показано ~60 услуг с пустыми ценами, сохранение без цен разрешено.
  - Given загружен Excel с 500 пациентами, When импорт завершён, Then шаг отмечен `completed`, ссылка на отчёт импорта доступна.

#### TEN-008. Статусы организации и режим «только чтение»

- **История.** Как владелец с неоплаченной подпиской, я хочу продолжать видеть данные и выгрузить их, а не потерять доступ к картам пациентов.
- **Приоритет:** Must · A. **Права:** система (guard `assertOrgAllows`, multi-tenancy §5.2). **Экраны:** SCR-012, баннер в шапке. **API:** все.
- **Правила доступа по статусу.**

| `organizations.status` | Вход | Чтение | Запись | Сообщения пациентам и автоматизации | Онлайн-запись | Экспорт |
|---|---|---|---|---|---|---|
| `trial`, `active` | да | да | да | да | да | да |
| `past_due` | да + жёлтый баннер «Оплатите до DD.MM» | да | да | да | да | да |
| `suspended` | да + красный баннер, SCR-012 при попытке записи | да | **нет**, кроме: оплата подписки, экспорт, приглашения и назначение ролей владельцем | остановлены (запланированные → `cancelled`, `last_error='ORG_SUSPENDED'`) | страница «временно недоступна» | да |
| `cancelled` | только члены с ролью `owner` | да (владелец) | нет, кроме оформления подписки и экспорта | остановлены | выключена | да |
| `deleted` | только экран «Аккаунт удаляется» для владельца | нет | нет | остановлены | выключена | готовый экспорт по ссылке |

- **Сценарий перехода.** Переходы выполняет `scheduler: subscriptions.billing` (SUB-007) или владелец (SUB-013, TEN-012). При смене статуса: событие `organization.suspended`/`organization.reactivated`, WS-broadcast `subscription.changed` — SPA перестраивает интерфейс без перезагрузки (кнопки записи скрываются, формы — только чтение).
- **Ошибки.** `403 SUBSCRIPTION_INACTIVE` (`details.status`, `details.allowed_actions`).
- **Особые случаи.** Входящие вебхуки (оплаты Kaspi по выставленным счетам, статусы доставки) принимаются в любом статусе, кроме `deleted` (деньги пациента не теряются). Запись в аудит при чтении (AUD-002) продолжается.
- **Аудит.** `organization.status_changed` (`actor_type='system'`, `changes.status`, `meta.reason`; поле `organizations.status_reason` — предложение MT-P3 из multi-tenancy §11).
- **Связи.** SUB-007, SUB-013, TEN-011, TEN-012.
- **Критерии приёмки.**
  - Given организация `suspended`, When администратор `POST /appointments`, Then `403 SUBSCRIPTION_INACTIVE`; When `GET /appointments/calendar`, Then `200`.
  - Given `suspended`, When владелец `POST /data-exports {scope:"full"}`, Then `202`.
  - Given `cancelled`, When врач входит, Then организация недоступна в SCR-007 (бейдж «Подписка отменена»), `switch-organization` → `403 SUBSCRIPTION_INACTIVE`.
  - Given запланированное напоминание и организация перешла в `suspended`, When наступило время отправки, Then сообщение `cancelled` с `last_error='ORG_SUSPENDED'`, не отправлено.

#### TEN-009. Изоляция данных организаций

- **История.** Как клиника, я хочу гарантии, что другая клиника никогда не увидит моих пациентов, даже при ошибке в коде.
- **Приоритет:** Must · A. **Права:** —. **Реализация:** multi-tenancy §2 (6 слоёв), SEC-032…SEC-043.
- **Функциональные гарантии.**
  1. Любой идентификатор объекта другой организации в пути, query или теле → `404 NOT_FOUND` (чтение/изменение) или `422`/`404` (ссылка в теле), без различий в тексте и времени ответа.
  2. Списки, поиск, отчёты, дашборды, экспорт, PDF, WebSocket-события, уведомления и файлы содержат данные только текущей организации.
  3. Пользователь с членствами в A и B видит данные только организации из токена; в одном токене — ровно одна организация.
  4. Фоновые задачи выполняются в контексте организации-инициатора (SEC-037).
- **Критерии приёмки.**
  - Given токен владельца A и `patient_id` организации B, When `GET /patients/{id}`, Then `404`, тело идентично ответу для несуществующего id (SEC-041).
  - Given `POST /appointments` с `patient_id` B от имени A, Then `422 VALIDATION_ERROR` (`field: patient_id`, `code: not_found`), запись не создана.
  - Given генерируемый набор `tenant-isolation` по OpenAPI, When CI, Then 0 нарушений (блокирует релиз).

#### TEN-010. Доступ поддержки: открытие и отзыв гранта

- **История.** Как владелец, я хочу открыть поддержке Tisi доступ к кабинету на ограниченное время и с ограниченным объёмом, чтобы мне помогли разобраться, не отдавая пароль.
- **Приоритет:** Must · A (UI — A2). **Права:** `org.support_access.manage` (только O) + reauth. **Экран:** SCR-1322. **API:** `GET /support-access`, `POST /support-access`, `DELETE /support-access/{id}`, `GET /support-access/{id}/sessions`.
- **Сценарий.**
  1. Владелец выбирает срок (1, 4, 24, 72 ч; по умолчанию 24), объём: «Только чтение» (`read_only`, по умолчанию) или «Чтение и настройка» (`full`), отдельную галочку «Разрешить просмотр медицинских записей» (`include_medical`, по умолчанию выключено), указывает номер обращения/причину.
  2. Создаётся грант (DMP-07 `support_access_grants`), `organizations.support_access_until` = max `expires_at` активных грантов.
  3. В шапке кабинета у всех членов баннер «Доступ поддержки открыт до 14:30» (во время активной сессии поддержки — «Сейчас подключена поддержка Tisi»).
  4. Отзыв: «Закрыть доступ» → `revoked_at`, немедленный разрыв сессий поддержки (Redis + WS). По истечении срока доступ прекращается автоматически.
  5. Вкладка «История»: гранты, сессии поддержки (кто, когда, IP), ссылка на действия в аудите (AUD-008).
- **Проверки.** Одновременно не более 1 активного гранта (новый — продление/замена старого с отзывом); `hours` ∈ {1, 4, 24, 72}; `reason` 3–500 символов.
- **Ограничения сессии поддержки** — AUD-007 (запрет экспорта, финансов, подписи, ролей и т.д.).
- **Ошибки.** `401 REAUTH_REQUIRED`, `403 FORBIDDEN` (не владелец), `422 VALIDATION_ERROR`.
- **Аудит.** `support.access_granted`, `support.access_revoked`, `support.access_expired` (системное).
- **Связи.** AUD-007, AUD-008, SEC-117, SEC-118.
- **Критерии приёмки.**
  - Given грант `read_only` на 24 ч, When сотрудник поддержки открывает медзапись, Then содержимое скрыто (`redacted_for_support: true`), действие в аудите с `actor_type='support'`.
  - Given доступ открыт до 12:00, When запрос поддержки в 12:01, Then `403`, событие `support.access_expired` (SEC-117).
  - Given управляющий, When `POST /support-access`, Then `403 FORBIDDEN`.

#### TEN-011. Полный экспорт данных организации

- **История.** Как владелец, я хочу выгрузить все данные клиники в открытых форматах, чтобы не зависеть от поставщика и выполнить обязанности оператора ПДн.
- **Приоритет:** Must · A (UI — A2). **Права:** `scope='full'` — `org.export.full` (O) + reauth; `patients`, `patient_single` — `patients.patient.export` (O, M) + reauth; `finance` — `reports.export` и `finance.reports.read` (O, M, B). **Экран:** SCR-1319. **API:** `POST /data-exports`, `GET /data-exports`, `GET /data-exports/{id}`, `POST /data-exports/{id}/download-url`.
- **Сценарий.**
  1. Владелец выбирает объём (`full` / `patients` / `finance` / `patient_single` с `patient_id`), формат (`zip_json_csv`; для `patients`/`finance` также `xlsx`), «Защитить паролем» (по умолчанию включено для `full` и `patient_single`).
  2. `POST /data-exports` → `data_exports(status='pending')`, задача в очереди `exports` (1 одновременно на организацию).
  3. Воркер выгружает каждую арендную таблицу в CSV + JSON-манифест (версия схемы, словари статусов), файлы организации — в папку `files/`; архив AES-256 ZIP; пароль генерируется (20 символов) и **показывается один раз** в UI по завершении (не отправляется по email).
  4. Готовность: уведомление в приложении и письмо «Экспорт готов» (без ссылки на файл); ссылка на скачивание — только из кабинета, presigned на 5 мин; архив хранится 7 дней (`expires_at`).
- **Проверки.** Лимит `full` — 1 в сутки на организацию (`429 RATE_LIMITED`, `details.next_available_at`); прочие — 10 в сутки на пользователя; `patient_id` должен существовать (иначе `404`).
- **Результат.** Статусы `pending → processing → ready | failed`, затем `expired` (ПМД-08 — фиксированный набор статусов); NFR-080: ≤ 1 ч для 100 000 пациентов.
- **Ошибки.** `401 REAUTH_REQUIRED`, `403 FORBIDDEN`, `429 RATE_LIMITED`, `409 STATE_CONFLICT` (ссылка на просроченный или ещё не готовый архив; `details.from`).
- **Состояния UI.** Список экспортов (дата, автор, объём, статус, размер, срок хранения); empty — «Экспортов ещё не было»; processing — прогресс по таблицам; failed — причина и «Повторить».
- **Аудит.** `export.requested` (чувствительное), `export.completed` (системное), `export.downloaded` (каждая выдача ссылки).
- **Связи.** TEN-008 (доступен в `suspended`/`cancelled`), TEN-012, PAT (запрос субъекта ПДн).
- **Критерии приёмки.**
  - Given владелец с reauth, When `POST /data-exports {scope:"full"}`, Then `202`, через время статус `ready`, архив содержит CSV всех арендных таблиц только этой организации и файлы.
  - Given полный экспорт уже был сегодня, When повтор, Then `429`, `details.next_available_at`.
  - Given бухгалтер, When `scope="full"`, Then `403 FORBIDDEN`; When `scope="finance"`, Then `202`.
  - Given архив создан 8 дней назад, When запрос ссылки, Then `409 STATE_CONFLICT`.

#### TEN-012. Удаление организации

- **История.** Как владелец, закрывающий клинику, я хочу удалить аккаунт и все данные, получив перед этим полный экспорт.
- **Приоритет:** Must · A. **Права:** `org.delete` (O) + reauth. **Экраны:** SCR-1304 (раздел «Опасная зона»), SCR-1508. **API:** `POST /organization/delete`.
- **Сценарий.**
  1. Владелец нажимает «Удалить организацию» → мастер из 3 шагов: (а) предупреждение о сроках хранения медицинской документации (TEN-BR-08) и необходимости экспорта; (б) создание или выбор готового полного экспорта; (в) ввод точного названия организации, причина (список + текст), отметка «Я получил экспорт и понимаю последствия».
  2. `POST /organization/delete {confirm_name, reason_code, reason_text, export_id}` → `status='deleted'`, `deleted_at=now()`, подписка `cancelled` (возврат за неиспользованный период — по условиям оферты), отзыв сессий всех членов в этой организации, письма всем членам, `outbox organization.deletion_requested`.
  3. 30 дней: владелец видит только экран «Аккаунт будет удалён DD.MM» со скачиванием экспорта и контактом поддержки; восстановление — через поддержку (`deleted → active`/`cancelled`).
  4. Через 30 дней — физическое удаление (задача `tenants.purge-deleted`, DMP-20 журнал без ПДн), освобождение slug, crypto-shredding ключей (DMP-10).
- **Проверки.** `confirm_name` совпадает с `organizations.name` (без учёта регистра и пробелов по краям); `export_id` — экспорт `scope='full'` в статусе `ready` не старше 7 дней; `reason_code` ∈ `closing_business`, `switching_provider`, `too_expensive`, `missing_features`, `other`.
- **Ошибки.** `401 REAUTH_REQUIRED`, `422 BUSINESS_RULE_VIOLATION` `rule=ORG_NAME_MISMATCH`, `rule=EXPORT_REQUIRED`.
- **Аудит.** `organization.deletion_requested` (сохраняется до purge; после purge — запись в `platform.tenant_deletions`).
- **Критерии приёмки.**
  - Given неверное название, When delete, Then `422`, `rule="ORG_NAME_MISMATCH"`, статус не изменён.
  - Given нет готового полного экспорта, Then `422`, `rule="EXPORT_REQUIRED"`.
  - Given удаление выполнено, When администратор делает любой запрос со старым токеном, Then `401`/`403 SUBSCRIPTION_INACTIVE` ≤ 60 с; онлайн-запись по slug → 404.
  - Given прошло 30 дней, Then данные организации отсутствуют в БД и S3, `platform.tenant_deletions.purged_at` заполнен, `subscription_invoices` сохранены.

---

## 3. SUB — Подписка, тарифы, ограничения

**Назначение.** Монетизация Tisi: триал, тарифы за филиал (D-011), функции и лимиты тарифа, счета платформы клинике, продление, просрочка и режим «только чтение». На этапе A оплата — по счёту (безнал/перевод Kaspi вручную, подтверждает платформа); онлайн-оплата и автосписание — этап B (SUB-015).

**Пользователи.** Владелец (`org.subscription.manage`); все члены видят статус и баннеры; сотрудник биллинга платформы (консоль Tisi) подтверждает оплаты.

**Бизнес-цель.** Конверсия триал → оплата; предсказуемая цена «за филиал» без дробных опций (против платных опций Dentist Plus: филиал +28 300 ₸ в Стандарте [подтверждено, research/raw-dentist-plus.md §14, §22]); никакой потери данных при неоплате.

### 3.1. Бизнес-правила SUB

- **SUB-BR-01.** Цена = `plan_prices.price_per_branch × branches_count + price_extra_doctor × extra_doctors` за период (`month` / `year`); годовая цена уже содержит скидку 20 % (D-011) и берётся из `plan_prices` с `billing_period='year'`. Цены — без НДС; НДС добавляется строкой счёта по ставке, действующей на дату счёта (настройка платформы), если ТОО Tisi — плательщик НДС.
- **SUB-BR-02.** Активный врач месяца — сотрудник с `is_doctor=true`, у которого в календарном месяце (по `organizations.default_timezone`) есть хотя бы одна запись `type='visit'` (любой статус, кроме созданных и отменённых в тот же день — защита от случайных записей). Лимит организации = `plans.included_doctors × branches_count + extra_doctors`; максимум = `plans.max_doctors × branches_count` (Start: 2, без сверхлимита; Standard: 5, сверх — до 8; Professional: 10, без максимума; Enterprise — по договору).
- **SUB-BR-03.** Число неархивных филиалов ≤ `subscriptions.branches_count` (в триале — до 3 филиалов бесплатно).
- **SUB-BR-04.** Хранилище: `plans.storage_gb` на организацию + аддоны `storage_50gb` (2 900 ₸ за 50 ГБ); предупреждение на 80 % и 90 %, при 100 % новые загрузки запрещены (multi-tenancy §6.4).
- **SUB-BR-05.** Одна живая подписка на организацию (`UNIQUE (organization_id) WHERE status IN ('trialing','active','past_due')`); возобновление после `expired`/`cancelled` создаёт новую строку `subscriptions`, старая остаётся историей.
- **SUB-BR-06.** Счёт на следующий период выставляется за 7 дней до `current_period_end`; льготный период после окончания оплаченного периода — 7 дней (`past_due`), затем `expired` и организация `suspended` (режим «только чтение и экспорт», TEN-008); через 60 дней в `suspended` — организация `cancelled`.
- **SUB-BR-07.** Повышение тарифа и добавление филиалов/врачей — сразу, с доплатой пропорционально оставшимся дням периода: `доплата = (новая_цена_периода − старая_цена_периода) × оставшиеся_дни / дней_в_периоде`, округление half-up до 0,01 (D-006). Понижение и уменьшение филиалов — с начала следующего периода; возвратов за текущий период нет (условие оферты).
- **SUB-BR-08.** При недоступности функции тарифа данные модуля не удаляются: существующие объекты доступны на чтение и в экспорте, создание и изменение — `403 FEATURE_NOT_IN_PLAN`.
- **SUB-BR-09.** Счета платформы (`subscription_invoices`) — финансовые документы Tisi: не удаляются, отменяются статусом `void`; сохраняются после удаления организации (database-design §19).
- **SUB-BR-10.** Триал — 14 дней на тарифе Standard без карты, один раз на организацию; повторная регистрация того же владельца не даёт нового триала автоматически (продление триала — только платформой, до +14 дней).

### 3.2. Функции и лимиты тарифов (`platform.plan_features`)

| Функция (`feature_code`) | Start | Standard | Professional | Enterprise | Где проверяется |
|---|---|---|---|---|---|
| Базовые модули (запись, пациенты, медкарта, формула, планы, касса, напоминания, базовые отчёты, импорт) | ✓ | ✓ | ✓ | ✓ | без флага |
| `online_booking` | ✓ | ✓ | ✓ | ✓ | BOOK |
| `fiscalization` (ПМД-09) | — | ✓ | ✓ | ✓ | FIN |
| `kaspi_pay` (ПМД-09) | — | ✓ | ✓ | ✓ | FIN/INT |
| `automations` (правила с условиями; базовые напоминания — во всех) (ПМД-09) | — | ✓ | ✓ | ✓ | NOTIF |
| `tasks` (ПМД-09) | — | ✓ | ✓ | ✓ | CRM/задачи |
| `document_signature` (ПМД-09) | — | ✓ | ✓ | ✓ | DOC |
| `advanced_reports` (ПМД-09) | — | ✓ | ✓ | ✓ | REP |
| `crm` | — | — | ✓ | ✓ | CRM |
| `inventory` | — | — | ✓ | ✓ | INV |
| `payroll` | — | — | ✓ | ✓ | EMP-101…111 ([04-finance-operations §8](04-finance-operations.md)) |
| `labs` | — | — | ✓ | ✓ | LAB |
| `custom_roles` | — | — | ✓ | ✓ | RBAC-003 |
| `multi_branch_analytics` | — | — | ✓ | ✓ | DASH-005, REP |
| `telephony` | — | — | ✓ | ✓ | INT |
| `audit_export` | — | — | ✓ | ✓ | AUD-005 |
| `api_access`, `sso` (ПМД-09), `bi_export` (ПМД-09) | — | — | — | ✓ | INT, AUTH, REP |
| Лимит `active_doctors` на филиал (`included_doctors` / `max_doctors`) | 2 / 2 | 5 / 8 | 10 / — | договор | SUB-009 |
| Хранилище, ГБ (`storage_gb`) | 20 | 50 | 100 | fair use | SUB-011 |

Значения — данные `platform.*`, а не код: изменение тарифной сетки не требует релиза. Тариф триала — Standard.

### 3.3. Диаграмма состояний подписки

```mermaid
stateDiagram-v2
    [*] --> trialing: подтверждение email, 14 дней
    trialing --> active: оплачен первый счёт
    trialing --> expired: триал истёк без оплаты
    trialing --> cancelled: удаление организации
    active --> active: оплачен счёт следующего периода
    active --> past_due: период истёк, счёт не оплачен
    active --> cancelled: отмена продления и конец периода, или удаление организации
    past_due --> active: оплата
    past_due --> expired: 7 дней льготного периода истекли
    past_due --> cancelled: удаление организации
    expired --> [*]: оплата создаёт новую подписку active
    cancelled --> [*]: повторная подписка создаёт новую запись
    note right of trialing
        organizations.status = trial
    end note
    note right of past_due
        organizations.status = past_due
        полный доступ и баннер
    end note
    note right of expired
        organizations.status = suspended
        только чтение и экспорт;
        через 60 дней org = cancelled
    end note
```

Соответствие статусов: `trialing → trial`, `active → active`, `past_due → past_due`, `expired → suspended` (затем `cancelled`), `cancelled → cancelled` (или `deleted` при удалении организации).

### 3.4. Требования SUB

#### SUB-001. Каталог тарифов и сравнение

- **История.** Как владелец, я хочу видеть тарифы с ценами за филиал, включёнными врачами и функциями, чтобы выбрать подходящий.
- **Приоритет:** Must · A. **Права:** любой аутентифицированный (просмотр); выбор — `org.subscription.manage`. **Экраны:** SCR-1320, upsell-заглушки. **API:** `GET /subscription/plans`.
- **Результат.** Публичные планы (`is_public=true`) по `sort`: `code`, `name` (локализовано), цены месяц/год для страны организации (`plan_prices` с `valid_from ≤ today < valid_to`), `included_doctors`, `max_doctors`, `price_extra_doctor`, `storage_gb`, список функций (`plan_features` + `features.name`). Текущий план помечен; Enterprise — «по запросу» с формой заявки.
- **Критерии приёмки.**
  - Given цена Standard изменена с `valid_from` = следующий месяц, When каталог запрошен сегодня, Then показана текущая цена.
  - Given `Accept-Language: kk`, Then `name` тарифов и функций — на казахском (I18N-005).

#### SUB-002. Триал 14 дней

- **История.** Как новая клиника, я хочу 14 дней пользоваться полным тарифом Standard без карты, чтобы оценить продукт на реальной работе.
- **Приоритет:** Must · A. **Права:** система. **Экраны:** баннер «Пробный период: осталось N дней», SCR-1320.
- **Сценарий.** При подтверждении email (AUTH-002): `organizations.trial_ends_at = now() + 14 дней`, `subscriptions.current_period_start = now()`, `current_period_end = trial_ends_at`. В триале доступны функции Standard, до 3 филиалов, лимит врачей — максимум Standard (8 на филиал) без начислений. Окончание без оплаты → SUB-007.
- **Критерии приёмки.**
  - Given триал, When создаётся 4-й филиал, Then `403 FEATURE_NOT_IN_PLAN` `details.feature="branches"`, `details.limit=3`.
  - Given триал истёк вчера без оплаты, Then `subscriptions.status='expired'`, `organizations.status='suspended'`, баннер «Пробный период закончился».
  - Given триал, When вызов функции `crm`, Then `403 FEATURE_NOT_IN_PLAN` `required_plan="professional"`.

#### SUB-003. Напоминания об окончании триала и периода

- **История.** Как владелец, я хочу заранее узнать, что пробный или оплаченный период заканчивается, чтобы клиника не перешла в режим «только чтение» посреди рабочего дня.
- **Приоритет:** Must · A. **Права:** получатели — члены с `org.subscription.manage`. **Каналы:** email, уведомление в приложении (`notifications.type='subscription.expiring'`), баннер.
- **Сценарий.** Планировщик ежедневно в 10:00 по `default_timezone`: за 7, 3 и 1 день до `trial_ends_at` / `current_period_end` (если счёт не оплачен) — письмо и уведомление со ссылкой на SCR-1320; при переходе в `past_due` и `suspended` — немедленно. Остальные члены видят только баннер в шапке (без сумм).
- **Проверки.** Дедупликация: одно напоминание каждого типа на период (`dedupe_key`).
- **Критерии приёмки.**
  - Given `trial_ends_at` через 3 дня, When запуск планировщика, Then владелец получил email и уведомление, повторный запуск в тот же день ничего не отправляет.
  - Given счёт следующего периода оплачен, Then напоминаний о периоде нет.

#### SUB-004. Оформление подписки и счёт на оплату (ручная оплата, этап A)

- **История.** Как владелец, я хочу выбрать тариф, период и число филиалов и получить счёт с реквизитами, чтобы оплатить с расчётного счёта или переводом Kaspi.
- **Приоритет:** Must · A. **Права:** `org.subscription.manage` + reauth при смене платёжных данных. **Экран:** SCR-1320 (мастер «Оформить подписку»). **API:** `POST /subscription/preview`, `POST /subscription/checkout`.
- **Сценарий.**
  1. Владелец выбирает `plan_code`, `billing_period`, `branches_count` (≥ числа неархивных филиалов), `extra_doctors` (0 для Start; Standard — до `(max−included)×branches_count`), аддоны хранилища; реквизиты плательщика (из TEN-002, можно изменить для счёта).
  2. `preview` возвращает расчёт по SUB-BR-01 (строки, НДС, итог, даты периода) без сохранения.
  3. `checkout` создаёт `subscription_invoices` (`status='open'`, `number` по последовательности платформы, `due_at` = max(`trial_ends_at`, now()+5 дней), `lines` — снимок расчёта, `period_start/end`) и PDF (`pdf_file_id`, язык — `default_locale`; ru/kk), подписка получает `payment_provider='invoice'`; предыдущий неоплаченный счёт на тот же период → `void`.
  4. Владелец скачивает PDF, оплачивает; в счёте — назначение платежа с номером счёта (для сопоставления).
- **Проверки.** `plan_code` публичный; `branches_count` 1–100; лимиты `extra_doctors`; аддоны из списка; для Enterprise `checkout` недоступен (заявка менеджеру).
- **Ошибки.** `422 VALIDATION_ERROR`, `422 BUSINESS_RULE_VIOLATION` `rule=BRANCHES_BELOW_ACTIVE` (меньше неархивных филиалов), `rule=DOWNGRADE_BLOCKED` (SUB-012), `409 STATE_CONFLICT` (есть оплаченный счёт на этот период).
- **Аудит.** `subscription.invoice_issued` (`changes.lines`).
- **Критерии приёмки.**
  - Given Standard, год, 2 филиала, When preview, Then итог = `price_per_branch(year) × 2` + НДС по правилу, строки расчёта присутствуют.
  - Given 3 неархивных филиала, When checkout с `branches_count=2`, Then `422`, `rule="BRANCHES_BELOW_ACTIVE"`.
  - Given открытый счёт за тот же период, When новый checkout, Then старый `void`, новый `open`.

#### SUB-005. Подтверждение оплаты счёта платформой

- **История.** Как сотрудник биллинга Tisi, я хочу отметить поступившую оплату по счёту, чтобы подписка клиники активировалась без задержек.
- **Приоритет:** Must · A. **Права:** пользователь платформы с ролью биллинга (консоль Tisi, роль БД `tisi_platform`, без доступа к медданным). **API:** `POST /platform/v1/subscription-invoices/{id}/payments`.
- **Сценарий.** Ввод суммы, даты поступления, номера платёжного документа (`provider_payment_ref`, UNIQUE) → `subscription_payments(status='completed')`; при сумме = остатку счёта → `subscription_invoices.status='paid'`, `paid_at`; подписка: `trialing → active` (период с `trial_ends_at`), `past_due → active`, `expired` → новая подписка `active` с `period_start = paid_at` (SUB-BR-05); организация → `active`; событие `subscription.changed`; письмо владельцу «Оплата получена» с закрывающими документами (акт — ежемесячно, этап A — вручную бухгалтерией Tisi).
- **Проверки.** Частичная оплата — счёт остаётся `open`, подписка не активируется; переплата — фиксируется, остаток зачитывается в следующий счёт (строка `credit` в `lines`).
- **Ошибки.** `409 STATE_CONFLICT` (счёт `void`/`paid`), `422 VALIDATION_ERROR` `{field:"provider_payment_ref", code:"duplicate_payment_ref"}`.
- **Аудит.** В организации: `subscription.payment_received` (`actor_type='platform_admin'`, DMP-24).
- **Критерии приёмки.**
  - Given организация `suspended` и открытый счёт, When оплата отмечена полностью, Then `organizations.status='active'` и SPA пользователей выходит из режима «только чтение» по WS ≤ 5 с.
  - Given повтор того же `provider_payment_ref`, Then `422 duplicate_payment_ref`, второй платёж не создан.

#### SUB-006. Продление и счета на следующий период

- **История.** Как владелец, я хочу заранее получать счёт на следующий период, чтобы бухгалтерия успела оплатить.
- **Приоритет:** Must · A. **Права:** система; просмотр — `org.subscription.manage`.
- **Сценарий.** Планировщик за 7 дней до `current_period_end` создаёт счёт на следующий период по текущим параметрам подписки + сверхлимитные врачи прошедших месяцев (SUB-009) + запланированные изменения (понижение, смена периода — SUB-012); `due_at = current_period_end`. При `cancel_at_period_end=true` счёт не создаётся. Оплата до `current_period_end` → после окончания периода подписка остаётся `active` с новыми датами.
- **Критерии приёмки.**
  - Given период заканчивается 31.12 и `cancel_at_period_end=false`, When 24.12 запуск планировщика, Then создан счёт `open` на 01.01–31.01 с `due_at=31.12`.
  - Given запланировано понижение до Start, Then счёт рассчитан по Start.

#### SUB-007. Просрочка оплаты и режим «только чтение»

- **История.** Как владелец, просрочивший оплату, я хочу неделю продолжать работать с напоминаниями, а затем сохранить доступ на чтение и экспорт, а не потерять данные.
- **Приоритет:** Must · A. **Права:** система (`scheduler: subscriptions.billing`, роль `tisi_platform`). **Экраны:** баннеры, SCR-012.
- **Сценарий.**
  1. `current_period_end` прошёл, счёт не оплачен → подписка `past_due`, организация `past_due`: полный доступ, жёлтый баннер всем членам «Подписка не оплачена. Доступ будет ограничен DD.MM».
  2. Через 7 дней → подписка `expired`, организация `suspended` (TEN-008): запись запрещена (`403 SUBSCRIPTION_INACTIVE`), сообщения пациентам остановлены, онлайн-запись — заглушка, экспорт доступен; владелец видит SCR-012 с кнопками «Оплатить» и «Скачать данные».
  3. Через 60 дней в `suspended` → организация `cancelled` (вход только владельцу).
  4. Оплата на любом этапе → SUB-005 (реактивация; напоминания пациентам на будущие записи пересчитываются, пропущенные не досылаются).
- **Аудит.** `organization.status_changed` (`actor_type='system'`).
- **Критерии приёмки.**
  - Given `past_due` 6 дней, When администратор создаёт запись, Then `201`.
  - Given `past_due` 8 дней, When администратор создаёт запись, Then `403 SUBSCRIPTION_INACTIVE`; `GET /patients` → `200`.
  - Given `suspended` и оплата отмечена, Then все запланированные напоминания на будущие записи пересозданы, на прошедшие — нет.

#### SUB-008. Проверка доступности функции тарифа (feature gating)

- **История.** Как владелец на тарифе Standard, я хочу видеть, какие функции доступны на старших тарифах, а не получать непонятные ошибки.
- **Приоритет:** Must · A. **Права:** система (`FeatureGuard`, `EntitlementsService.has(feature)`).
- **Сценарий.** Endpoint с `x-feature` проверяет `plan_features.enabled` текущего плана (+ аддоны `subscriptions.addons`); при отсутствии — `403 FEATURE_NOT_IN_PLAN` с `details.feature`, `details.required_plan` (минимальный план с функцией). Фронтенд по `GET /auth/me → subscription.features` показывает пункт меню с замком и экран-заглушку «Доступно на тарифе Professional» с кнопкой «Сравнить тарифы» (только владельцу; остальным — «Обратитесь к владельцу»), а не SCR-010. Кэш прав на функции сбрасывается событием `subscription.changed`.
- **Правило данных.** SUB-BR-08 (данные отключённой функции — только чтение и экспорт).
- **Критерии приёмки.**
  - Given тариф Standard, When `POST /roles` (кастомная роль), Then `403 FEATURE_NOT_IN_PLAN`, `details = {feature:"custom_roles", required_plan:"professional"}`.
  - Given понижение с Professional на Standard, When `GET /leads`, Then `200` (чтение), When `POST /leads`, Then `403 FEATURE_NOT_IN_PLAN`.
  - Given администратор на Standard открывает раздел CRM, Then видит заглушку без кнопки покупки.

#### SUB-009. Лимит активных врачей

- **История.** Как владелец, я хочу платить только за реально работающих врачей, а при превышении — понимать, что произошло.
- **Приоритет:** Must · A. **Права:** система (`EntitlementsService.assertActiveDoctorsWithinLimit()`), вызывается CAL при создании/переносе записи.
- **Сценарий.**
  1. При создании записи `type='visit'` на врача D в месяце M проверяется, активен ли D в M (`usage_counters` metric `active_doctors`, DMP-16, + множество врачей месяца).
  2. Если D уже активен — без проверки. Иначе: число активных < лимита → D становится активным. Лимит исчерпан и тариф допускает сверхлимит и максимум не достигнут → D становится активным сверхлимитным, владельцу — уведомление «Врач N сверх лимита: +3 900 ₸ в следующем счёте»; сверхлимит за месяц попадает строкой в следующий счёт (SUB-006). Достигнут максимум (или Start) → отказ.
  3. Счётчик пересчитывается ночью из `appointments` (сверка).
- **Ошибки (для CAL).** `403 FEATURE_NOT_IN_PLAN` `details = {feature:"active_doctors", limit, current, required_plan}`.
- **Состояния UI.** В SCR-1320 — «Активные врачи в декабре: 4 из 5» с перечнем; в календаре при отказе — модальное окно «Лимит врачей тарифа исчерпан» (владельцу — «Повысить тариф», остальным — «Обратитесь к владельцу»).
- **Критерии приёмки.**
  - Given Start, 1 филиал, 2 врача уже активны в декабре, When запись на 3-го врача в декабре, Then `403 FEATURE_NOT_IN_PLAN`, `required_plan="standard"`.
  - Given Standard, 1 филиал, 5 активных, When запись на 6-го, Then `201`, уведомление владельцу, в счёте следующего периода строка «1 врач сверх лимита × 3 900 ₸».
  - Given запись на нового врача создана и отменена в тот же день, Then врач не считается активным (SUB-BR-02).

#### SUB-010. Оплачиваемые филиалы

- **История.** Как владелец сети, я хочу открыть новый филиал в системе сразу, а оплатить его пропорционально.
- **Приоритет:** Must · A. **Права:** `branches.branch.manage` (создание) + подтверждение оплаты — `org.subscription.manage`. **API:** `POST /branches` (параметр `confirm_billing_change`).
- **Сценарий.** Создание филиала сверх `branches_count`: управляющему — `422 BUSINESS_RULE_VIOLATION` `rule=BRANCH_BILLING_CONFIRMATION_REQUIRED` с расчётом доплаты (только владелец может подтвердить); владельцу — модальное окно «Филиал увеличит подписку на 29 900 ₸/мес, доплата за текущий период 12 470 ₸» → повтор с `confirm_billing_change=true` → `branches_count+1`, счёт на доплату (SUB-BR-07, `due_at=+5 дней`), филиал создан сразу. Неоплата доплаты обрабатывается как SUB-007 для этого счёта.
- **Критерии приёмки.**
  - Given `branches_count=1` и 1 филиал, When управляющий создаёт второй, Then `422`, `rule="BRANCH_BILLING_CONFIRMATION_REQUIRED"`, `details.proration_amount`.
  - Given владелец подтверждает, Then филиал создан, `branches_count=2`, открыт счёт на доплату.
  - Given триал и 3 филиала, When 4-й, Then `403 FEATURE_NOT_IN_PLAN` (SUB-002).

#### SUB-011. Лимит хранилища

- **История.** Как владелец, я хочу знать, сколько места занимают снимки, и вовремя докупить пакет.
- **Приоритет:** Should · A. **Права:** система (FilesModule при `POST /files/upload-url`).
- **Сценарий.** `usage_counters.storage_bytes` (DMP-16) увеличивается при `files.status='ready'` и уменьшается при удалении; 80 % и 90 % — уведомление владельцу; 100 % — новые загрузки `403 FEATURE_NOT_IN_PLAN` `details.feature="storage"`; системные файлы (PDF документов, экспорт) не блокируются (они не входят в квоту клиники — экспорт хранится в отдельном бакете 7 дней). Докупка пакета — `addons: [{"feature":"storage_50gb","qty":1}]` через SUB-012 (доплата пропорционально).
- **Критерии приёмки.**
  - Given использовано 100 % квоты, When врач загружает снимок, Then `403 FEATURE_NOT_IN_PLAN`, `details.feature="storage"`; When генерируется PDF согласия, Then успешно.
  - Given докуплен пакет 50 ГБ, Then загрузка снова доступна без перезагрузки страницы.

#### SUB-012. Смена тарифа и параметров подписки

- **История.** Как владелец, я хочу повысить тариф сразу, а понизить — со следующего периода, видя заранее, что изменится.
- **Приоритет:** Must · A. **Права:** `org.subscription.manage`. **Экран:** SCR-1320. **API:** `POST /subscription/preview`, `POST /subscription/change`.
- **Сценарий.**
  1. Владелец меняет план/период/филиалы/врачей/аддоны → `preview` показывает: доплату сейчас (повышение) или новую цену со следующего периода (понижение), функции, которые станут недоступны, и **блокеры понижения**.
  2. Блокеры (`DOWNGRADE_BLOCKED`, `details.blockers[]`): кастомные роли назначены членам (`custom_roles_in_use`), неархивных филиалов > нового `branches_count` (`branches_over_limit`), активных врачей текущего месяца > нового максимума (`doctors_over_max`), занято хранилища > новой квоты (`storage_over_quota`).
  3. `change`: повышение — новый план действует сразу, счёт на доплату; понижение и смена `month→year` — сохраняются как запланированные изменения (поле `scheduled_change`, ПМД-10) и применяются в начале следующего периода.
- **Ошибки.** `422 BUSINESS_RULE_VIOLATION` `rule=DOWNGRADE_BLOCKED`, `409 STATE_CONFLICT` (подписка `expired`/`cancelled` — используйте checkout).
- **Аудит.** `subscription.plan_changed` / `subscription.change_scheduled`.
- **Критерии приёмки.**
  - Given Standard → Professional в середине месяца, When change, Then `plan_features` Professional действуют сразу, счёт на доплату ≈ (49 900 − 29 900) × оставшиеся_дни / дней_в_месяце.
  - Given Professional с кастомной ролью у 2 членов, When preview понижения до Standard, Then `blockers` содержит `custom_roles_in_use` с перечнем ролей.
  - Given понижение запланировано, When период закончился, Then план сменён, счёт следующего периода — по новому плану.

#### SUB-013. Отмена и возобновление подписки

- **История.** Как владелец, я хочу отменить продление, сохранив доступ до конца оплаченного периода, и передумать до его окончания.
- **Приоритет:** Must · A. **Права:** `org.subscription.manage` + reauth. **API:** `POST /subscription/cancel`, `POST /subscription/resume`.
- **Сценарий.** Отмена → `cancel_at_period_end=true`, опрос причины (список + текст), неоплаченный счёт следующего периода → `void`; баннер владельцу «Подписка закончится DD.MM». Возобновление до конца периода → `cancel_at_period_end=false`, счёт перевыставляется. По окончании периода → подписка `cancelled`, организация `cancelled` (TEN-008).
- **Критерии приёмки.**
  - Given отмена 10.12 при периоде до 31.12, When 20.12 врач создаёт запись, Then `201`; When 01.01, Then организация `cancelled`, врач не может войти в неё.
  - Given отмена и `resume` 30.12, Then продление восстановлено, создан счёт на январь.

#### SUB-014. Счета платформы: список и документы

- **История.** Как владелец, я хочу видеть все счета Tisi, их статус и скачать PDF для бухгалтерии.
- **Приоритет:** Must · A. **Права:** `org.subscription.manage`. **Экран:** SCR-1320 (вкладка «Счета»). **API:** `GET /subscription/invoices`, `GET /subscription/invoices/{id}`, `POST /subscription/invoices/{id}/download-url`.
- **Результат.** Таблица: номер, период, сумма, статус (`open` — «К оплате до…», `paid`, `void`, `uncollectible`), дата оплаты, PDF; для `open` — реквизиты и назначение платежа. Сортировка `-created_at`, курсорная пагинация.
- **Состояния UI.** empty (триал) — «Счетов пока нет. Оформите подписку до окончания пробного периода».
- **Критерии приёмки.**
  - Given управляющий, When `GET /subscription/invoices`, Then `403 FORBIDDEN`.
  - Given счёт `paid`, When `download-url`, Then presigned-ссылка на 5 мин.

#### SUB-015. Онлайн-оплата и автопродление (этап B)

- **История.** Как владелец, я хочу оплатить подписку картой или Kaspi и включить автопродление, чтобы не следить за счетами.
- **Приоритет:** Should · B. **Права:** `org.subscription.manage` + reauth при смене способа оплаты.
- **Сценарий.** Оплата открытого счёта через `payment_provider` = `card_acquiring` / `kaspi_business` (платёжная страница провайдера, токенизация карты у провайдера, у нас — только `provider_subscription_ref`); вебхук провайдера (через `inbound_webhook_events`, DMP-05) → SUB-005 автоматически. Автосписание в день `current_period_end`; неуспех → `past_due` и повтор через 1, 3, 5 дней.
- **Критерии приёмки.**
  - Given автопродление и успешное списание, Then счёт `paid` без участия платформы, письмо с чеком.
  - Given повторный вебхук того же платежа, Then второй `subscription_payments` не создан (UNIQUE `provider_payment_ref`).

---

## 4. BR — Филиалы, кабинеты, кресла, нерабочие дни

**Назначение.** Структура клиники: филиалы (локации со своим часовым поясом, часами работы, кассами и, возможно, юрлицом), кабинеты, кресла (ресурсы календаря), нерабочие дни. Определяет, что в сети общее, а что изолировано по филиалу.

**Пользователи.** Владелец и управляющий (`branches.branch.manage`); все роли читают филиалы в своём scope (`branches.branch.read`) и переключаются между доступными филиалами.

**Бизнес-цель.** Сеть из нескольких филиалов работает в одной организации с общей базой пациентов и раздельными расписанием, кассой и отчётами — так работают лидеры рынка (общая база пациентов, раздельные отчёты и расписание у Dentist Plus [подтверждено, research/raw-dentist-plus.md §14]), но без доплаты за подключение «сети» — филиал входит в цену подписки (D-011).

### 4.1. Бизнес-правила BR

- **BR-BR-01. Общее для сети** (уровень организации): пациенты и их медицинские данные (формула, медзаписи, планы), лицевой счёт пациента (баланс сетевой, разрез по филиалам), сотрудники (одна карточка на сеть), роли и права, услуги и категории, номенклатура склада, шаблоны сообщений и документов, настройки организации, подписка, аудит.
- **BR-BR-02. Изолировано по филиалу**: календарь и записи, лист ожидания, кабинеты и кресла, нерабочие дни, графики работы и смены (пара сотрудник × филиал), счета, оплаты, возвраты, кассы, смены и расходы, склады и остатки (склад принадлежит филиалу), каналы сообщений и онлайн-запись (опционально на филиал), отчёты (с возможностью свода сети).
- **BR-BR-03. Опционально на уровне филиала**: прайс-лист (`price_lists.branch_id`), нумерация документов (`number_sequences.branch_id`), юрлицо и реквизиты (`branches.legal_entity`), язык документов (`branches.locale`). Полная таблица — multi-tenancy §3.
- **BR-BR-04.** Время записей и смен хранится в UTC и отображается в `branches.timezone` (IANA, D-006). Филиалы одной организации могут быть в разных часовых поясах.
- **BR-BR-05.** Пациент не может одновременно находиться в двух филиалах; сотрудник не может стоять в сменах двух филиалов одновременно (ограничения уровня организации: exclusion-ограничения `appointments`, `work_shifts`).
- **BR-BR-06.** В организации всегда ≥ 1 неархивный филиал. Архивирование не удаляет данные: документы, записи и отчёты прошлых периодов остаются доступны.
- **BR-BR-07.** Видимость филиалов для пользователя — по `memberships.branch_scope` (`all` или перечень `membership_branches`, RBAC-007); объекты недоступного филиала на чтение → `404`, создание в недоступном филиале → `403` (SEC-023).

### 4.2. Требования BR

#### BR-001. Список филиалов и переключатель текущего филиала

- **История.** Как администратор сети, я хочу видеть только свои филиалы и быстро переключаться между ними, чтобы календарь и касса открывались для нужной локации.
- **Приоритет:** Must · A. **Права:** `branches.branch.read` (scope). **Экраны:** SCR-1101 (список, O/M), SCR-1503 (переключатель в шапке, `Ctrl/⌘+B`). **API:** `GET /branches`, `PATCH /memberships/me/last-branch`.
- **Сценарий.**
  1. Переключатель показывает филиалы scope пользователя (название, город, текущее локальное время, если пояс отличается от пояса пользователя).
  2. Выбор филиала устанавливает заголовок `X-Branch-Id` для всех запросов (значения по умолчанию и фильтры) и сохраняет `memberships.last_branch_id`; при следующем входе открывается последний филиал.
  3. Пункт «Все филиалы» доступен только для экранов, поддерживающих свод (дашборд владельца, отчёты), и только при scope `org`.
  4. SCR-1101: таблица с фильтром «Показать архивные», колонки: название, код, город, часовой пояс, кресел, сотрудников, онлайн-запись вкл/выкл.
- **Проверки.** `X-Branch-Id` недоступного филиала → игнорируется, используется `last_branch_id` или первый доступный; ответ содержит `X-Branch-Id-Applied`.
- **Состояния UI.** Один филиал — переключатель скрыт; empty в SCR-1101 невозможно (BR-BR-06).
- **Аудит.** Не пишется (навигация).
- **Критерии приёмки.**
  - Given администратор с филиалом «Центр», When `GET /branches`, Then в ответе только «Центр».
  - Given `X-Branch-Id` чужого филиала, When `GET /appointments/calendar` без явного `branch_id`, Then используются данные `last_branch_id`, заголовок `X-Branch-Id-Applied` = доступный филиал.
  - Given выход и повторный вход, Then открыт последний выбранный филиал.

#### BR-002. Создание филиала

- **История.** Как владелец, я хочу добавить новый филиал с адресом, часовым поясом и часами работы, чтобы вести в нём запись.
- **Приоритет:** Must · A. **Права:** `branches.branch.manage` (O, M). **Экран:** SCR-1101 → SCR-1102. **API:** `POST /branches`.
- **Сценарий.**
  1. Форма: название, код, город, адрес, точка на карте (необязательно), телефон, часовой пояс (по городу), язык документов, часы работы (копировать из существующего филиала), «Своё юрлицо» (BR-008).
  2. Проверка лимита филиалов (SUB-010).
  3. Создаются: `branches`; кассы по умолчанию («Наличные», «Безналичные») и привязка способов оплаты (FIN); членства с `branch_scope='all'` получают доступ автоматически; создатель с `branch_scope='selected'` получает строку `membership_branches`.
  4. Переход в SCR-1102 с предложением добавить кресла (BR-006) и графики сотрудников (EMP-007).
- **Входные данные и проверки.**

| Поле | Правило |
|---|---|
| `name` | 1–100, уникально среди неархивных филиалов организации (`ux` в БД); код ошибки `name_taken` |
| `code` | необязательно, `^[A-Z0-9-]{1,10}$`, уникально в организации (ПМД-11); используется в номерах документов при нумерации по филиалам |
| `city` | ≤ 100 |
| `address` | ≤ 300; обязательно, если `online_booking_enabled=true` |
| `geo` | `{lat: -90..90, lng: -180..180}` |
| `phone` | E.164 |
| `timezone` | обязательно, IANA из списка I18N-004 |
| `locale` | `ru`/`kk`/`en` или NULL (= `organizations.default_locale`) |
| `working_hours` | объект `mon…sun` → массив интервалов `["HH:MM","HH:MM"]`; `from < to`; интервалы дня не пересекаются; шаг 5 мин; пустой массив = выходной; хотя бы один рабочий день |
| `online_booking_enabled` | по умолчанию `false` |
| `legal_entity` | BR-008 |
| `confirm_billing_change` | SUB-010 |

- **Результат.** `201` филиал с `version=1`.
- **Ошибки.** `422 VALIDATION_ERROR`, `422 BUSINESS_RULE_VIOLATION` `rule=BRANCH_BILLING_CONFIRMATION_REQUIRED`, `403 FEATURE_NOT_IN_PLAN` (`feature="branches"`, триал > 3).
- **Состояния UI.** Форма-страница; success — переход на карточку филиала с подсказкой «Добавьте кресла».
- **Аудит.** `branch.created`.
- **Связи.** SUB-010, BR-006, EMP-004, FIN (кассы), BOOK.
- **Критерии приёмки.**
  - Given название «Центр» уже есть у неархивного филиала, When создание «Центр», Then `422`, `errors[0] = {field:"name", code:"name_taken"}`; Given «Центр» в архиве — создание успешно.
  - Given `working_hours.mon = [["09:00","14:00"],["13:00","18:00"]]`, Then `422` `code: "intervals_overlap"`.
  - Given управляющий с `branch_scope='selected'` создаёт филиал, Then филиал добавлен в его `membership_branches`.

#### BR-003. Изменение филиала

- **История.** Как управляющий, я хочу менять часы работы, контакты и параметры филиала, понимая, как это повлияет на уже созданные записи.
- **Приоритет:** Must · A. **Права:** `branches.branch.manage`. **Экран:** SCR-1102. **API:** `PATCH /branches/{id}`.
- **Сценарий.**
  1. Изменение полей BR-002 с `If-Match`.
  2. Изменение `working_hours`: сервер возвращает в ответе `warnings.appointments_outside_hours` — будущие активные записи вне новых часов (дата, врач, пациент) — изменение **не блокируется**; в календаре такие записи помечаются «вне часов работы». Генерация смен (EMP-008) обрезает смены по новым часам только для `source='generated'` и только если в обрезаемом интервале нет записей.
  3. Изменение `timezone`: допускается, только если у филиала нет будущих записей и смен с `source='manual'`; иначе отказ (смена пояса сдвинула бы локальное время всех записей). Сгенерированные смены пересоздаются в новом поясе.
- **Ошибки.** `409 VERSION_CONFLICT`, `422 BUSINESS_RULE_VIOLATION` `rule=TIMEZONE_CHANGE_HAS_FUTURE_APPOINTMENTS` (`details.count`).
- **Аудит.** `branch.updated` (`changes`).
- **Критерии приёмки.**
  - Given будущая запись в субботу 16:00 и новые часы субботы до 15:00, When `PATCH`, Then `200`, `warnings.appointments_outside_hours` содержит эту запись, запись не изменена.
  - Given будущие записи, When смена `timezone`, Then `422`, `rule="TIMEZONE_CHANGE_HAS_FUTURE_APPOINTMENTS"`.

#### BR-004. Архивирование и восстановление филиала

- **История.** Как владелец, я хочу закрыть филиал так, чтобы его история, документы и отчёты сохранились.
- **Приоритет:** Must · A. **Права:** `branches.branch.manage` + для архивирования — O или M с scope `org`. **API:** `POST /branches/{id}/archive`, `POST /branches/{id}/restore`.
- **Сценарий.**
  1. Проверки блокеров: последний неархивный филиал (`BRANCH_LAST_ACTIVE`); будущие активные записи (`BRANCH_HAS_FUTURE_APPOINTMENTS`, `details.count`, ссылка на список); открытые кассовые смены (`OPEN_CASH_SHIFT`); ненулевые остатки на складах филиала — этап B (`STOCK_NOT_EMPTY`).
  2. Архивирование: `archived_at`, `online_booking_enabled=false`, действующие `work_schedules` филиала получают `valid_to = today`, будущие смены удаляются; филиал скрывается из переключателя и форм выбора; `membership_branches` сохраняются (для восстановления).
  3. Подписка не уменьшается автоматически (SUB-BR-07): владельцу предлагается уменьшить `branches_count` со следующего периода (SUB-012).
  4. Восстановление: проверка лимита филиалов (SUB-010), уникальности имени; графики не восстанавливаются автоматически.
- **Ошибки.** `422 BUSINESS_RULE_VIOLATION` с правилами выше; `409 STATE_CONFLICT` (уже в архиве / не в архиве).
- **Аудит.** `branch.archived`, `branch.restored`.
- **Критерии приёмки.**
  - Given единственный филиал, When archive, Then `422`, `rule="BRANCH_LAST_ACTIVE"`.
  - Given 5 будущих записей, When archive, Then `422`, `rule="BRANCH_HAS_FUTURE_APPOINTMENTS"`, `details.count=5`.
  - Given филиал в архиве, When отчёт за прошлый месяц по сети, Then данные архивного филиала включены.

#### BR-005. Кабинеты

- **История.** Как управляющий, я хочу описать кабинеты филиала и привязать к ним кресла, чтобы видеть загрузку по кабинетам.
- **Приоритет:** Should · A. **Права:** `branches.branch.manage`. **Экран:** SCR-1103. **API:** `GET /rooms`, `POST /rooms`, `PATCH /rooms/{id}`, `POST /rooms/{id}/archive`, `POST /rooms/{id}/restore`.
- **Проверки.** `branch_id` — неархивный филиал scope; `name` 1–100, уникально среди неархивных кабинетов филиала (ПМД-11); `color` — `^#[0-9A-Fa-f]{6}$`. Архивирование запрещено, если к кабинету привязаны неархивные кресла (`ROOM_HAS_CHAIRS`).
- **Аудит.** `room.created`, `room.updated`, `room.archived`, `room.restored`.
- **Критерии приёмки.**
  - Given кабинет с 2 креслами, When archive, Then `422`, `rule="ROOM_HAS_CHAIRS"`.
  - Given `branch_id` филиала, недоступного управляющему, When `POST /rooms`, Then `403 FORBIDDEN`, `details.scope="branch"`.

#### BR-006. Кресла

- **История.** Как администратор, я хочу видеть календарь по креслам, а владелец — управлять их списком и порядком, чтобы не было двойного занятия кресла.
- **Приоритет:** Must · A. **Права:** `branches.branch.manage`; чтение — `branches.branch.read`. **Экран:** SCR-1103. **API:** `GET /chairs`, `POST /chairs`, `PATCH /chairs/{id}`, `POST /chairs/{id}/archive`, `POST /chairs/{id}/restore`, `POST /chairs/reorder`.
- **Проверки.** `name` 1–50, уникально среди неархивных кресел филиала (БД); `room_id` — кабинет того же филиала; `is_bookable` (по умолчанию `true`; `false` — кресло не показывается в календаре и онлайн-записи, например стерилизационная); `color`; порядок колонок — `sort` (ПМД-11), `reorder` принимает массив id.
- **Архивирование.** Запрещено при будущих активных записях на кресле (`CHAIR_HAS_FUTURE_APPOINTMENTS`); при архивировании `employees.default_chair_id` этого кресла → NULL, в будущих сменах `chair_id` → NULL, в `work_schedules.pattern` ссылки помечаются предупреждением в ответе.
- **Аудит.** `chair.created`, `chair.updated`, `chair.archived`, `chair.restored`, `chair.reordered`.
- **Критерии приёмки.**
  - Given будущая запись на «Кресло 2», When archive, Then `422`, `rule="CHAIR_HAS_FUTURE_APPOINTMENTS"`.
  - Given `is_bookable=false`, Then кресло отсутствует в колонках календаря и в выборе при создании записи.
  - Given `room_id` кабинета другого филиала, Then `422 VALIDATION_ERROR` `{field:"room_id", code:"different_branch"}`.

#### BR-007. Нерабочие дни филиала

- **История.** Как управляющий, я хочу отметить праздники и закрытия филиала, чтобы в эти дни не генерировались смены и не принималась онлайн-запись.
- **Приоритет:** Must · A. **Права:** `branches.branch.manage`. **Экран:** SCR-1102 (вкладка «Нерабочие дни»). **API:** `GET /branches/{id}/closures`, `POST /branches/{id}/closures`, `DELETE /branches/{id}/closures/{closure_id}`, `POST /branches/{id}/closures/import-holidays`.
- **Сценарий.**
  1. Добавление: `date_from`, `date_to` (≥ `date_from`, период ≤ 366 дней), `reason` (1–200).
  2. «Добавить праздники РК на 2027 год» — предложение списка официальных выходных из справочника платформы (ПМД-12) с галочками.
  3. Ответ содержит `conflicts` — активные записи и ручные смены в закрытые дни; закрытие сохраняется, конфликтующие записи **не отменяются автоматически**: SCR-1006-подобный список с действиями «Перенести»/«Отменить» (CAL).
  4. Эффект: генерация смен пропускает закрытые даты и удаляет сгенерированные смены этих дат без записей; онлайн-запись не показывает слоты; создание записи в закрытый день — только с `appointments.override_conflict` и подтверждением.
- **Ошибки.** `422 VALIDATION_ERROR` (`date_range_invalid`, `range_too_long`), пересечение с существующим закрытием → `422` `code: "overlaps_existing_closure"`.
- **Аудит.** `branch_closure.created`, `branch_closure.deleted`.
- **Критерии приёмки.**
  - Given закрытие 21–23.03, When генерация смен, Then смен на эти даты нет, онлайн-запись не предлагает слоты.
  - Given на 22.03 есть 3 записи, When создание закрытия, Then `201`, `conflicts` содержит 3 записи, их статусы не изменены.
  - Given администратор без `appointments.override_conflict`, When запись на 22.03, Then отказ (код ошибки CAL).

#### BR-008. Юрлицо и реквизиты филиала

- **История.** Как владелец сети, где филиалы оформлены на разные ИП/ТОО, я хочу, чтобы документы и чеки филиала выходили с его реквизитами.
- **Приоритет:** Should · A. **Права:** `branches.branch.manage` + `org.settings.update`. **Экран:** SCR-1102 (секция «Юрлицо»). **API:** `PATCH /branches/{id}` (`legal_entity`).
- **Проверки.** `legal_entity` = `{name 1–300, bin (12 цифр, контрольный разряд), address ≤ 300, bank: {name, iban ^KZ\d{2}[A-Z0-9]{16}$, bik, kbe}, license_number ≤ 50}` или `null` (используются реквизиты организации, TEN-002).
- **Правила.** Документы (DOC) и фискальные чеки (FIN) филиала используют `branches.legal_entity`, если задано. Распределение оплаты филиала B на счёт филиала A запрещено, если юрлица разные (multi-tenancy, открытый вопрос 6 — решение этого PRD: запрещено при разных `bin`).
- **Аудит.** `branch.updated` (IBAN маскируется).
- **Критерии приёмки.**
  - Given у филиала «Север» своё юрлицо, When генерация акта по визиту в «Севере», Then в акте реквизиты «Севера».
  - Given `legal_entity.bin` с неверной контрольной цифрой, Then `422` `code: "invalid_bin"`.

---

## 5. RBAC — Роли, права, членства, доступ к филиалам

**Назначение.** Кто что может делать в организации: каталог атомарных прав `module.resource.action` со scope `own`/`branch`/`org`, роли (системные шаблоны и кастомные), членства пользователей с ролями и филиалами, приглашения. Канонический каталог прав и матрица по умолчанию — [../user-roles.md](../user-roles.md); здесь — поведение функций управления доступом.

**Пользователи.** Владелец (`rbac.role.manage`, `rbac.membership.assign` org), управляющий (`rbac.membership.assign` branch, `staff.invitation.manage` branch), все пользователи (как субъекты проверки прав).

**Бизнес-цель.** «Каждый видит только своё» без ручной настройки галочек на каждого сотрудника: у Dentist Plus права назначаются индивидуально (~35 галочек), ролевых шаблонов не видно [подтверждено/гипотеза, research/raw-dentist-plus.md §12.2]; у OdontoFlow три фиксированные роли [подтверждено, research/raw-odontoflow-app.md §9]. Наш подход — редактируемые шаблоны ролей + scope + кастомные роли на Professional.

### 5.1. Бизнес-правила RBAC

- **RBAC-BR-01.** Запрет по умолчанию: нет права — `403 FORBIDDEN` с `details.required_permission`; проверка — только на бэкенде (guard + условие выборки по scope), фронтенд лишь скрывает элементы (user-roles §1, SEC-021, SEC-022).
- **RBAC-BR-02.** Эффективные права членства = объединение прав всех его ролей; при совпадении кода берётся максимальный scope (`org > branch > own`). Кэш `perm:{membership_id}` инвалидируется событием `rbac.changed` ≤ 5 с (SEC-025).
- **RBAC-BR-03.** Scope `branch` = филиалы членства (`branch_scope='all'` → все неархивные филиалы организации; `'selected'` → `membership_branches`). Scope `own` требует связи членства с карточкой сотрудника (`memberships.employee_id`); без связи `own` не даёт доступа ни к одному объекту.
- **RBAC-BR-04.** В организации всегда ≥ 1 активное членство с ролью `owner`; последний владелец не может снять роль, быть приостановлен, исключён или выйти (`422 LAST_OWNER`).
- **RBAC-BR-05.** Защита от повышения привилегий (SEC-027): системная роль `owner` не редактируется; управляющий не назначает роль `owner` и роли с `rbac.role.manage`; нельзя выдать роль с правом, которого нет у назначающего, или со scope шире его; пользователь не меняет собственные роли и филиалы (`SELF_ASSIGNMENT`), кроме выхода из организации.
- **RBAC-BR-06.** Кастомные роли — только при функции `custom_roles` (Professional+); системные роли (кроме `owner`) редактируются на любом тарифе.
- **RBAC-BR-07.** Приглашение: TTL 7 дней, одноразовое, привязано к email; роли и филиалы берутся только из приглашения; повторная отправка инвалидирует прежний токен; одно `pending`-приглашение на email в организации (SEC-018, БД).
- **RBAC-BR-08.** Использование прав с `platform.permissions.is_sensitive=true` и любое изменение ролей/членств пишутся в аудит (SEC-028, SEC-092).
- **RBAC-BR-09.** Выдача ролей `owner`/`manager`/`accountant` и ролей с чувствительными правами, изменение прав ролей — после повторной аутентификации (AUTH-017).

### 5.2. Диаграмма состояний членства и приглашения

```mermaid
stateDiagram-v2
    state "Приглашение (invitations.status)" as INV {
        [*] --> pending: POST /invitations
        pending --> pending: повторная отправка (новый токен)
        pending --> accepted: приглашённый принял
        pending --> revoked: отозвано админом / отклонено приглашённым
        pending --> expired: прошло 7 дней
        accepted --> [*]
        revoked --> [*]
        expired --> [*]
    }
    state "Членство (memberships.status)" as MEM {
        [*] --> invited: приглашение на email существующего пользователя
        [*] --> active: принятие новым пользователем (строка создаётся сразу active)
        invited --> active: принятие
        invited --> left: отзыв, отклонение или истечение приглашения
        active --> suspended: приостановка (RBAC-008)
        suspended --> active: возобновление
        active --> left: исключение или выход сам
        suspended --> left: исключение
        left --> invited: повторное приглашение (та же строка, UNIQUE org+user)
    }
```

Правила переходов: последний владелец не может перейти из `active` (RBAC-BR-04); переход в `suspended`/`left` отзывает доступ к организации ≤ 60 с (REST) и немедленно (WebSocket), сессии в других организациях не затрагиваются; `left` сохраняет строку членства для истории аудита (кто выполнял действия).

### 5.3. Требования RBAC

#### RBAC-001. Каталог прав

- **История.** Как владелец, настраивающий роль, я хочу видеть все права, сгруппированные по разделам, с понятным описанием и допустимыми scope.
- **Приоритет:** Must · A. **Права:** `rbac.role.manage` (полный каталог); любой аутентифицированный — свои права в `GET /auth/me`. **Экран:** SCR-1306. **API:** `GET /permissions`.
- **Результат.** Элементы `platform.permissions`: `code`, `module`, `description` (локализовано), `allowed_scopes`, `is_sensitive`, признак требуемой функции тарифа (`feature`). Группировка по `module` в порядке меню.
- **Критерии приёмки.**
  - Given `Accept-Language: kk`, Then описания прав на казахском.
  - Given администратор, When `GET /permissions`, Then `403 FORBIDDEN`.

#### RBAC-002. Системные роли и их настройка

- **История.** Как владелец, я хочу взять готовые роли (управляющий, администратор, врач…) и при необходимости поправить права, например разрешить администраторам править графики.
- **Приоритет:** Must · A. **Права:** `rbac.role.manage` (O) + reauth. **Экран:** SCR-1306 (матрица «права × роли»). **API:** `GET /roles`, `GET /roles/{id}`, `PATCH /roles/{id}`, `POST /roles/{id}/reset`.
- **Сценарий.**
  1. Список ролей: название, тип (системная/кастомная), число членов, описание.
  2. Матрица: строки — права по модулям, колонки — роли; в ячейке выбор scope из `allowed_scopes` или «—». Роль `owner` показана только для чтения.
  3. Сохранение роли — `PATCH /roles/{id} {name?, description?, permissions:[{code, scope}]}` полной заменой набора прав с `If-Match`; ответ содержит `affected_memberships`.
  4. «Сбросить к шаблону» — восстановить права системной роли по текущему шаблону платформы.
- **Проверки.** `code` прав — существующие в `platform.permissions`; `scope ∈ allowed_scopes`; права, требующие функцию тарифа, разрешено выдавать (будут работать при наличии функции); `name` 1–100.
- **Ошибки.** `422 BUSINESS_RULE_VIOLATION` `rule=SYSTEM_ROLE_PROTECTED` (`owner`), `401 REAUTH_REQUIRED`, `409 VERSION_CONFLICT`, `422 VALIDATION_ERROR` (`scope_not_allowed`, `unknown_permission`).
- **Результат.** `role_permissions` заменены; событие `rbac.changed` для всех членств с ролью; SPA затронутых пользователей обновляет `/auth/me`.
- **Аудит.** `rbac.role_changed` (`changes.permissions` = добавленные/удалённые/изменённые scope).
- **Критерии приёмки.**
  - Given администратору добавлено `staff.schedule.manage` со scope `branch`, When администратор через 5 с правит смену в своём филиале, Then `200`.
  - Given `PATCH` роли `owner`, Then `422`, `rule="SYSTEM_ROLE_PROTECTED"`.
  - Given `scope="org"` для права с `allowed_scopes=["own"]`, Then `422` `code: "scope_not_allowed"`.

#### RBAC-003. Кастомные роли

- **История.** Как владелец клиники на Professional, я хочу создать роль «Старший администратор» с правом одобрять возвраты, не давая ей отчётов о прибыли.
- **Приоритет:** Should · C (по screen-map; функция доступна на Professional, разработка — после A). **Права:** `rbac.role.manage` + feature `custom_roles` + reauth. **Экран:** SCR-1306. **API:** `POST /roles`, `PATCH /roles/{id}`, `POST /roles/{id}/archive`, `POST /roles/{id}/restore`.
- **Сценарий.** «Создать роль» (пустая или копия существующей) → `code = custom_<slug>` (генерируется из названия транслитерацией, уникален) → матрица прав → сохранение. Архивирование запрещено, пока роль назначена хотя бы одному неархивному членству.
- **Проверки.** `name` 1–100 уникально среди неархивных ролей; не более 30 кастомных ролей на организацию.
- **Ошибки.** `403 FEATURE_NOT_IN_PLAN`, `422 BUSINESS_RULE_VIOLATION` `rule=ROLE_IN_USE` (`details.memberships_count`), `rule=ROLES_LIMIT`.
- **Аудит.** `rbac.role_created`, `rbac.role_changed`, `rbac.role_archived`.
- **Критерии приёмки.**
  - Given тариф Standard, When `POST /roles`, Then `403 FEATURE_NOT_IN_PLAN`.
  - Given роль назначена 2 членам, When archive, Then `422`, `rule="ROLE_IN_USE"`.

#### RBAC-004. Приглашение пользователя в организацию

- **История.** Как владелец или управляющий, я хочу пригласить сотрудника по email с ролью и филиалами, чтобы он получил доступ ровно к нужному.
- **Приоритет:** Must · A. **Права:** `staff.invitation.manage` (O — org, M — branch) + `rbac.membership.assign` для назначаемых ролей (RBAC-BR-05); выдача `owner`/`manager`/`accountant` — reauth. **Экраны:** SCR-1003, SCR-1002, SCR-009 `team`. **API:** `POST /invitations`.
- **Сценарий.**
  1. Ввод: email, роли (≥ 1), доступ к филиалам («Все» или выбранные), язык письма, связь с карточкой сотрудника (`employee_id`, если приглашение из карточки — EMP-005).
  2. Сервер: проверки; создаёт `invitations(status='pending', expires_at=now()+7d, token_hash)`; если пользователь с таким email уже существует — также `memberships(status='invited')` (виден ему в SCR-007, AUTH-019). Ответ пригласившему одинаков в обоих случаях (SEC-042).
  3. Письмо на языке приглашения: название клиники, кто пригласил, роль, ссылка `/invite#token=…`, срок действия.
- **Входные данные и проверки.**

| Поле | Правило |
|---|---|
| `email` | формат; не совпадает с email активного члена организации (`ALREADY_MEMBER`); нет `pending`-приглашения (иначе предложение «Отправить повторно», `409 STATE_CONFLICT`) |
| `role_ids` | 1–5 неархивных ролей организации; ограничения RBAC-BR-05 |
| `branch_scope` | `all` / `selected` (ПМД-06); управляющий с `branch` scope может выдать только `selected` в пределах своих филиалов |
| `branch_ids` | при `selected` — 1+ неархивных филиалов организации |
| `employee_id` | необязательно; сотрудник без связанного членства и без `pending`-приглашения |
| `locale` | `ru`/`kk`/`en`, по умолчанию `default_locale` |

- **Лимиты.** 50 приглашений в сутки на организацию; 3 отправки одного приглашения в сутки.
- **Ошибки.** `422 BUSINESS_RULE_VIOLATION` `rule=ALREADY_MEMBER`, `rule=PRIVILEGE_ESCALATION`, `409 STATE_CONFLICT` (есть `pending`), `401 REAUTH_REQUIRED`, `429 RATE_LIMITED`.
- **Аудит.** `membership.invited` (email маскируется частично, роли, филиалы).
- **Связи.** AUTH-018, AUTH-019, EMP-005, SUB (`suspended` разрешает приглашения владельцем — TEN-008).
- **Критерии приёмки.**
  - Given управляющий филиала «Центр», When приглашает с ролью `owner`, Then `422`, `rule="PRIVILEGE_ESCALATION"`, аудит `rbac.escalation_denied`.
  - Given email существующего пользователя Tisi и email нового — When приглашения, Then оба ответа `201` одинаковой формы; у существующего появляется членство `invited`.
  - Given `pending`-приглашение на этот email, When повтор, Then `409 STATE_CONFLICT`, UI предлагает «Отправить повторно».

#### RBAC-005. Повторная отправка, отзыв и истечение приглашения

- **История.** Как управляющий, я хочу переотправить потерявшееся письмо или отозвать ошибочное приглашение.
- **Приоритет:** Must · A. **Права:** `staff.invitation.manage` (в своём scope). **Экраны:** SCR-1001 (вкладка «Приглашения»), SCR-1002. **API:** `GET /invitations`, `POST /invitations/{id}/resend`, `POST /invitations/{id}/revoke`.
- **Сценарий.** Список: email, роли, филиалы, кто пригласил, когда, статус, срок. «Отправить повторно» — новый токен, `expires_at=now()+7d`, старая ссылка перестаёт работать. «Отозвать» — `revoked`, связанное членство `invited → left`, ссылка → `410`. Задача `invitations.expire` (ежечасно): `pending` с `expires_at < now()` → `expired`, `invited`-членства → `left`.
- **Ошибки.** `409 STATE_CONFLICT` (не `pending`), `429 RATE_LIMITED` (3 повтора/сутки).
- **Аудит.** `membership.invitation_resent`, `membership.invitation_revoked`, `membership.invitation_expired` (системное).
- **Критерии приёмки.**
  - Given повторная отправка, When открыта старая ссылка, Then `410 TOKEN_INVALID`.
  - Given отзыв, When приглашённый (существующий пользователь) входит, Then приглашения в SCR-007 нет.
  - Given приглашение `accepted`, When revoke, Then `409 STATE_CONFLICT`.

#### RBAC-006. Список членов организации

- **История.** Как владелец, я хочу видеть всех пользователей с доступом: роли, филиалы, 2FA, последний вход, статус.
- **Приоритет:** Must · A. **Права:** `rbac.membership.assign` (O — все, M — члены с пересечением филиалов). **Экран:** SCR-1001 (вкладка «Доступ»), SCR-1002. **API:** `GET /memberships`, `GET /memberships/{id}`, `GET /memberships/{id}/sessions`.
- **Результат.** Для каждого членства: пользователь (ФИО, email, телефон — только в объёме членства, SEC-042), связанный сотрудник, роли, `branch_scope` и филиалы, статус, `joined_at`, `users.mfa_enabled`, `last_login_at`, признак «нет входа > 90 дней». Фильтры: `status`, `role_id`, `branch_id`, `q`. Сессии члена — только устройство, город и `last_seen_at`, без сессий других организаций (SEC-014).
- **Критерии приёмки.**
  - Given управляющий филиала «Центр», When список, Then члены только с доступом к «Центру» или `branch_scope='all'`.
  - Given член состоит ещё в одной организации, Then информация о ней не возвращается.

#### RBAC-007. Назначение ролей и филиалов члену

- **История.** Как владелец, я хочу изменить роли и филиалы сотрудника, и чтобы изменение сразу вступило в силу.
- **Приоритет:** Must · A. **Права:** `rbac.membership.assign` (O org, M branch) + reauth для выдачи `owner`/`manager`/`accountant`/чувствительных прав. **Экран:** SCR-1002 (вкладка «Доступ»). **API:** `PATCH /memberships/{id}`.
- **Сценарий.** Изменение `role_ids`, `branch_scope`, `branch_ids`, `employee_id` с `If-Match` → проверки RBAC-BR-04/05 → замена `membership_roles`/`membership_branches` → `rbac.changed` → затронутый пользователь получает WS-событие, его SPA обновляет права; открытые экраны без права — переход на SCR-010 с пояснением. Назначение роли из AUTH-BR-08 запускает льготный период 2FA (AUTH-008).
- **Ошибки.** `422 BUSINESS_RULE_VIOLATION` `rule=LAST_OWNER`, `rule=SELF_ASSIGNMENT`, `rule=PRIVILEGE_ESCALATION`, `401 REAUTH_REQUIRED`, `409 VERSION_CONFLICT`.
- **Аудит.** `rbac.membership_assigned` (`changes.roles`, `changes.branches`); при отказе — `rbac.escalation_denied`.
- **Критерии приёмки.**
  - Given последний владелец, When снимает с себя `owner`, Then `422 LAST_OWNER` (RBAC-T03).
  - Given у администратора снят филиал «Север», When он через 5 с открывает календарь «Севера», Then `404`/`403` и SPA перешла на доступный филиал.
  - Given владелец меняет собственные филиалы, Then `422`, `rule="SELF_ASSIGNMENT"`.

#### RBAC-008. Приостановка, возобновление, исключение и выход из организации

- **История.** Как владелец, я хочу немедленно закрыть доступ уволенному сотруднику, сохранив историю его действий.
- **Приоритет:** Must · A. **Права:** `rbac.membership.assign`; выход — сам пользователь. **Экраны:** SCR-1002, SCR-1504 («Покинуть организацию»). **API:** `POST /memberships/{id}/suspend`, `POST /memberships/{id}/reactivate`, `POST /memberships/{id}/remove`, `POST /memberships/me/leave`.
- **Сценарий.**
  1. Приостановка (`active → suspended`) с причиной: доступ к организации закрыт ≤ 60 с (REST) и немедленно (WS); другие организации пользователя не затрагиваются; связанный сотрудник остаётся в календаре.
  2. Возобновление (`suspended → active`).
  3. Исключение (`→ left`): как приостановка + удаление из `membership_branches` не выполняется (история), снимаются назначения задач/лидов с предложением передать (CRM, B).
  4. Выход сам (`active → left`): подтверждение; последний владелец — запрет.
  5. Увольнение сотрудника (EMP-006) предлагает приостановить связанное членство.
- **Ошибки.** `422 BUSINESS_RULE_VIOLATION` `rule=LAST_OWNER`, `rule=SELF_ASSIGNMENT` (приостановить себя), `409 STATE_CONFLICT`.
- **Аудит.** `membership.suspended`, `membership.reactivated`, `membership.left` (`meta.by_self`).
- **Критерии приёмки.**
  - Given администратор открыл календарь, When владелец приостанавливает его членство, Then в течение 60 с REST-запросы → `401/403`, сокет разорван (SEC-015).
  - Given приостановленный пользователь состоит в другой клинике, Then вход и работа там не затронуты.
  - Given последний владелец, When `leave`, Then `422 LAST_OWNER`.

#### RBAC-009. Передача владения и несколько владельцев

- **История.** Как владелец, продающий клинику, я хочу передать права владельца другому человеку, а партнёрам — дать равные права.
- **Приоритет:** Must · A. **Права:** только член с ролью `owner` + reauth. **Экран:** SCR-1002. **API:** `PATCH /memberships/{id}` (добавление роли `owner`), затем снятие роли с себя.
- **Сценарий.** Роль `owner` может быть у нескольких членов. Назначение `owner` другому: reauth, подтверждение «Новый владелец получит полный доступ, включая подписку и удаление организации», письмо всем владельцам. Новый владелец обязан подключить 2FA (AUTH-008). Снять роль с себя можно, только если остаётся другой активный владелец.
- **Аудит.** `rbac.membership_assigned` (`meta.owner_granted=true`).
- **Критерии приёмки.**
  - Given два владельца, When первый снимает с себя `owner`, Then `200`.
  - Given управляющий, When пытается назначить `owner`, Then `422 PRIVILEGE_ESCALATION`.

#### RBAC-010. Вычисление эффективных прав и применение scope

- **История.** Как система, я должна для каждого запроса определить, разрешено ли действие и над какими объектами, одинаково для API, WebSocket и фоновых задач.
- **Приоритет:** Must · A. **Права:** —. **Реализация:** `PermissionEvaluator`, `ScopeResolver` (backend-architecture §3), multi-tenancy §4.
- **Правила.**
  1. Эффективный набор: RBAC-BR-02; результат `{code: scope}` кэшируется по `membership_id`.
  2. Scope `org` — без доп. условий; `branch` — `branch_id IN (филиалы членства)`; для пациентов (сетевые объекты) `branch` = есть запись/документ в филиалах членства или `home_branch_id` в них; `own` — объекты, где связанный сотрудник ответственный (врач записи, автор медзаписи, исполнитель), и пациенты, у которых была/есть запись к нему или план от него (user-roles §1).
  3. Настройки организации расширяют/сужают scope: `doctors_see_all_patients` (`own→org` для `patients.patient.read`), `hide_other_doctors_patients`, `admins_see_xray`, `admins_manage_schedules`, `doctors_manage_own_schedule`, `doctors_create_invoices` (SET-004).
  4. Scope применяется условием выборки в репозитории; пагинация и `meta.total` — после применения scope (SEC-022).
  5. Ограничения полей (SEC-029): сериализатор скрывает поля без права (медсодержимое, ИИН полностью).
- **Критерии приёмки.**
  - Given врач без `doctors_see_all_patients`, When `GET /patients/{id}` пациента без записей к нему, Then `404` (RBAC-T01).
  - Given администратор с филиалом «Центр», When `POST /appointments` в «Севере», Then `403`, `details = {required_permission:"appointments.appointment.create", scope:"branch"}` (RBAC-T02).
  - Given врач со scope `own`, When `GET /patients?include_total=true`, Then `meta.total` равно числу его пациентов.

#### RBAC-011. Отказ в доступе: ответы, интерфейс, аудит

- **История.** Как пользователь, я хочу понимать, почему мне недоступно действие и к кому обратиться; как владелец — видеть попытки доступа к чужому.
- **Приоритет:** Must · A. **Экраны:** SCR-010, скрытые/неактивные элементы, upsell-заглушки. **API:** все.
- **Правила.** Нет права вообще или действие над видимым объектом запрещено → `403 FORBIDDEN` (`required_permission`, `scope`); объект вне scope чтения → `404` (тело идентично несуществующему); нет функции тарифа → `403 FEATURE_NOT_IN_PLAN` (SUB-008). UI: пункты меню без права скрыты; кнопки действий над видимым объектом без права — скрыты (не disabled), кроме случаев, где пользователю важно знать о возможности (например «Одобрить возврат» — disabled с подсказкой «Требуется право одобрения»). Прямой переход по URL → SCR-010 с текстом «Нет доступа. Обратитесь к владельцу клиники» и кодом права (для поддержки).
- **Аудит.** Каждый `403` и каждый `404` от scope-фильтра → `access.denied` (код права, `entity_type`, `entity_id`) — AUD-009.
- **Критерии приёмки.**
  - Given бухгалтер, When открывает медзапись, Then `403`, в аудите `access.denied` с кодом `medical.record.read` (RBAC-T04).
  - Given администратор открывает `/settings/roles` по прямой ссылке, Then SCR-010.

#### RBAC-012. Периодический пересмотр доступа

- **История.** Как владелец, я хочу раз в квартал получать список доступов с подсказками, кого пора отключить.
- **Приоритет:** Should · A. **Права:** получатели — `owner`. **Экраны:** SCR-1001 (вкладка «Доступ», фильтр «Требуют внимания»), письмо.
- **Сценарий.** Ежеквартально (1-го числа квартала, 10:00 по `default_timezone`) владельцу — письмо и уведомление: члены, роли, филиалы, 2FA, последний вход; помечены члены без входа > 90 дней (кнопка «Приостановить»), привилегированные роли без 2FA, приглашения старше 30 дней (SEC-030).
- **Критерии приёмки.**
  - Given член без входа 120 дней, When формируется отчёт, Then он в разделе «Нет входа > 90 дней».
  - Given отчёт уже отправлен в этом квартале, Then повторно не отправляется.

---

## 6. EMP — Сотрудники, графики, отсутствия, зарплата

**Назначение.** Карточки сотрудников (кто работает, где, по какой специальности), шаблоны графиков работы и сгенерированные из них смены, перерывы и отсутствия с обязательным решением по затронутым записям, связь карточки с учётной записью (членством) и — на этапе B — расчёт зарплаты. Смены, перерывы и отсутствия — источник доступности врачей для календаря (CAL-006, CAL-021), онлайн-записи (BOOK) и метрик загрузки (M22–M24, REP §6.3 в [04-finance-operations.md](04-finance-operations.md)).

**Пользователи.** Владелец и управляющий (`staff.employee.manage`, `staff.schedule.manage`), администратор (просмотр графиков; правка — при `admins_manage_schedules`), врач (свой график; свои отсутствия/перерывы — при `doctors_manage_own_schedule`), бухгалтер (зарплата, этап B), все сотрудники (список коллег, `staff.employee.read`).

**Бизнес-цель.** Расписание врачей настраивается один раз шаблоном и не требует ежедневной ручной работы; ни один пациент не приходит к отсутствующему врачу (0 записей к врачу в утверждённом отсутствии без явного решения администратора). У Dentist Plus график ведётся сеткой смен по дням с копированием [подтверждено, research/raw-dentist-plus.md §9]; у OdontoFlow рабочие часы задаются на врача без отсутствий и конфликтов [подтверждено, research/raw-odontoflow-app.md §7] — мы добавляем шаблоны (неделя/цикл 2/2), генерацию на 90 дней и мастер разрешения конфликтов.

**Сотрудник ≠ пользователь.** `employees` — кадровая карточка (может существовать без входа в систему: ассистент без учётной записи, внешний хирург); `memberships` — доступ к системе. Связь — `memberships.employee_id` (0..1 на сотрудника). Врач в календаре — это `employees.is_doctor=true`, а не роль `doctor`.

### 6.1. Бизнес-правила EMP

- **EMP-BR-01.** Сотрудник принадлежит организации и работает в 1+ филиалах (`employee_branches`); смены, перерывы и записи сотрудника возможны только в его филиалах. Scope `branch` для `staff.*` — сотрудники, у которых есть хотя бы один филиал членства.
- **EMP-BR-02.** Колонка врача в календаре и выбор врача в записи — только для `is_doctor=true`, не уволенных (`fired_at IS NULL OR fired_at >= дата`), не архивных. Лимит активных врачей тарифа считается по записям (SUB-009), а не по числу карточек.
- **EMP-BR-03.** График = шаблон `work_schedules` (`weekly` или `cycle`) с периодом действия `[valid_from, valid_to]`; у сотрудника в одном филиале периоды шаблонов не пересекаются. Смены `work_shifts` генерируются из шаблонов на 90 дней вперёд (EMP-008); ручные смены (`source='manual'`) генерацией не перезаписываются и не удаляются.
- **EMP-BR-04.** Смены одного сотрудника не пересекаются ни в одном филиале (ограничение `EXCLUDE` в БД); смена лежит в пределах одних суток филиала (смена через полночь — две смены); длительность смены 15 мин – 24 ч; шаг 5 мин.
- **EMP-BR-05.** Смена не генерируется на нерабочий день филиала (`branch_closures`) и обрезается до часов работы филиала (`branches.working_hours`), если в обрезаемом интервале нет активных записей (BR-003).
- **EMP-BR-06.** Отсутствие (`employee_absences`) не удаляет смены: доступность = смены − перерывы − отсутствия (`planned`, `approved`) (CAL §1.4). Отсутствие сохраняется **всегда**; при пересечении с активными записями система требует решения по каждой записи (EMP-012, CAL-027), записи без решения остаются с пометкой «вне графика».
- **EMP-BR-07.** Права на график: `staff.schedule.manage` (O — org, M — branch); администратор — только при `settings.admins_manage_schedules=true` (scope branch); врач — только свои отсутствия и перерывы при `settings.doctors_manage_own_schedule=true`, и такие отсутствия создаются в статусе `planned` и требуют утверждения (EMP-011). Шаблоны графика врач не меняет.
- **EMP-BR-08.** Увольнение — установка `fired_at`, не удаление; уволенный сотрудник остаётся в истории (медзаписи, счета, начисления), исчезает из выбора начиная с `fired_at + 1 день`; связанное членство предлагается приостановить (RBAC-008). Архивирование карточки возможно только у уволенного или ни разу не участвовавшего в записях сотрудника.
- **EMP-BR-09.** ИИН сотрудника хранится зашифрованным (`iin`, SEC-084); в списках и API отдаётся маской `••••••••1234`, полностью — только с `staff.employee.manage` по явному запросу (`?reveal=iin`, аудит `employee.iin_viewed`).
- **EMP-BR-10.** Изменения графиков, смен, перерывов и отсутствий публикуются событиями `work_shift.*`, `schedule_break.*`, `employee_absence.*` (outbox) — календарь и кэш слотов обновляются ≤ 5 с (CAL-023).

### 6.2. Требования EMP — сотрудники

#### EMP-001. Список сотрудников

- **История.** Как администратор, я хочу видеть список коллег с должностью, специализацией, филиалами и телефоном, чтобы быстро связаться или записать пациента к нужному врачу.
- **Приоритет:** Must · A. **Права:** `staff.employee.read` (O, M, B — org; A, D, S, K — branch). **Экран:** SCR-1001. **API:** `GET /employees`.
- **Сценарий.** 1) Открытие раздела «Сотрудники» → таблица. 2) Фильтры: `status` (`working` — по умолчанию, `fired`, `archived`), `branch_id` (по умолчанию — текущий филиал из `X-Branch-Id`), `is_doctor`, `specialization_id`, `role_id` (через связанное членство), `has_account` (есть ли членство), `q` (ФИО, телефон, email). 3) Сортировка: `last_name` (по умолчанию), `position`, `hired_at`. 4) Клик по строке → SCR-1002.
- **Результат.** Строка: фото, ФИО, `position`, специализации (локализованные), филиалы, `phone`, `email`, цвет, признак «Врач», статус учётной записи (`нет доступа` / `приглашён` / `активен` / `приостановлен` — из `memberships.status` и `invitations.status`), `hired_at`. ИИН в списке не возвращается. Для пользователей без `staff.employee.manage` — без `iin`, `license_info`, `hired_at`.
- **Ошибки.** Общие (§0.2).
- **Состояния UI.** *loading* — скелетон таблицы 10 строк; *empty* (нет сотрудников кроме владельца) — иллюстрация и кнопки «Добавить сотрудника» / «Пригласить команду» (O, M); *empty по фильтру* — «Никого не найдено» + «Сбросить фильтры»; *error* — общий.
- **Аудит.** Не пишется (нет чувствительных данных).
- **Связи.** EMP-002, RBAC-006 (список членов — вкладка «Доступ»), CAL-004.
- **Критерии приёмки.**
  - Given администратор с филиалом «Центр», When `GET /employees`, Then возвращаются только сотрудники с `employee_branches` «Центр»; сотрудник только «Севера» не возвращается.
  - Given фильтр `status=fired`, Then возвращаются сотрудники с `fired_at <= today` в часовом поясе организации.
  - Given врач, When запрос, Then в объектах нет полей `iin`, `license_info`.

#### EMP-002. Создание карточки сотрудника

- **История.** Как владелец, я хочу добавить сотрудника (врача, ассистента, администратора) с его филиалами и специализациями, чтобы он появился в графиках и календаре.
- **Приоритет:** Must · A. **Права:** `staff.employee.manage` (O — org, M — branch). **Экран:** SCR-1001 → drawer «Новый сотрудник», SCR-009 `team`. **API:** `POST /employees`.
- **Сценарий.**
  1. Форма: ФИО, должность, «Врач» (флаг), специализации (если врач), филиалы, телефон, email, цвет, кресло по умолчанию, длительность приёма по умолчанию, дата приёма на работу, ИИН (необязательно), сертификат специалиста.
  2. Галочка «Пригласить в систему» (по умолчанию включена, если указан email) → после создания открывается приглашение (EMP-005) с предзаполненными email и ролью по признаку «Врач».
  3. Галочка «Создать график по часам филиала» (по умолчанию включена для врачей) → шаблон `weekly` = `branches.working_hours` основного филиала с `valid_from = hired_at ?? today` (EMP-007), смены генерируются (EMP-008).
- **Входные данные и проверки.**

| Поле | Правило |
|---|---|
| `last_name`, `first_name` | обязательно, 1–100, буквы (кириллица, казахские буквы `ӘәҒғҚқҢңӨөҰұҮүҺһІі`, латиница), пробел, дефис, апостроф |
| `middle_name` | ≤ 100, те же символы |
| `position` | ≤ 100 |
| `is_doctor` | bool, по умолчанию `false` |
| `specialization_ids` | только при `is_doctor=true`; 0–8 неархивных `specializations` |
| `branch_ids` | ≥ 1 неархивный филиал; управляющий со scope `branch` — только из своих филиалов |
| `phone` | E.164 (`^\+[1-9]\d{7,14}$`), необязателен |
| `email` | RFC 5322, ≤ 254, необязателен; уникален среди неархивных сотрудников организации (`email_taken`) |
| `iin` | `^\d{12}$` + контрольная сумма ИИН РК (`invalid_iin`); уникален в организации среди неархивных (`iin_taken`, проверка по `iin_hash`, ПМД-13) |
| `color` | `^#[0-9A-Fa-f]{6}$`; по умолчанию — следующий свободный из палитры 16 цветов |
| `default_chair_id` | кресло одного из `branch_ids`, `is_bookable=true` |
| `default_appointment_minutes` | 5–480, кратно 5; по умолчанию 30 |
| `hired_at` | дата ≤ today + 365 |
| `license_info` | `{number ≤ 50, issued_at date, expires_at date ≥ issued_at, category ≤ 50}` |
| `online_booking_visible` | по умолчанию `false`; `true` только при `is_doctor=true` |

- **Результат.** `201` сотрудник (`version=1`), `employee_branches`, `employee_specializations`; при галочке — шаблон графика и событие генерации смен.
- **Ошибки.** `422 VALIDATION_ERROR` (`email_taken`, `iin_taken`, `invalid_iin`, `branch_not_in_scope`), `403 FORBIDDEN`.
- **Состояния UI.** Drawer; success — тост «Сотрудник добавлен» и, при включённой галочке, открытие SCR-1003; ошибки — под полями.
- **Аудит.** `employee.created` (`changes` без ИИН — маска).
- **Связи.** EMP-004, EMP-005, EMP-007, TEN-006 (мастер онбординга), SUB-009.
- **Критерии приёмки.**
  - Given управляющий филиала «Центр», When создаёт сотрудника с `branch_ids=[Север]`, Then `422`, `errors[0] = {field:"branch_ids", code:"branch_not_in_scope"}`.
  - Given `iin="123456789012"` с неверной контрольной цифрой, Then `422`, `code="invalid_iin"`.
  - Given врач с галочкой «Создать график», When сохранение, Then у него есть шаблон `weekly` и смены на 90 дней по часам филиала, кроме дней `branch_closures`.
  - Given `is_doctor=false` и `specialization_ids` непуст, Then `422`, `code="specializations_require_doctor"`.

#### EMP-003. Карточка сотрудника и изменение данных

- **История.** Как управляющий, я хочу видеть в одной карточке профиль, доступ, график, онлайн-запись и показатели сотрудника и исправлять его данные.
- **Приоритет:** Must · A. **Права:** чтение — `staff.employee.read`; изменение — `staff.employee.manage`; сам сотрудник меняет только фото и `bio` через профиль (SET-001). **Экран:** SCR-1002 (вкладки «Профиль», «Доступ», «График», «Отсутствия», «Онлайн-запись», «Показатели», «Зарплата» — B, «История»). **API:** `GET /employees/{id}`, `PATCH /employees/{id}`.
- **Сценарий.** Просмотр → «Редактировать» → `PATCH` с `If-Match` → сохранение. Снятие флага `is_doctor` у врача с будущими активными записями → `422 BUSINESS_RULE_VIOLATION` `rule=EMPLOYEE_HAS_FUTURE_APPOINTMENTS` с перечнем (≤ 20) и ссылкой на список записей; снятие специализации — без ограничений. Изменение цвета мгновенно отражается в календаре (WS `employee.updated`).
- **Входные данные и проверки.** Как EMP-002; `iin` при изменении — только с `staff.employee.manage` и reauth (AUTH-017).
- **Результат.** `200` объект; вкладка «История» — записи аудита по `entity_id` (AUD-010).
- **Ошибки.** `409 VERSION_CONFLICT`, `422 BUSINESS_RULE_VIOLATION` `rule=EMPLOYEE_HAS_FUTURE_APPOINTMENTS`, `401 REAUTH_REQUIRED` (ИИН).
- **Состояния UI.** Вкладки грузятся лениво (скелетон вкладки); коллега без `.manage` видит профиль только для чтения (телефон, email, филиалы, специализации, фото).
- **Аудит.** `employee.updated` (`changes`; ИИН — `{"old":"••••1234","new":"••••5678"}`); раскрытие ИИН — `employee.iin_viewed`.
- **Связи.** AUD-010, EMP-004, SET-001, CAL-023.
- **Критерии приёмки.**
  - Given у врача 3 будущие записи, When снимают `is_doctor`, Then `422`, `rule="EMPLOYEE_HAS_FUTURE_APPOINTMENTS"`, `details.appointments.length = 3`.
  - Given администратор, When `PATCH /employees/{id}`, Then `403`, `details.required_permission="staff.employee.manage"`.
  - Given владелец запрашивает `GET /employees/{id}?reveal=iin`, Then ИИН полностью, в аудите `employee.iin_viewed`; без `reveal` — маска.

#### EMP-004. Филиалы работы сотрудника

- **История.** Как владелец сети, я хочу указать, в каких филиалах работает врач, чтобы он появлялся только в их календарях.
- **Приоритет:** Must · A. **Права:** `staff.employee.manage`. **Экран:** SCR-1002 «Профиль». **API:** `PATCH /employees/{id}` (`branch_ids`).
- **Сценарий.** Добавление филиала — без проверок, кроме scope. Удаление филиала: сервер проверяет будущие активные записи, будущие смены и шаблоны графика в этом филиале. Записи → `422` `rule=EMPLOYEE_HAS_FUTURE_APPOINTMENTS` (сначала перенести, CAL-027); шаблоны → закрываются `valid_to = today`, будущие сгенерированные смены удаляются, ручные — тоже удаляются с предупреждением в ответе `warnings.manual_shifts_removed`.
- **Правила.** Последний филиал удалить нельзя (`code="branch_ids_min"`). Новый филиал организации (BR-002) сотрудникам автоматически не добавляется.
- **Аудит.** `employee.updated` (`changes.branch_ids`).
- **Критерии приёмки.**
  - Given у врача будущая запись в «Севере», When удаляют «Север» из филиалов, Then `422 EMPLOYEE_HAS_FUTURE_APPOINTMENTS`.
  - Given записей нет, есть шаблон и смены в «Севере», When удаление, Then шаблон закрыт сегодняшним днём, будущие смены удалены, календарь «Севера» не показывает врача.
  - Given управляющий «Центра» удаляет у врача «Север» (не его филиал), Then `422 branch_not_in_scope`.

#### EMP-005. Приглашение сотрудника в систему из карточки

- **История.** Как владелец, я хочу из карточки сотрудника выдать ему доступ в Tisi, чтобы его учётная запись была связана с карточкой (свои пациенты, свой график, свои показатели).
- **Приоритет:** Must · A. **Права:** `staff.invitation.manage` + RBAC-BR-05. **Экраны:** SCR-1002 «Доступ», SCR-1003. **API:** `POST /invitations` c `employee_id`; связь существующего члена — `PATCH /memberships/{id}` (`employee_id`).
- **Сценарий.**
  1. Вкладка «Доступ» без связанного членства: «Пригласить» (email из карточки, роль по умолчанию `doctor` при `is_doctor`, иначе `assistant`; филиалы = филиалы сотрудника, `branch_scope='selected'`).
  2. Принятие приглашения (AUTH-018/019) создаёт членство с `employee_id`; ФИО нового пользователя предзаполняются из карточки.
  3. Альтернатива: «Связать с существующим участником» — выбор члена без `employee_id` (например, владелец-врач после регистрации).
  4. Отвязка: «Отвязать учётную запись» — `employee_id = NULL` у членства; права `own` перестают давать доступ (RBAC-BR-03), предупреждение об этом в диалоге.
- **Проверки.** У сотрудника не более одного связанного членства и одного `pending`-приглашения (`EMPLOYEE_ALREADY_LINKED`); сотрудник не уволен.
- **Ошибки.** `422 BUSINESS_RULE_VIOLATION` `rule=EMPLOYEE_ALREADY_LINKED`, ошибки RBAC-004.
- **Состояния UI.** Статусы вкладки: «Нет доступа» (кнопка «Пригласить»), «Приглашение отправлено <дата>, истекает <дата>» (кнопки «Отправить повторно», «Отозвать»), «Активен: роли, филиалы, последний вход», «Приостановлен».
- **Аудит.** `membership.invited` (`meta.employee_id`), `membership.employee_linked`, `membership.employee_unlinked`.
- **Связи.** RBAC-004, RBAC-005, AUTH-018, AUTH-019, TEN-006.
- **Критерии приёмки.**
  - Given сотрудник с активным связанным членством, When «Пригласить», Then `422`, `rule="EMPLOYEE_ALREADY_LINKED"`.
  - Given приглашение из карточки принято, Then `memberships.employee_id` = id карточки, и врач видит своих пациентов (scope `own`).
  - Given владелец-врач зарегистрировал клинику, When связывает своё членство с карточкой «Врач», Then его записи в календаре считаются «своими».

#### EMP-006. Увольнение, восстановление и архивирование сотрудника

- **История.** Как владелец, я хочу уволить сотрудника так, чтобы он исчез из календаря и выбора, но остался во всей истории, и при необходимости сразу закрыть ему доступ.
- **Приоритет:** Must · A. **Права:** `staff.employee.manage`. **Экран:** SCR-1002. **API:** `POST /employees/{id}/fire`, `POST /employees/{id}/rehire`, `POST /employees/{id}/archive`, `POST /employees/{id}/restore`.
- **Сценарий.**
  1. «Уволить»: дата увольнения (по умолчанию сегодня, допустимо `hired_at ≤ fired_at ≤ today + 90`), причина (необязательно, ≤ 500).
  2. Сервер находит будущие активные записи после `fired_at` → если есть и не передано `confirm_affected=true`, отвечает `422 rule=EMPLOYEE_HAS_FUTURE_APPOINTMENTS` с перечнем; UI открывает мастер SCR-1006 (EMP-012) для переноса/отмены, затем повтор с `confirm_affected=true` (оставшиеся записи помечаются «вне графика»).
  3. Шаблоны графика закрываются `valid_to = fired_at`, смены после `fired_at` удаляются, `online_booking_visible=false`.
  4. Галочка «Приостановить доступ в систему» (по умолчанию включена при связанном членстве) → RBAC-008 в той же операции.
  5. «Восстановить» (`rehire`): `fired_at = NULL`, графики не восстанавливаются автоматически (предложение «Создать график»).
  6. «Архивировать» — только при `fired_at` в прошлом или если у сотрудника нет ни одной записи/медзаписи/начисления; архив скрывает его из фильтра `fired`.
- **Ошибки.** `422 BUSINESS_RULE_VIOLATION` `rule=EMPLOYEE_HAS_FUTURE_APPOINTMENTS`, `rule=EMPLOYEE_NOT_FIRED` (архивирование работающего с историей), `rule=LAST_OWNER` (если увольняется связанный последний владелец и выбрано «Приостановить доступ»), `409 STATE_CONFLICT` (уже уволен).
- **Аудит.** `employee.fired` (`meta.reason`, `meta.affected_appointments`), `employee.rehired`, `employee.archived`, `employee.restored`; при приостановке — `membership.suspended`.
- **Связи.** EMP-012, CAL-027, RBAC-008, SUB-009 (уволенный перестаёт считаться активным со следующего месяца).
- **Критерии приёмки.**
  - Given врач с 5 записями после даты увольнения, When `fire` без `confirm_affected`, Then `422` с 5 записями в `details.appointments`; после мастера и повтора — `200`.
  - Given уволенный врач, When администратор создаёт запись к нему на дату после `fired_at`, Then `422 VALIDATION_ERROR` `field=doctor_id`, `code=employee_fired`.
  - Given уволенный с медзаписями, When `archive`, Then `200`; Given работающий сотрудник с записями, When `archive`, Then `422 EMPLOYEE_NOT_FIRED`.
  - Given галочка «Приостановить доступ», When увольнение, Then членство `suspended` и активные сессии в этой организации прекращаются ≤ 60 с.

### 6.3. Требования EMP — графики, смены, перерывы, отсутствия

#### EMP-007. Шаблоны графика работы

- **История.** Как управляющий, я хочу один раз задать график врача («пн–пт 9–14, кресло 2» или «2/2 с 9 до 21»), чтобы смены появлялись автоматически.
- **Приоритет:** Must · A. **Права:** `staff.schedule.manage` (O org, M branch, A branch при `admins_manage_schedules`). **Экран:** SCR-1004 (панель «Шаблоны»), SCR-1002 «График». **API:** `GET /schedules?employee_id=`, `POST /schedules`, `PATCH /schedules/{id}`, `POST /schedules/{id}/close`.
- **Сценарий.**
  1. Выбор сотрудника и филиала → тип «По дням недели» (`weekly`) или «Цикл» (`cycle`).
  2. `weekly`: для каждого дня — 0–3 интервала `from`–`to` и необязательное кресло; кнопка «Как часы филиала»; «Скопировать понедельник на будни».
  3. `cycle`: `days_on` (1–14), `days_off` (1–14), `from`, `to`, `chair_id`, `anchor` (дата первого рабочего дня цикла).
  4. Период действия: `valid_from` (по умолчанию завтра), `valid_to` (необязательно).
  5. Предпросмотр: календарь на 4 недели с будущими сменами и пометками «нерабочий день филиала», «вне часов филиала».
  6. Сохранение → генерация смен с `valid_from` (EMP-008); если новый шаблон начинается внутри действующего — действующий автоматически закрывается `valid_to = valid_from − 1` (в ответе `warnings.closed_schedule_id`).
- **Входные данные и проверки.**

| Поле | Правило |
|---|---|
| `employee_id` | работающий сотрудник; для `is_doctor=false` графики допустимы (ассистенты), но в календаре колонкой не показываются |
| `branch_id` | филиал из `employee_branches` и из scope пользователя |
| `pattern_type` | `weekly` / `cycle` |
| `pattern.weekly.<day>[]` | `from`,`to` в `HH:MM`, шаг 5 мин, `from < to`, интервалы дня не пересекаются, ≤ 3 на день; `chair_id` — кресло этого филиала |
| `pattern.cycle` | `days_on`, `days_off` 1–14; `from < to`; `anchor` — дата ≤ `valid_from` + 28 дней |
| `valid_from` | ≥ today − 30 (ретро-правка для отчётов загрузки допускается, смены в прошлом не создаются) |
| `valid_to` | NULL или ≥ `valid_from` |
| Пересечение | периоды шаблонов одного сотрудника в одном филиале не пересекаются после автозакрытия (`schedule_overlap`) |
| Межфилиальность | интервалы шаблона не должны пересекаться с интервалами шаблонов этого сотрудника в других филиалах в те же дни недели (`cross_branch_overlap`) |

- **Результат.** `201` шаблон; `meta.generated_shifts` — число созданных смен; `warnings.outside_branch_hours` — дни, где интервалы выходят за часы филиала (будут обрезаны, EMP-BR-05).
- **Ошибки.** `422 VALIDATION_ERROR` (`intervals_overlap`, `schedule_overlap`, `cross_branch_overlap`, `chair_not_in_branch`), `403 FORBIDDEN`.
- **Состояния UI.** *empty* — «У сотрудника нет графика: он не появится в онлайн-записи и поиске окон» + «Создать график»; *success* — тост «График сохранён, создано N смен».
- **Аудит.** `work_schedule.created`, `work_schedule.updated`, `work_schedule.closed`.
- **Связи.** EMP-008, BR-003, BR-007, CAL-006, CAL-021, BOOK.
- **Критерии приёмки.**
  - Given шаблон `cycle` 2/2 09:00–21:00 с `anchor=2027-01-01`, When генерация, Then смены 01.01, 02.01, 05.01, 06.01 …, а 03.01, 04.01 — выходные.
  - Given у врача шаблон в «Центре» пн 09:00–14:00, When создаётся шаблон в «Севере» пн 13:00–18:00, Then `422`, `code="cross_branch_overlap"`.
  - Given действующий шаблон с 01.12 без `valid_to`, When новый шаблон с 15.01, Then старый закрыт 14.01, смены после 14.01 перегенерированы по новому, ручные смены сохранены.
  - Given администратор при `admins_manage_schedules=false`, When `POST /schedules`, Then `403`.

#### EMP-008. Генерация смен из шаблонов

- **История.** Как система, я должна поддерживать смены на 90 дней вперёд по шаблонам, чтобы календарь и онлайн-запись всегда знали доступность врачей.
- **Приоритет:** Must · A. **Права:** система (задача `staff.generate-shifts`). **API:** `POST /schedules/{id}/regenerate` (O, M — принудительно).
- **Правила.**
  1. Запуск: при создании/изменении/закрытии шаблона (для его периода), при изменении `working_hours` или `branch_closures` филиала (для затронутых дней), ежесуточно в 02:00 по `branches.timezone` — достраивание горизонта до today + 90.
  2. Для каждого дня `d ∈ [max(valid_from, today), min(valid_to, today+90)]`: если `d` попадает в `branch_closures` — смена не создаётся; интервалы шаблона на `d` (по дню недели или позиции в цикле от `anchor`) пересекаются с часами филиала на `d`; результат пишется в `work_shifts(source='generated', schedule_id, period = [d from, d to) в tz филиала → UTC)`.
  3. Существующие `generated`-смены шаблона в диапазоне пересоздаются, **кроме** интервалов, где есть активные записи сотрудника вне новой смены — такие смены сохраняются как есть, в ответе/уведомлении — `appointments_outside_hours` (BR-003).
  4. `manual`-смены не трогаются; если генерируемая смена пересекается с ручной — генерируемая не создаётся на этот день.
  5. Переход на летнее время не применяется в РК (UTC+5 единый с 2024 г.), но расчёт ведётся через IANA-пояс филиала, а не фиксированный сдвиг (I18N-004).
  6. Генерация идемпотентна: повторный запуск на тех же данных не меняет набор смен (сравнение по `(employee_id, period, chair_id)`).
- **Аудит.** Системное `work_shift.generated` (агрегированно: шаблон, диапазон, число созданных/удалённых), не по каждой смене.
- **Связи.** EMP-007, BR-003, BR-007, CAL-006, CAL-027.
- **Критерии приёмки.**
  - Given закрытие филиала 25.12 добавлено после генерации, Then сгенерированная смена 25.12 удалена; ручная смена 25.12 остаётся с предупреждением владельцу «Смена в нерабочий день».
  - Given часы филиала сокращены до 18:00, а у врача запись 18:00–19:00 в четверг, Then смена четверга не обрезается, в уведомлении — эта запись.
  - Given ежесуточный запуск дважды подряд, Then число смен не изменилось.

#### EMP-009. Сетка смен и ручная правка

- **История.** Как управляющий, я хочу видеть смены всех сотрудников филиала на 2–4 недели сеткой и поправлять отдельные дни (подмена, дополнительная смена), не трогая шаблон.
- **Приоритет:** Must · A. **Права:** чтение — `staff.schedule.read`; правка — `staff.schedule.manage`. **Экран:** SCR-1004. **API:** `GET /shifts?branch_id=&date_from=&date_to=&employee_id=`, `POST /shifts`, `PATCH /shifts/{id}`, `DELETE /shifts/{id}`, `POST /shifts/copy-week`.
- **Сценарий.**
  1. Сетка: строки — сотрудники филиала (врачи сверху, затем прочие), столбцы — дни; ячейка — интервалы смены, кресло, значок отсутствия/перерыва; итог часов за неделю по строке.
  2. Клик по пустой ячейке → создание `manual`-смены; по смене → правка/удаление. Правка `generated`-смены превращает её в `manual` (`source='manual'`, `schedule_id` сохраняется для истории).
  3. «Копировать неделю» — смены недели N на недели N+1…N+k (k ≤ 8) как `manual`; дни с существующими сменами пропускаются (отчёт по дням).
  4. Удаление/сокращение смены, под которой есть активные записи, → ответ `warnings.affected_appointments`; UI предлагает мастер EMP-012.
- **Входные данные и проверки.** `employee_id` (работает в `branch_id`), `branch_id`, `chair_id` (кресло филиала, `is_bookable`), `start`, `end` (ISO с зоной; одни сутки филиала; 15 мин – 24 ч; шаг 5 мин); пересечение со сменой сотрудника в любом филиале → `422 BUSINESS_RULE_VIOLATION` `rule=SHIFT_OVERLAP` (`details.conflicting_shift_id`); смена в нерабочий день филиала допускается с `confirm_closed_day=true`.
- **Ошибки.** `422 BUSINESS_RULE_VIOLATION` `rule=SHIFT_OVERLAP`, `rule=CLOSED_DAY_CONFIRMATION_REQUIRED`, `409 VERSION_CONFLICT`.
- **Состояния UI.** *loading* — скелетон сетки; *empty* — «В филиале нет сотрудников с графиком» + «Создать шаблон»; конфликты подсвечиваются красной рамкой; real-time обновление сетки при изменениях других пользователей.
- **Аудит.** `work_shift.created`, `work_shift.updated`, `work_shift.deleted` (с `meta.affected_appointments`).
- **Связи.** EMP-007, EMP-012, CAL-006, CAL-027.
- **Критерии приёмки.**
  - Given у врача смена в «Центре» 09:00–14:00, When создаётся смена в «Севере» 13:00–17:00 того же дня, Then `422`, `rule="SHIFT_OVERLAP"`.
  - Given сгенерированная смена изменена вручную, When шаблон перегенерируется, Then изменённая смена не перезаписана.
  - Given смена удаляется, а на ней 2 записи, Then `200` с `warnings.affected_appointments` (2), записи помечены «вне графика».

#### EMP-010. Перерывы

- **История.** Как врач, я хочу отметить обеденный перерыв, чтобы на это время не записывали пациентов.
- **Приоритет:** Must · A. **Права:** `staff.schedule.manage` (D — own при `doctors_manage_own_schedule`). **Экраны:** SCR-1004, SCR-201 (контекстное меню «Перерыв»). **API:** `GET /breaks`, `POST /breaks`, `PATCH /breaks/{id}`, `DELETE /breaks/{id}`.
- **Сценарий.** Разовый перерыв: сотрудник, начало, конец, `reason` (`lunch`, `break`, `meeting`, `other` + текст). Повторяющийся перерыв задаётся в шаблоне графика (поле `breaks` дня в `pattern`, ПМД-14) и генерируется вместе со сменами.
- **Проверки.** Перерыв внутри смены сотрудника (иначе `code="break_outside_shift"`); 5 мин – 4 ч; не пересекается с другими перерывами сотрудника; при пересечении с активными записями — `warnings.affected_appointments` (перерыв сохраняется).
- **Ошибки.** `422 VALIDATION_ERROR` (`break_outside_shift`, `breaks_overlap`), `403 FORBIDDEN`.
- **Аудит.** `schedule_break.created|updated|deleted`.
- **Критерии приёмки.**
  - Given смена 09:00–18:00, When перерыв 13:00–14:00, Then `201`, в календаре штриховка, поиск окон (CAL-021) не предлагает 13:00.
  - Given перерыв 18:30–19:00 вне смены, Then `422 break_outside_shift`.
  - Given врач при `doctors_manage_own_schedule=false`, When создаёт себе перерыв, Then `403`.

#### EMP-011. Отсутствия: оформление и утверждение

- **История.** Как управляющий, я хочу оформить отпуск или больничный врача, а как врач — подать заявку на отгул, чтобы отсутствие учитывалось календарём и онлайн-записью.
- **Приоритет:** Must · A. **Права:** `staff.schedule.manage` (O org, M branch, A branch при `admins_manage_schedules`, D own при `doctors_manage_own_schedule`); утверждение — `staff.schedule.manage` со scope `branch` или `org` (не `own`). **Экран:** SCR-1005. **API:** `GET /absences`, `POST /absences`, `PATCH /absences/{id}`, `POST /absences/{id}/approve`, `POST /absences/{id}/cancel`.
- **Сценарий.**
  1. Ввод: сотрудник, тип (`vacation`, `sick_leave`, `day_off`, `training`, `other`), период (целые дни или интервал времени внутри дня), комментарий.
  2. Статус при создании: пользователем со scope `branch`/`org` — `approved`; врачом для себя (scope `own`) — `planned`, управляющим филиалов сотрудника приходит уведомление «Заявка на отсутствие».
  3. Если период пересекается с активными записями — ответ содержит `affected_appointments`, UI открывает SCR-1006 (EMP-012). Отсутствие сохранено в любом случае (EMP-BR-06).
  4. Утверждение `planned → approved` (фиксируются `approved_by`, `approved_at`); отклонение = отмена с причиной (`→ cancelled`, `cancel_reason`; поля — ПМД-24), уведомление автору.
  5. Изменение периода утверждённого отсутствия → снова проверка затронутых записей.
- **Входные данные и проверки.**

| Поле | Правило |
|---|---|
| `employee_id` | работающий сотрудник в scope |
| `type` | из списка; типы-подписи настраиваются в справочнике (SET-008), коды фиксированы |
| `period` | `start < end`; целые дни — `all_day=true`, `date_from`, `date_to` (переводятся в `[date_from 00:00, date_to+1 00:00)` по tz основного филиала сотрудника); длительность ≤ 366 дней; `start ≥ today − 30` |
| `comment` | ≤ 500; для `other` — обязателен |
| Пересечение | с другим `planned`/`approved` отсутствием сотрудника → `absences_overlap` |

- **Результат.** `201` объект с `status`, `affected_appointments[]` (id, начало, пациент — ФИО только при `patients.patient.read`, иначе «Пациент»), `affected_count`.
- **Ошибки.** `422 VALIDATION_ERROR` (`absences_overlap`, `comment_required`), `409 STATE_CONFLICT` (утверждение не `planned`), `403 FORBIDDEN` (врач утверждает своё).
- **Состояния UI.** Список: календарная лента отсутствий по сотрудникам на месяц + таблица; фильтр «Ожидают утверждения» со счётчиком; *empty* — «Отсутствий нет»; бейдж «N записей затронуто» у отсутствия с неразрешёнными записями.
- **Аудит.** `employee_absence.created`, `employee_absence.approved`, `employee_absence.cancelled`, `employee_absence.updated`.
- **Связи.** EMP-012, CAL-006, CAL-011, CAL-027, NOTIF (уведомления сотрудникам), M22 (вычитаются только `approved`).
- **Критерии приёмки.**
  - Given врач с `doctors_manage_own_schedule=true`, When создаёт себе `day_off`, Then статус `planned`, управляющему уведомление; онлайн-запись уже не предлагает эти слоты (консервативно учитываются `planned`).
  - Given врач, When `POST /absences/{id}/approve` своей заявки, Then `403`.
  - Given отпуск 10–20.01 и уже есть `approved` больничный 18–22.01, Then `422`, `code="absences_overlap"`.
  - Given отпуск пересекает 4 записи, When сохранение, Then `201`, `affected_count=4`, и открыт мастер разрешения.

#### EMP-012. Разрешение конфликтов отсутствия (смены) с записями

- **История.** Как администратор, я хочу сразу при оформлении отпуска врача решить судьбу каждой затронутой записи — передать другому врачу, перенести, отменить с уведомлением или оставить, — чтобы ни один пациент не пришёл впустую.
- **Приоритет:** Must · A. **Права:** `staff.schedule.manage` + `appointments.appointment.update` (перенос), `appointments.appointment.cancel` (отмена). **Экран:** SCR-1006. **API:** `GET /absences/{id}/affected-appointments`, `POST /absences/{id}/resolve` (пакет), отдельные действия — CAL-027.
- **Сценарий.**
  1. Мастер показывает затронутые записи (дата, время, пациент, услуга, статус подтверждения), сгруппированные по дням.
  2. Для каждой записи выбор: `reassign` (другому врачу в то же время — список врачей филиала с подходящей специализацией и свободным окном, CAL-021), `move` (другая дата/время к тому же или другому врачу — ближайшие 3 окна), `cancel` (причина `doctor_unavailable`, галочка «Уведомить пациента» по умолчанию включена, шаблон `appointment_cancelled_by_clinic`), `keep` (оставить «вне графика»), `task` (создать задачу администратору «Позвонить и перенести» — CRM, запись остаётся).
  3. «Применить» → `resolve` выполняет действия по одной записи, каждая в своей транзакции через публичные сервисы CAL с `Idempotency-Key` на запись; ответ — результат по каждой (`ok` / код ошибки).
  4. Неразрешённые записи остаются в фильтре «Вне графика» (CAL-025), счётчик — в шапке календаря и на дашборде администратора (DASH-004).
- **Входные данные и проверки.** `items[]`: `appointment_id` (из списка затронутых этого отсутствия), `action`, для `reassign` — `doctor_id`, для `move` — `start`, `doctor_id`, `chair_id`; для `cancel` — `notify_patient`; ≤ 200 элементов.
- **Результат.** `200` `{results: [{appointment_id, action, status: "ok"|"error", error_code, new_appointment_id}]}`; частичный успех допустим.
- **Ошибки (по элементам).** `APPOINTMENT_CONFLICT`, `STATE_CONFLICT`, `APPOINTMENT_HAS_PROCEDURES`, `FORBIDDEN`; общий ответ — `200`.
- **Состояния UI.** Прогресс «Обработано 3 из 7»; ошибки по строкам с кнопкой «Повторить»; *success* — «Все записи обработаны».
- **Аудит.** На каждую запись — аудит CAL (`appointment.updated`/`appointment.cancelled` с `meta.reason='employee_absence'`, `meta.absence_id`); итог — `employee_absence.resolved` (`meta.counts`).
- **Связи.** CAL-027, CAL-021, CAL-017, NOTIF, CRM (задачи), EMP-006, EMP-009.
- **Критерии приёмки.**
  - Given 4 затронутые записи, When 2 — `reassign`, 1 — `cancel` с уведомлением, 1 — `keep`, Then 2 записи у другого врача, 1 отменена и пациенту отправлено сообщение, 1 помечена «вне графика».
  - Given `reassign` на врача, у которого за это время появилась запись, Then по элементу `error_code="APPOINTMENT_CONFLICT"`, остальные выполнены.
  - Given повтор `resolve` с тем же `Idempotency-Key`, Then действия не дублируются.
  - Given пользователь без `appointments.appointment.cancel`, When выбирает `cancel`, Then по элементу `FORBIDDEN`.

#### EMP-013. Справочник специализаций

- **История.** Как владелец, я хочу использовать стандартные специализации и добавлять свои (например, «Детский ортодонт»), чтобы фильтровать врачей в календаре и онлайн-записи.
- **Приоритет:** Must · A. **Права:** чтение — все; изменение — `org.settings.update`. **Экран:** SCR-1317 (раздел «Специализации»). **API:** `GET /specializations`, `POST /specializations`, `PATCH /specializations/{id}`, `POST /specializations/{id}/archive`.
- **Правила.** Предзаполненные 8 системных (`therapist`, `surgeon`, `orthopedist`, `orthodontist`, `periodontist`, `pediatric`, `hygienist`, `implantologist`) с названиями ru/kk/en; системные можно переименовать (локально), но не архивировать. Пользовательские: `code` = `custom_<slug>`, `name` — `{"ru": обязательно, "kk", "en"}` 1–100, уникально (ru) среди неархивных. Архивированная пользовательская специализация остаётся у сотрудников (история, фильтры отчётов), но не предлагается для выбора.
- **Аудит.** `specialization.created|updated|archived`.
- **Критерии приёмки.**
  - Given системная специализация, When `archive`, Then `422 BUSINESS_RULE_VIOLATION` `rule=SYSTEM_OBJECT`.
  - Given `Accept-Language: kk`, Then `name_localized` на казахском, при отсутствии перевода — на `default_locale` организации (I18N-005).

#### EMP-014. Профиль врача для онлайн-записи

- **История.** Как владелец, я хочу показать в онлайн-записи фото, специализации и короткое описание врача, чтобы пациенту было проще выбрать.
- **Приоритет:** Should · A. **Права:** `staff.employee.manage`; сам врач — своё фото и `bio` (SET-001). **Экран:** SCR-1002 «Онлайн-запись». **API:** `PATCH /employees/{id}` (`online_booking_visible`, `bio`, `photo_file_id`).
- **Правила.** `bio` — i18n `{ru, kk, en}`, каждое ≤ 1 000 символов, без HTML (Markdown-подмножество: абзацы, жирный); фото — `image/jpeg|png|webp` ≤ 5 МБ, обрезка 1:1 на клиенте; `online_booking_visible=true` возможно только при `is_doctor`, наличии хотя бы одной смены в ближайшие 30 дней (иначе предупреждение, не блок) и `branches.online_booking_enabled` хотя бы в одном филиале врача.
- **Аудит.** `employee.updated`.
- **Критерии приёмки.**
  - Given `online_booking_visible=false`, Then публичный API онлайн-записи не возвращает врача.
  - Given `bio.kk` не заполнено и пациент выбрал казахский, Then показывается `bio` на `default_locale`.

#### EMP-015. Показатели сотрудника в карточке

- **История.** Как управляющий, я хочу в карточке врача видеть его выручку, загрузку, средний чек и конверсию планов за период, а врач — свои показатели.
- **Приоритет:** Should · A. **Права:** `reports.operational.read` (D — own); денежные метрики — `reports.financial.read` (O, M, B) или свои для врача (scope `own`). **Экран:** SCR-1002 «Показатели». **API:** `GET /employees/{id}/kpi?date_from=&date_to=`.
- **Содержание.** Метрики по определениям REP §6.3 ([04-finance-operations.md](04-finance-operations.md)): M02 (выручка по выполненным услугам), M08 (средний чек по `invoices.doctor_id`), M22, M23 (загрузка), M26 (неявки), M28 (конверсия планов), M34 (выручка на час); пациенты приняты — `Σ daily_doctor_metrics.patients_seen`; Δ к предыдущему периоду (REP-BR-05). Источник — `reporting.daily_doctor_metrics` (`doctor_id = employee.id`).
- **Критерии приёмки.**
  - Given врач открывает чужую карточку, Then вкладка «Показатели» скрыта, `GET /employees/{other}/kpi` → `403`.
  - Given смена 480 мин и записи на 360 мин (60 — неявка), Then M22 = 75,0 %, M23 = 62,5 %.

#### EMP-016. Сертификаты специалистов и напоминания о сроке

- **История.** Как владелец, я хочу знать заранее, что у врача истекает сертификат специалиста, чтобы клиника не нарушила лицензионные требования.
- **Приоритет:** Should · A (REG-связанное). **Права:** `staff.employee.manage`. **Экраны:** SCR-1002, SCR-1001 (фильтр «Истекает сертификат»). **API:** `PATCH /employees/{id}` (`license_info`), `GET /employees?license_expiring_days=60`.
- **Правила.** Задача `staff.license-reminders` ежедневно в 09:00 по `default_timezone`: при `license_info.expires_at − today ∈ {60, 30, 7, 0}` — уведомление владельцу и управляющим филиалов сотрудника и самому сотруднику (если есть членство). Скан сертификата — файл категории `employee_document` (ПМД-15), доступен только `staff.employee.manage`.
- **Критерии приёмки.**
  - Given `expires_at` через 30 дней, When ежедневная задача, Then владелец получает уведомление «Сертификат врача N истекает 06.01.2027»; повторно в тот же день — нет.
  - Given `expires_at` прошёл, Then в списке у врача красный бейдж «Сертификат истёк» (запись к врачу не блокируется — решение владельца).

#### EMP-017. Мой график (самообслуживание сотрудника)

- **История.** Как врач, я хочу видеть свой график на месяц вперёд во всех филиалах и подавать заявки на отгул, не обращаясь к администратору.
- **Приоритет:** Must · A. **Права:** `staff.schedule.read` (своё — всегда), заявки — EMP-011. **Экран:** SCR-1004 с фильтром «Мой график» (по умолчанию для D, S), SCR-104 (блок «Ближайшие смены»). **API:** `GET /shifts?employee_id=me`, `GET /absences?employee_id=me`.
- **Правила.** `employee_id=me` разрешается в `memberships.employee_id`; без связанной карточки — `422 BUSINESS_RULE_VIOLATION` `rule=NO_LINKED_EMPLOYEE` и подсказка «Попросите владельца связать вашу учётную запись с карточкой». Экспорт своего графика в календарь телефона — iCal-ссылка (Could · B, ПМД-16).
- **Критерии приёмки.**
  - Given врач работает в «Центре» и «Севере», When открывает «Мой график», Then видит смены обоих филиалов, даже если текущий выбран «Центр».
  - Given пользователь без связанной карточки, When `GET /shifts?employee_id=me`, Then `422`, `rule="NO_LINKED_EMPLOYEE"`.

### 6.4. Зарплата (этап B) — см. 04-finance-operations §8

Требования к зарплате (EMP-BR-101…110, EMP-101…111) ведутся в одном месте — [04-finance-operations.md §8](04-finance-operations.md). Здесь их нет, чтобы не было двух версий. Блок EMP-101… зарезервирован под зарплату (нумерация — открытый вопрос 1 в §12 этого файла). Функция тарифа — `payroll` (Professional+, SUB §3.2). API — [api/04-finance-operations.md §8](../../05-architecture/api/04-finance-operations.md).

## 7. SET — Настройки (профиль пользователя, организация, политики, справочники, импорт и экспорт)

**Назначение.** Единые правила хранения и изменения настроек трёх уровней — пользователь (`users`, `memberships.ui_preferences`, `notification_preferences`), организация (`organizations.settings`, Zod-схема `OrganizationSettings`) и филиал (`branches.*`, BR) — и экраны раздела «Настройки» (screen-map §16), не принадлежащие другим модулям: профиль, политики клиники, политика безопасности, справочники, импорт и экспорт данных. Экраны модулей (прайс — SVC, каналы и шаблоны сообщений — NOTIF, финансы — FIN, шаблоны документов — DOC, онлайн-запись — BOOK, роли — RBAC, подписка — SUB) описаны в своих PRD; здесь — только общие правила для них.

**Пользователи.** Все (свой профиль, интерфейс, уведомления); владелец и управляющий (`org.settings.update`); бухгалтер (финансовые настройки — FIN); владелец (`org.import.run`, `org.export.full`).

**Бизнес-цель.** Клиника настраивает систему под себя без поддержки за ≤ 30 минут в мастере онбординга (TEN-003) и далее меняет политики без разработчиков; каждое изменение настроек видно в аудите. У Dentist Plus настройки разбросаны по ~30 разделам [подтверждено, research/raw-dentist-plus.md §15]; у OdontoFlow — минимальные [подтверждено, research/raw-odontoflow-app.md §8]; наша цель — один раздел «Настройки» с поиском и понятными умолчаниями.

### 7.1. Бизнес-правила SET

- **SET-BR-01. Уровни и приоритет.** Значение для пользователя вычисляется как: настройка пользователя (если допускается) → настройка филиала (если ключ переопределяется на уровне филиала, см. таблицу SET-007) → настройка организации → значение по умолчанию схемы. Настройки безопасности пользователь ослабить не может.
- **SET-BR-02. Схема и валидация.** `organizations.settings` валидируется Zod-схемой `OrganizationSettings` (пакет `@tisi/contracts`) на запись и на чтение (неизвестные ключи при чтении отбрасываются, недостающие — заполняются умолчаниями). Новые ключи добавляются только обратно совместимо с умолчанием.
- **SET-BR-03. Частичное изменение.** `PATCH /settings/organization` принимает частичный объект (JSON Merge Patch, RFC 7396) с `If-Match`; массивы заменяются целиком. Изменение одной группы не затирает другие.
- **SET-BR-04. Немедленное действие.** Изменение настроек, влияющих на права (RBAC-010 п.3), публикует `rbac.changed` для всех членств организации; прочие — событие `settings.changed` (WS), SPA перечитывает `GET /auth/me` / `GET /settings/organization` ≤ 5 с.
- **SET-BR-05. Аудит.** Каждое изменение настроек организации/филиала — `org.settings_updated` с `changes` по ключам (секреты интеграций — только факт изменения, без значений; SEC-092).
- **SET-BR-06. Права.** Чтение настроек организации — `org.settings.read` (все роли; секреты и реквизиты банковских счетов — только `org.settings.update`); изменение — `org.settings.update` (O, M); группы модулей — их права (`finance.settings.manage`, `booking.settings.manage`, `comms.template.manage`, `documents.template.manage`, `medical.template.manage`).

### 7.2. Требования SET

#### SET-001. Мой профиль

- **История.** Как любой пользователь, я хочу изменить своё имя, фото, телефон и язык интерфейса, чтобы коллеги видели актуальные данные, а интерфейс был на моём языке.
- **Приоритет:** Must · A. **Права:** аутентифицированный пользователь (свой профиль). **Экраны:** SCR-1301, SCR-1504. **API:** `GET /auth/me`, `PATCH /me/profile`.
- **Сценарий.** 1) Открытие «Мой профиль». 2) Изменение полей. 3) «Сохранить» → `PATCH` → данные применяются во всех организациях пользователя (профиль глобален, `users`). 4) Смена языка применяется сразу без перезагрузки (I18N-002). 5) Фото: загрузка через `POST /files/upload-url` (категория `avatar`) → `avatar_file_id`.
- **Входные данные и проверки.**

| Поле | Правило |
|---|---|
| `first_name`, `last_name` | обязательно, 1–100, символы как EMP-002 |
| `middle_name` | ≤ 100 |
| `phone` | E.164; изменение не требует подтверждения (не используется для входа) |
| `locale` | `ru` / `kk` / `en` |
| `avatar_file_id` | файл пользователя, `image/*`, ≤ 5 МБ, статус `ready` |

Email и пароль меняются в «Безопасности» (AUTH-013, AUTH-014). Если пользователь связан с карточкой сотрудника — ФИО и фото синхронизируются в `employees` всех его организаций, где `employees` связана (запрос подтверждения «Обновить также карточку сотрудника в клинике X?»), `bio` врача — в SCR-1002 (EMP-014).
- **Результат.** `200` профиль, `version`.
- **Ошибки.** `422 VALIDATION_ERROR`, `409 VERSION_CONFLICT`.
- **Состояния UI.** Форма; *success* — тост «Профиль сохранён»; *error* — общий.
- **Аудит.** `auth_events`: `profile_updated` (ПМД-05); в аудит организаций — `employee.updated` при синхронизации карточки.
- **Связи.** AUTH-011, AUTH-013, AUTH-014, I18N-002, EMP-014.
- **Критерии приёмки.**
  - Given пользователь меняет `locale` на `kk`, When сохранение, Then интерфейс сразу на казахском, письма системы далее — на казахском.
  - Given `phone="8701..."` без `+7`, Then `422`, `code="invalid_phone"` с подсказкой формата.
  - Given пользователь — врач в двух клиниках, When меняет фамилию и подтверждает синхронизацию только для клиники A, Then карточка в B не изменилась.

#### SET-002. Безопасность учётной записи (экран)

- **История.** Как пользователь, я хочу на одной странице видеть состояние защиты своей учётной записи и управлять паролем, 2FA и сессиями.
- **Приоритет:** Must · A. **Права:** свой аккаунт. **Экран:** SCR-1302. **API:** см. AUTH-006, AUTH-007, AUTH-013, AUTH-014, AUTH-015, AUTH-016, AUTH-020.
- **Содержание.** Блоки: «Пароль» (дата последней смены `password_changed_at`, «Сменить»); «Двухфакторная аутентификация» (статус, дата подключения, оставшиеся коды восстановления «7 из 10», «Перевыпустить», «Отключить» — недоступно, если 2FA обязательна по роли, с пояснением); «Активные сессии» (AUTH-015); «История входов» (AUTH-020, 90 дней); «Email» (текущий, ожидающий подтверждения новый).
- **Состояния UI.** Бейдж «Защита: высокая / средняя / низкая» (2FA + пароль сменён < 365 дней = высокая; без 2FA = средняя; без 2FA и привилегированная роль в льготном периоде = низкая, с таймером до конца льготного периода).
- **Критерии приёмки.**
  - Given 2FA обязательна для роли `owner`, When владелец открывает «Безопасность», Then кнопка «Отключить 2FA» недоступна с подсказкой «Обязательно для вашей роли».
  - Given осталось 2 кода восстановления, Then предупреждение «Перевыпустите коды».

#### SET-003. Персональные настройки интерфейса

- **История.** Как администратор, я хочу один раз выбрать стартовый экран, тему, плотность и вид календаря, чтобы они сохранялись на всех моих устройствах.
- **Приоритет:** Should · A. **Права:** свой аккаунт. **Экраны:** SCR-1301, SCR-1504. **API:** `PATCH /me/preferences`.
- **Правила.** Хранятся в `memberships.ui_preferences` (на организацию; ПМД-18 = предложение screen-map §23 и FE-P1): `start_screen` (одно из разрешённых ролям пользователя: `dashboard`, `calendar_day`, `calendar_week`, `patients`, `tasks`; недоступный по правам экран игнорируется и используется матрица screen-map §21), `theme` (`system`/`light`/`dark`), `density` (`comfortable`/`compact`), `calendar` (`resource`: `doctors`/`chairs`, `step`, `columns_hidden[]`), `dashboard_variant`. Размер объекта ≤ 16 КБ. Без ПДн.
- **Критерии приёмки.**
  - Given администратор выбрал стартовый экран «Календарь — неделя», When входит с другого устройства, Then открывается неделя календаря (AUTH-003 п.7).
  - Given `start_screen="dashboard"`, а у пользователя нет права ни на один дашборд, Then открывается стартовый экран роли по матрице.
  - Given объект `ui_preferences` > 16 КБ, Then `422`, `code="too_large"`.

#### SET-004. Политики доступа клиники

- **История.** Как владелец, я хочу переключателями определить, видят ли врачи всех пациентов, видят ли администраторы рентгеновские снимки, кто правит графики, — без настройки прав по каждому человеку.
- **Приоритет:** Must · A. **Права:** `org.settings.update` (O; M — только чтение группы `access`, ПМД-19). **Экран:** SCR-1305 (вкладка «Доступ»). **API:** `GET /settings/organization`, `PATCH /settings/organization` (группа ключей без префикса — как в user-roles).
- **Ключи.**

| Ключ | По умолчанию | Действие (RBAC-010 п.3) |
|---|---|---|
| `doctors_see_all_patients` | `false` | `patients.patient.read` врача `own → org` |
| `hide_other_doctors_patients` | `false` | Врач видит чужие записи в календаре как «Занято» (SEC-024, CAL-026) |
| `admins_see_xray` | `true` | `false` — администратор не видит файлы категорий `opg`, `periapical`, `cbct` |
| `admins_manage_schedules` | `false` | Администратор получает `staff.schedule.manage` со scope `branch` (EMP-BR-07) |
| `doctors_manage_own_schedule` | `true` | Врач создаёт свои отсутствия (`planned`) и перерывы (EMP-011, EMP-010) |
| `doctors_create_invoices` | `false` | Врач создаёт и проводит счета по своим услугам (FIN-BR-12) |

- **Сценарий.** Переключатель → диалог с последствием («Все врачи увидят карточки всех пациентов клиники, включая медкарты. Изменение записывается в журнал») → `PATCH` → `rbac.changed`.
- **Ошибки.** `403 FORBIDDEN` (управляющий), `409 VERSION_CONFLICT`.
- **Аудит.** `org.settings_updated` (`changes.doctors_see_all_patients`), плюс `rbac.role_changed` не пишется (роли не менялись).
- **Критерии приёмки.**
  - Given `doctors_see_all_patients` включено, When врач запрашивает `GET /patients/{id}` пациента без записей к нему, Then `200` (≤ 5 с после изменения).
  - Given управляющий, When `PATCH` с `doctors_see_all_patients`, Then `403`, `required_permission="org.settings.update"`, `details.group="access"`.
  - Given выключено `admins_see_xray`, When администратор запрашивает `download-url` снимка OPG, Then `404`.

#### SET-005. Политики пациентов и клинических данных

- **История.** Как владелец, я хочу задать обязательные поля карточки пациента, порядок нумерации карт и правила подписи медзаписей и планов, чтобы документация была единообразной.
- **Приоритет:** Must · A. **Права:** `org.settings.update` (O, M). **Экран:** SCR-1305 (вкладки «Пациенты», «Медицина», «Документы»). **API:** `PATCH /settings/organization`.
- **Ключи.** Определены в PRD модулей; здесь — экран и общие правила: `patients.required_fields`, `patients.card_number_mode` (02-scheduling-patients §0.4); `dental_chart.undo_window_seconds`, `dental_chart.hidden_conditions[]`, `medical_records.autolock_after_hours`, `treatment_plans.require_signature_on_accept`, `treatment_plans.block_unaccepted_items`, `documents.required_before_treatment[]`, `documents.consent_required_for_category_ids[]`, `documents.enforce_required`, `documents.clinic_signer_employee_ids[]` (03-clinical, «Предложения к модели данных»).
- **Правила.** Обязательность поля применяется только к новым/изменяемым карточкам (существующие без поля не блокируются, а помечаются «Неполные данные» в списке); `last_name`, `first_name`, `phone` или `iin` — минимум, отключить нельзя (`code="required_minimum"`). Формат номера карты меняется только до создания первой карточки, далее — только префикс (`code="card_format_locked"`).
- **Аудит.** `org.settings_updated`.
- **Критерии приёмки.**
  - Given `patients.required_fields` включает `birth_date`, When администратор создаёт пациента без даты рождения, Then `422 VALIDATION_ERROR` `field=birth_date`, `code=required`.
  - Given попытка убрать `last_name` из обязательных, Then `422`, `code="required_minimum"`.

#### SET-006. Политика безопасности организации

- **История.** Как владелец, я хочу потребовать 2FA от всех врачей и администраторов и уменьшить время до автоблокировки экрана, чтобы снизить риск утечки.
- **Приоритет:** Must · A. **Права:** `org.settings.update` (только O, ПМД-19) + reauth (AUTH-017). **Экран:** SCR-1305 (вкладка «Безопасность»). **API:** `PATCH /settings/organization` (группа `security`).
- **Ключи.**

| Ключ | По умолчанию | Допустимо | Ссылка |
|---|---|---|---|
| `security.mfa_required_roles` | `["owner","manager","accountant"]` (базовые, AUTH-BR-08) | надмножество базовых; коды ролей организации | AUTH-008, SEC-009 |
| `security.mfa_grace_days` | 7 | 0–7 | AUTH-008 |
| `security.idle_lock_minutes` | 120 | 15–720 | AUTH-021 |
| `security.session_max_days` | 90 | 1–90 | AUTH-009 (уменьшает абсолютный предел сессии) |
| `security.allowed_ip_ranges` | `[]` (без ограничения) | ≤ 20 CIDR; Could · C | ПМД-20 |

- **Правила.** Ослабить ниже базовой политики нельзя (`code="below_baseline"`). Расширение `mfa_required_roles` запускает льготный период для затронутых пользователей (AUTH-008) и письмо им; членам без 2FA показывается баннер с обратным отсчётом. Применение `allowed_ip_ranges` не должно блокировать текущего владельца: сервер отклоняет набор, не содержащий IP текущего запроса (`code="would_lock_out_self"`).
- **Аудит.** `security.policy_changed` (`changes`).
- **Критерии приёмки.**
  - Given `mfa_required_roles=["doctor"]` без `owner`, Then `422`, `code="below_baseline"`.
  - Given добавлена роль `doctor`, Then врачи без 2FA получают письмо и льготный период `mfa_grace_days`; после него — `403 MFA_ENROLLMENT_REQUIRED` до подключения.
  - Given `idle_lock_minutes=15`, Then через 16 мин бездействия экран блокируется (AUTH-021).

#### SET-007. Настройки модулей и реестр ключей

- **История.** Как владелец, я хочу на понятных экранах менять параметры календаря, финансов, сообщений и документов и видеть, какие из них можно переопределить для филиала.
- **Приоритет:** Must · A. **Права:** по группе (SET-BR-06). **Экраны:** SCR-1305 (вкладка «Календарь»), SCR-1315 (финансы), SCR-1311/1313 (сообщения), SCR-1310 (онлайн-запись), SCR-1102 (переопределения филиала). **API:** `GET /settings/organization`, `PATCH /settings/organization`, `GET /settings/schema` (описание ключей: тип, умолчание, диапазон, группа, право, переопределяемость), `PATCH /branches/{id}` (`settings_overrides`, ПМД-21).
- **Реестр групп ключей (определения — в PRD модулей).**

| Группа | Где определены | Право на изменение | Переопределение на филиал |
|---|---|---|---|
| `calendar.*` | 02-scheduling-patients §0.4 | `org.settings.update` | `slot_step_minutes`, `past_edit_hours`, `color_mode` |
| `waitlist.*`, `booking.*` | 02-scheduling-patients §0.4, BOOK | `org.settings.update` / `booking.settings.manage` | `booking.*` — да (у филиала свои часы, услуги) |
| `messaging.*` | 02-scheduling-patients §0.4, integrations §6 | `comms.automation.manage` | `send_window` |
| финансы (`refund_approval_threshold`, `discount_limits`, `finance.*`) | 04-finance-operations FIN-BR-12 | `finance.settings.manage` | `finance.require_shift_for_cashless`, `finance.cash_rounding` |
| клинические (`dental_chart.*`, `medical_records.*`, `treatment_plans.*`, `documents.*`) | 03-clinical | `org.settings.update` | нет |
| `access` (без префикса) | SET-004 | `org.settings.update` (O) | нет |
| `security.*` | SET-006 | `org.settings.update` (O) + reauth | нет |
| `locale.*` (`date_format`, `week_start`, `name_order`) | I18N-003 | `org.settings.update` | нет |

- **Правила.** Каждая настройка в UI — с подсказкой «i» (что изменится), значением по умолчанию и ссылкой «Сбросить к умолчанию»; поиск по всем настройкам (строка поиска на SCR-1304/1305). Переопределение филиала хранится только для ключей, разрешённых схемой (`code="override_not_allowed"`).
- **Аудит.** `org.settings_updated`; для филиала — `branch.updated` (`changes.settings_overrides`).
- **Критерии приёмки.**
  - Given `calendar.slot_step_minutes=15` в организации и `10` в филиале «Север», When открывается календарь «Севера», Then шаг 10 мин; в «Центре» — 15.
  - Given попытка переопределить `security.idle_lock_minutes` на филиале, Then `422`, `code="override_not_allowed"`.
  - Given `PATCH` только `calendar.show_cancelled`, Then остальные ключи не изменились (SET-BR-03).

#### SET-008. Справочники организации

- **История.** Как управляющий, я хочу настроить списки источников пациентов, причин отмены, причин отказа от лечения, тегов и подписей типов отсутствий, чтобы аналитика была в наших терминах.
- **Приоритет:** Must · A. **Права:** `org.settings.update`. **Экран:** SCR-1317. **API:** `GET /dictionaries/{type}`, `POST /dictionaries/{type}`, `PATCH /dictionaries/{type}/{id}`, `POST /dictionaries/{type}/{id}/archive`, `POST /dictionaries/{type}/reorder`.
- **Правила.** `type` ∈ `patient_sources`, `cancel_reasons`, `refusal_reasons`, `patient_tags`, `absence_types` (только подписи к фиксированным кодам), `specializations` (EMP-013); элемент: `name` i18n (ru обязателен, 1–100), `color` (теги), `sort`, `is_system` (системные элементы — переименовать можно, архивировать нельзя: например, причина отмены `doctor_unavailable`, источник `online_booking`); уникальность `name.ru` среди неархивных элементов типа; архив не удаляет значения у существующих объектов. Предзаполнение при создании организации (TEN-001). Таблицы — DMP-SP (02-scheduling-patients) и ПМД-22 (единая таблица `dictionary_items` для типов без своей таблицы).
- **Ошибки.** `422 VALIDATION_ERROR` (`name_taken`), `422 BUSINESS_RULE_VIOLATION` `rule=SYSTEM_OBJECT`.
- **Аудит.** `dictionary_item.created|updated|archived`.
- **Критерии приёмки.**
  - Given источник «Instagram» в архиве, Then его нельзя выбрать в новой карточке, но в отчёте REP-016 за прошлые периоды он есть.
  - Given системная причина `doctor_unavailable`, When `archive`, Then `422 SYSTEM_OBJECT`.

#### SET-009. Мои уведомления

- **История.** Как врач, я хочу выбрать, о чём и куда меня уведомлять (в приложении, email, push), чтобы не пропускать важное и не получать лишнего.
- **Приоритет:** Must · A. **Права:** свой аккаунт в организации. **Экран:** SCR-1303. **API:** `GET /me/notification-preferences`, `PUT /me/notification-preferences`.
- **Правила.** Матрица «тип × канал» по `notification_preferences` (`in_app`, `email`, `push`); типы, доступные роли пользователя, — из каталога NOTIF (например `appointment.created_for_me`, `absence.approval_requested`, `refund.approval_requested`, `task.assigned`, `subscription.past_due`); обязательные типы (безопасность учётной записи, `subscription.past_due` для владельца) не отключаются в канале `email` (`code="mandatory_notification"`). Тихие часы (`quiet_hours`, ПМД-23) подавляют push и email кроме обязательных.
- **Критерии приёмки.**
  - Given врач выключил email для `appointment.created_for_me`, Then письма не приходят, in-app — приходят.
  - Given владелец пытается выключить email для `subscription.past_due`, Then `422`, `code="mandatory_notification"`.

#### SET-010. Импорт данных: загрузка и сопоставление

- **История.** Как владелец клиники, переходящей из Excel или Dentist Plus, я хочу загрузить файл пациентов, услуг, будущих записей или балансов и сопоставить столбцы, чтобы перенести данные без программиста.
- **Приоритет:** Must · A. **Права:** `org.import.run` (O, M). **Экраны:** SCR-1318, SCR-009 `import`. **API:** `POST /imports` (`type`, `source_system`, `file_id`), `GET /imports/{id}`, `PATCH /imports/{id}/mapping`, `GET /imports/templates/{type}` (XLSX-шаблон).
- **Сценарий.**
  1. Выбор типа (`patients`, `services`, `appointments`, `balances`) и источника (`excel`, `dentist_plus`, `ident`, `other`); «Скачать шаблон» — XLSX с колонками и примером на языке пользователя.
  2. Загрузка файла (`.xlsx`, `.xls`, `.csv` в UTF-8/Windows-1251 с автоопределением; ≤ 20 МБ; ≤ 100 000 строк) → `data_imports(status='uploaded')`.
  3. Автосопоставление столбцов по заголовкам (словарь синонимов ru/kk/en и профили источников: для `dentist_plus` — известные заголовки выгрузки) → экран сопоставления: столбец файла → поле Tisi, предпросмотр 20 строк; обязательные поля подсвечены.
  4. Для значений-справочников (источник, пол, филиал, врач) — таблица сопоставления значений («Инстаграм» → источник «Instagram»; неизвестные — «создать» / «пропустить» / «сопоставить»).
- **Проверки.** Тип файла по сигнатуре; обязательные поля типа сопоставлены (`patients`: `last_name`+`first_name` или `full_name`, и `phone` или `iin`/`card_number`); один столбец → одно поле; один импорт в статусе `validated`/`importing` на организацию одновременно (`IMPORT_IN_PROGRESS`).
- **Ошибки.** `422 VALIDATION_ERROR` (`unsupported_file`, `too_many_rows`, `required_field_unmapped`), `409 STATE_CONFLICT` `rule=IMPORT_IN_PROGRESS`.
- **Аудит.** `import.uploaded`, `import.mapping_saved`.
- **Критерии приёмки.**
  - Given CSV в Windows-1251 с заголовком «Фамилия», Then кодировка определена, столбец сопоставлен с `last_name`.
  - Given не сопоставлен `phone` и `iin`, When «Далее», Then `422`, `code="required_field_unmapped"`.

#### SET-011. Импорт данных: проверка и выполнение

- **История.** Как владелец, я хочу до импорта увидеть, сколько строк загрузится, где ошибки и дубли, и импортировать только корректное.
- **Приоритет:** Must · A. **Права:** `org.import.run`. **Экран:** SCR-1318. **API:** `POST /imports/{id}/validate`, `POST /imports/{id}/run`, `GET /imports/{id}/errors-file`.
- **Сценарий.**
  1. `validate` (фоновая задача): построчная проверка по правилам модулей (PAT — формат телефона/ИИН, дубликаты по `iin_hash`, телефону+ФИО и внутри файла; SVC — цены ≥ 0, коды уникальны; CAL — врач, филиал, кресло существуют, пересечения; FIN — балансы только числом с 2 знаками) → `status='validated'`, `stats` (`total`, `valid`, `errors`, `duplicates`, `warnings`), файл ошибок XLSX (исходная строка + столбец «Ошибка»).
  2. Режим дублей: `skip` (по умолчанию), `update_empty` (заполнить пустые поля существующей карточки), `create` (создать новую с пометкой «возможный дубль»).
  3. `run` → `importing` → пакетами по 500 строк, каждая строка с `meta.import_id` (DMP-21); прогресс по WS; итог `completed` (или `failed` с сохранением уже импортированного и возможностью отката).
  4. Импорт `balances` создаёт технические документы начальных остатков (DMP-FO-08), не входящие в выручку (REP-BR-06).
- **Проверки.** `run` только из `validated`; если с момента проверки прошло > 24 ч — повторная проверка обязательна (`code="validation_stale"`). Лимиты тарифа (SUB-011 хранилище, SUB-009 не применяется к импорту записей прошлых дат).
- **Ошибки.** `409 STATE_CONFLICT`, `422 BUSINESS_RULE_VIOLATION` `rule=VALIDATION_STALE`.
- **Состояния UI.** Шаги «Загрузка → Сопоставление → Проверка → Импорт → Готово»; прогресс-бар с числом строк; *success* — «Импортировано 4 812 пациентов, пропущено 37 дублей, 12 строк с ошибками (скачать)».
- **Аудит.** `import.validated`, `import.completed` (`stats`), `import.failed`.
- **Связи.** TEN-007, PAT (дубли), DMP-21, DMP-FO-08.
- **Критерии приёмки.**
  - Given 1 000 строк, из них 10 с неверным телефоном и 5 дублей существующих по ИИН, When `validate`, Then `valid=985`, `errors=10`, `duplicates=5`, файл ошибок содержит 10 строк.
  - Given режим `skip`, When `run`, Then создано 985 карточек, у каждой `meta.import_id`.
  - Given проверка была 2 дня назад, When `run`, Then `422 VALIDATION_STALE`.

#### SET-012. Откат импорта

- **История.** Как владелец, я хочу отменить неудачный импорт целиком, если сопоставил столбцы неправильно.
- **Приоритет:** Must · A. **Права:** `org.import.run` + reauth. **Экран:** SCR-1318 (история импортов). **API:** `POST /imports/{id}/rollback`, `GET /imports` (история).
- **Правила.** Откат доступен 30 дней после `completed`; удаляет (для пациентов — физически, т.к. не было медицинских действий; иначе — блок) объекты с `meta.import_id`, если с ними не связано ничего созданного после импорта: записи, медзаписи, счета, оплаты, файлы. Если связанные объекты есть — откат частичный: такие объекты остаются, в отчёте перечислены (`rolled_back` с `stats.kept`). Импорт `balances` откатывается сторно-документами.
- **Ошибки.** `409 STATE_CONFLICT` (не `completed`/`failed`), `422 BUSINESS_RULE_VIOLATION` `rule=ROLLBACK_WINDOW_EXPIRED`.
- **Аудит.** `import.rolled_back` (`stats`).
- **Критерии приёмки.**
  - Given импорт 985 пациентов, к 3 из них уже созданы записи, When `rollback`, Then удалены 982, оставлены 3, отчёт перечисляет их.
  - Given импорт 40-дневной давности, Then `422 ROLLBACK_WINDOW_EXPIRED`.

#### SET-013. Экспорт данных по разделам

- **История.** Как владелец, я хочу выгрузить список пациентов или финансовые операции в Excel для своей отчётности, не выгружая весь архив.
- **Приоритет:** Must · A. **Права:** `patients` — `patients.patient.export` (O, M); `finance` — `reports.export` + `reports.financial.read`; `full` — `org.export.full` (TEN-011). **Экран:** SCR-1319. **API:** `POST /data-exports` (`scope`, `format`, `filters`), `GET /data-exports`, `GET /data-exports/{id}`, `POST /data-exports/{id}/download-url` (TEN-011).
- **Правила.** `scope` ∈ `patients` (контакты, источник, баланс, даты визитов — без медданных), `finance` (счета, оплаты, возвраты за период ≤ 366 дней), `full` (TEN-011), `patient_single` (PAT — выгрузка по запросу субъекта); `format` — `xlsx` (разделы) или `zip_json_csv` (`full`). Выполнение — фоновая задача; файл защищён паролем, показываемым один раз (`password_protected=true`, по умолчанию для `patients`/`full`); ссылка действует 24 ч (`expires_at`); статусы — ПМД-08. Лимит — 10 экспортов разделов в сутки на организацию, `full` — 1 в сутки (api-specification §1.10). В режиме поддержки экспорт запрещён (AUD-007).
- **Ошибки.** `403 FORBIDDEN`, `429 RATE_LIMITED`, `403 SUPPORT_SESSION_RESTRICTED` (AUD-007).
- **Аудит.** `export.requested` (`scope`, `filters`, число строк), `export.downloaded` (каждое скачивание).
- **Критерии приёмки.**
  - Given управляющий, When экспорт `patients`, Then файл без полей медкарты, ИИН — маской `••••••••1234` (полный ИИН в разделах не выгружается, только в `full`), аудит `export.requested`.
  - Given администратор без `patients.patient.export`, Then `403`.
  - Given ссылка выдана 25 ч назад, When скачивание, Then `404`, статус экспорта `expired`.

---

## 8. DASH — Дашборды по ролям

**Назначение.** Стартовые экраны с ключевыми цифрами и списками «что требует внимания сейчас» для каждой роли (master-prompt §6.3). Дашборд не вводит своих определений: каждая метрика — код M01…M38 из единого словаря REP §6.3 ([04-finance-operations.md](04-finance-operations.md)) или явно определённый здесь оперативный показатель (D-xx) с формулой и источником.

**Пользователи.** Владелец (SCR-101, часто с телефона), управляющий (SCR-102), администратор (SCR-103), врач (SCR-104), ассистент (SCR-106), бухгалтер (SCR-105), сравнение филиалов (SCR-108).

**Бизнес-цель.** Владелец за ≤ 10 секунд после входа видит, сколько заработано и где проблема; администратор начинает день с одного экрана без перехода в 5 разделов. OdontoFlow показывает на главной лишь счётчики записей [подтверждено, research/raw-odontoflow-app.md §3]; Dentist Plus — виджеты без разграничения по ролям [подтверждено, research/raw-dentist-plus.md §2].

### 8.1. Бизнес-правила DASH

- **DASH-BR-01. Источники.** Периодные метрики (за дни, недели, месяцы) — только из агрегатов `reporting.daily_branch_metrics`, `reporting.daily_doctor_metrics`, `reporting.receivables_aging`, `reporting.treatment_plan_funnel` и агрегатов DMP-FO-17; оперативные показатели «сейчас/сегодня» — из OLTP-таблиц (`appointments`, `invoices`, `cash_shifts`, `booking_requests`, `leads`, `tasks`) запросами с индексами по `(organization_id, branch_id, period)`. Детализация (клик по плитке) открывает отчёт REP или список с теми же фильтрами.
- **DASH-BR-02. Свежесть.** В шапке — «Данные на ЧЧ:ММ» (время последнего обновления агрегата, REP-BR-02, задержка ≤ 5 мин); оперативные блоки обновляются по WS-событиям (`appointment.*`, `booking_request.created`, `payment.completed`) и опросом раз в 60 с при неактивном сокете.
- **DASH-BR-03. Период и сравнение.** Пресеты: сегодня, вчера, неделя, месяц (по умолчанию для владельца — «месяц с начала»), квартал, год, произвольный; Δ — к предыдущему периоду той же длины (для «месяц с начала» — к тем же дням прошлого месяца) и к тому же периоду прошлого года (REP-BR-05). Даты — в часовом поясе филиала; для нескольких филиалов — каждый в своём (REP-BR-01).
- **DASH-BR-04. Scope.** Цифры фильтруются scope права (REP-BR-04): управляющий с `branch` — только филиалы членства, «Все филиалы» = объединение его филиалов; врач — только свои строки (без итогов клиники). Денежные плитки показываются только при `reports.financial.read` (иначе плитка скрыта, не «0»).
- **DASH-BR-05. Округление и подписи.** REP-BR-08; у каждой цифры — «i» с формулой и источником; деление на 0 — «—».
- **DASH-BR-06. Производительность.** `GET /dashboard/*` p95 ≤ 800 мс при 10 филиалах и 3 годах данных (NFR); ответ кэшируется в Redis на 60 с по ключу (организация, членство-scope, параметры); инвалидация оперативных блоков — событиями.
- **DASH-BR-07. Выбор варианта.** Вариант по умолчанию — по первой роли пользователя (screen-map §21) или `ui_preferences.dashboard_variant` (SET-003); при нескольких ролях — переключатель вариантов, доступны только варианты, на которые есть права.

### 8.2. Требования DASH

#### DASH-001. Каркас дашборда: вариант, период, филиалы, плитки

- **История.** Как пользователь с несколькими ролями, я хочу переключать вариант дашборда, период и филиалы, и чтобы выбор запоминался.
- **Приоритет:** Must · A. **Права:** по варианту (DASH-002…009). **Экран:** `/dashboard` (SCR-101…107). **API:** `GET /dashboard/{variant}`.
- **Сценарий.** 1) Открытие `/dashboard` → вариант по DASH-BR-07. 2) Фильтры: период (DASH-BR-03), филиалы (мультивыбор из доступных; по умолчанию — текущий филиал для A/D/S, «Все» для O/M/B). 3) Плитка: значение, Δ % к сравнению (зелёный/красный по смыслу метрики: рост неявок — красный), спарклайн по дням. 4) Клик → отчёт/список (DASH-BR-01).
- **Входные данные и проверки.** `date_from`, `date_to` (`YYYY-MM-DD`, ≤ 366 дней, `date_from ≤ date_to`), `branch_ids` (в scope; иначе `403 FORBIDDEN` с `details.scope="branch"`), `compare` ∈ `previous_period`, `previous_year`, `none`.
- **Результат.** `{ period, compare_period, data_as_of, tiles: [{code, value, compare_value, delta_percent, unit, sparkline: [...]}], blocks: {...} }`.
- **Ошибки.** `422 VALIDATION_ERROR` (`period_too_long`, `invalid_range`), `403 FORBIDDEN`.
- **Состояния UI.** *loading* — скелетоны плиток (не блокируют друг друга, блоки грузятся параллельно); *empty* (новая организация без данных) — плитки «0» и чек-лист онбординга «Создайте первую запись», «Добавьте прайс» (TEN-003); *error* блока — сообщение в блоке с «Повторить», остальные блоки работают; *stale* (агрегат старше 30 мин) — жёлтая метка «Данные обновляются».
- **Аудит.** Не пишется (агрегаты без ПДн); блоки со списками пациентов — без записи «просмотр» (медданные не показываются).
- **Связи.** REP §6.3, SET-003, SCR-101…108.
- **Критерии приёмки.**
  - Given владелец и управляющий одновременно (2 роли), When открывает `/dashboard`, Then вариант владельца и переключатель «Владелец/Управляющий».
  - Given `date_from=2026-01-01`, `date_to=2027-06-01`, Then `422`, `code="period_too_long"`.
  - Given управляющий филиала «Центр» передаёт `branch_ids=[Север]`, Then `403 FORBIDDEN`.
  - Given агрегат выручки не обновлялся 40 мин, Then на плитке метка «Данные обновляются», значение показано.

#### DASH-002. Дашборд владельца

- **История.** Как владелец, я хочу с телефона видеть выручку, прибыль, пациентов, средний чек, загрузку врачей, долги, эффективность филиалов и конверсию планов, чтобы управлять клиникой без отчётов.
- **Приоритет:** Must · A (прибыль — Should · A2 в упрощённом виде, полная — B). **Права:** `dashboard.owner.read` (O org, M org); денежные плитки — `reports.financial.read`. **Экран:** SCR-101 (мобильный приоритет: плитки в 1 колонку, свайп графиков). **API:** `GET /dashboard/owner`.
- **Плитки и блоки.**

| Код | Показатель | Формула / источник |
|---|---|---|
| T1 | Выручка | M01 (`daily_branch_metrics.revenue_invoiced`) |
| T2 | Поступления | M03; подпись — чистые M05 |
| T3 | Прибыль | этап A2: `M01 − M13` с пометкой «упрощённо»; этап B: M16 (REP-005) |
| T4 | Новые / повторные пациенты | M19 / M20 (`new_patients`, `returning_patients`) |
| T5 | Средний чек | M08 |
| T6 | Загрузка врачей | M22 по сети (из числителей/знаменателей, REP-015) |
| T7 | Дебиторка | M31 на сегодня; подпись — сумма в корзине 90+ |
| T8 | Конверсия планов | M28 (кол-во) и M29 (сумма) за период |
| T9 | Неявки | M26 |
| B1 | Выручка по дням | M01 и M03 по дням периода (график) |
| B2 | Филиалы | таблица филиал × {M01, M03, M19, M22, M26, M31} (при ≥ 2 филиалах; полное сравнение — DASH-005) |
| B3 | Врачи | топ-10 по M02 с M22 и M08 (`daily_doctor_metrics`) |
| B4 | Сигналы | расхождения касс ≥ `finance.cash_discrepancy_alert` за 7 дней, возвраты на одобрении, услуги без счёта M33 > 0, неподписанные медзаписи старше 24 ч (количество), подписка `past_due`/окончание триала, сертификаты врачей истекают (EMP-016) |

- **Ошибки.** Общие.
- **Критерии приёмки.**
  - Given период «месяц с начала» 01–07.12 и данные 01–07.11, Then Δ T1 считается к 01–07.11, а не ко всему ноябрю.
  - Given филиалы с загрузкой 80 % (1 000 мин) и 50 % (3 000 мин), Then T6 = 57,5 %.
  - Given управляющий без `reports.financial.read` (кастомная роль), Then плитки T1, T2, T3, T5, T7 отсутствуют в ответе.
  - Given на одобрении 2 возврата, Then в B4 сигнал «2 возврата ждут одобрения» со ссылкой на список.

#### DASH-003. Дашборд управляющего

- **История.** Как управляющий, я хочу видеть KPI филиалов, работу персонала, выручку, загрузку и проблемные процессы, чтобы вмешиваться до того, как проблема станет потерей денег.
- **Приоритет:** Must · A. **Права:** `dashboard.owner.read` + `reports.operational.read` (scope членства). **Экран:** SCR-102. **API:** `GET /dashboard/manager`.
- **Плитки и блоки.**

| Код | Показатель | Формула / источник |
|---|---|---|
| T1 | Выручка, поступления | M01, M03 (при `reports.financial.read`) |
| T2 | Загрузка врачей / кресел | M22 / M24 |
| T3 | Отмены, неявки, опоздания | M25 (поздние отдельно), M26, M27 |
| T4 | Новые пациенты | M19 |
| T5 | Конверсия планов | M28 |
| B1 | Персонал | по врачам: M22, M23, M26, M34, планы представлены/приняты (`plans_presented`, `plans_accepted`); по администраторам: D-01 «записей создано» (`appointments.created_by`), D-02 «доля подтверждённых к началу» = `записи со status ∈ {confirmed, arrived, in_progress, completed}` на момент `lower(period)` / все записи с началом ∈ P × 100 (`appointment_status_history`), D-03 «медиана реакции на лид» (M36) |
| B2 | Проблемные процессы (на сегодня) | D-04 записи «вне графика» на 14 дней вперёд (EMP-012, CAL-025); D-05 неподтверждённые записи на завтра; D-06 счета не проведены по завершённым визитам вчера (M33 за 24–48 ч); D-07 неподписанные медзаписи > 24 ч по врачам; D-08 просроченные задачи (`tasks.due_at < now()`, не выполнены) по исполнителям; D-09 заявки онлайн-записи без обработки > 15 мин; D-10 смены кассы открыты > 16 ч; D-11 отсутствия, ожидающие утверждения |
| B3 | Свободные окна | незанятые минуты смен врачей на 7 дней вперёд по дням (M22-знаменатель − M22-числитель на будущее) |

- **Критерии приёмки.**
  - Given у врача 3 медзаписи без подписи старше 24 ч, Then в D-07 строка «Врач N — 3» со ссылкой на список.
  - Given управляющий филиала «Центр», Then B1 содержит только сотрудников «Центра».
  - Given 2 отсутствия в статусе `planned`, Then D-11 = 2, клик ведёт в SCR-1005 с фильтром «Ожидают утверждения».

#### DASH-004. Дашборд администратора «Ресепшн сегодня»

- **История.** Как администратор, я хочу видеть приёмы сегодня, кто пришёл и опаздывает, неподтверждённые записи, отмены, свободные окна, новые заявки и долги пришедших пациентов, чтобы вести день с одного экрана.
- **Приоритет:** Must · A. **Права:** `appointments.appointment.read` (branch); суммы долгов — `finance.invoice.read`; заявки — `appointments.appointment.create`; лиды — CRM-права. **Экран:** SCR-103 (на мобильном — стартовый экран). **API:** `GET /dashboard/admin?branch_id=&date=`.
- **Плитки и блоки (дата — сегодня в tz филиала, источник — OLTP).**

| Код | Показатель | Формула |
|---|---|---|
| T1 | Приёмы сегодня | число записей `type='visit'` с `lower(period)::date = d`, статус ∉ {`cancelled`, `rescheduled`}; подписи: пришли (`arrived`/`in_progress`/`completed`), ожидаются, неявки |
| T2 | Неподтверждённые | записи на сегодня и завтра со `status='scheduled'` |
| T3 | Опаздывают | `status ∈ {scheduled, confirmed}` и `now() − lower(period) > 10 мин` |
| T4 | Отмены сегодня | записи, переведённые в `cancelled` сегодня (`appointment_status_history.created_at::date = d`) |
| T5 | Свободные окна | число окон ≥ 30 мин в оставшемся сегодня и завтра по врачам (CAL-021, `AvailabilityService`) |
| T6 | Новые заявки | `booking_requests` в статусе `new` + новые лиды (`leads.status='new'`), назначенные на филиал |
| B1 | Лента дня | хронология записей со статусами, кнопки «Пришёл», «Подтвердить», «Позвонить» (CAL-015/016) |
| B2 | Долги пришедших | пациенты сегодняшних записей с `patient_balances.debt > 0` и суммой |
| B3 | Лист ожидания | кандидаты на освободившиеся окна (WL) |
| B4 | Касса | статус смены кассы администратора, поступления за смену (FIN) |

- **Критерии приёмки.**
  - Given запись 10:00 `confirmed`, сейчас 10:12, Then запись в T3.
  - Given администратор без `finance.invoice.read` (кастомная роль), Then B2 без сумм, только признак «Есть долг».
  - Given новая заявка онлайн-записи, Then T6 увеличивается ≤ 5 с без перезагрузки (WS `booking_request.created`).
  - Given запись перенесена с сегодня на завтра (`rescheduled`), Then она не входит в T1 и T4.

#### DASH-005. Сравнение филиалов (сетевая аналитика)

- **История.** Как владелец сети, я хочу сравнить филиалы по ключевым метрикам и динамике, чтобы видеть лидеров и отстающих.
- **Приоритет:** Should · A (упрощённо — блок B2 в DASH-002/003), Must · C (полный экран SCR-108 с функцией `multi_branch_analytics`). **Права:** `dashboard.owner.read` org; feature `multi_branch_analytics` для SCR-108. **API:** `GET /dashboard/network`.
- **Содержание.** Таблица филиал × {M01, M03, M16 (B+), M08, M19, M22, M24, M26, M28, M31} + строка «Сеть» (доли — из сумм числителей и знаменателей, REP-015); рейтинг по выбранной метрике; график динамики по месяцам (12 мес.); отклонение филиала от медианы сети > 20 % подсвечивается.
- **Ошибки.** `403 FEATURE_NOT_IN_PLAN` (`feature=multi_branch_analytics`, для `GET /dashboard/network`).
- **Критерии приёмки.**
  - Given тариф Standard, When `GET /dashboard/network`, Then `403 FEATURE_NOT_IN_PLAN`, `required_plan="professional"`.
  - Given 1 филиал, Then блок B2 в DASH-002 скрыт.
  - Given M26 филиалов 5 %, 6 % и 15 %, Then филиал с 15 % подсвечен.

#### DASH-006. Дашборд врача «Мой день»

- **История.** Как врач, я хочу видеть своё расписание на сегодня, ближайшего пациента с предупреждениями, свои незавершённые медзаписи, планы лечения и медзадачи, а также свои показатели.
- **Приоритет:** Must · A. **Права:** `appointments.appointment.read` (own); блоки — `medical.record.read` (own), `treatment.plan.read` (own), `tasks.task.read`, `reports.operational.read` (own). **Экран:** SCR-104. **API:** `GET /dashboard/doctor?date=` (врач — `employee_id` из членства; при отсутствии связи — `422 NO_LINKED_EMPLOYEE`).
- **Блоки.**

| Код | Показатель | Формула / источник |
|---|---|---|
| B1 | Расписание сегодня | записи врача на дату во всех его филиалах, со статусами; следующий пациент выделен: возраст, предупреждения (`patient_alerts`: аллергии, заболевания), цель визита, услуги, долг (признак) |
| B2 | Незавершённые медзаписи | `medical_records` автора в статусе `draft` + неподписанные после завершённого визита (`appointments.status='completed'` без подписанной записи) |
| B3 | Планы лечения | планы врача в статусе `presented` > 14 дней без решения; `accepted` без записи на следующий этап |
| B4 | Медзадачи | задачи врача (`tasks.assignee = membership`, тип `medical`) с `due_at ≤ today + 1` |
| B5 | Мои пациенты | последние 10 пациентов, у которых был визит (ссылки на карточки) |
| T1 | Мои показатели (месяц) | M02 (своя выручка по выполненным, при `doctors_create_invoices` или праве `reports.financial.read` own), M22, M26, M28 — `daily_doctor_metrics` |
| B6 | Ближайшие смены | 7 дней (EMP-017) |

- **Аудит.** Список предупреждений пациента в B1 не является «просмотром медданных» (только категории предупреждений, без текста анамнеза); открытие карточки — аудит MED/PAT.
- **Критерии приёмки.**
  - Given врач работает в 2 филиалах, Then B1 показывает записи обоих с меткой филиала.
  - Given визит `completed` 2 ч назад без подписанной медзаписи, Then он в B2 с кнопкой «Заполнить».
  - Given ассистент, закреплённый за врачом (DASH-007), Then T1 ассистенту не показывается.
  - Given у пользователя нет связанной карточки сотрудника, Then `422`, `rule="NO_LINKED_EMPLOYEE"`, UI — подсказка обратиться к владельцу.

#### DASH-007. Дашборд ассистента

- **История.** Как ассистент, я хочу видеть расписание врача, с которым работаю сегодня, и подготовку к приёмам (материалы, снимки, документы на подпись).
- **Приоритет:** Should · A. **Права:** `appointments.appointment.read` (branch). **Экран:** SCR-106. **API:** `GET /dashboard/doctor?doctor_id=&date=`.
- **Правила.** Врач по умолчанию — тот, с кем у ассистента общая смена в кресле (`work_shifts.chair_id`) сегодня, иначе последний выбранный (`ui_preferences`); блоки B1, B2 (только черновики, созданные ассистентом), B4 (задачи ассистента), чек-лист подготовки: обязательные документы не подписаны (`documents.required_before_treatment`), нет согласия на ПДн.
- **Критерии приёмки.**
  - Given ассистент и врач в одном кресле 09:00–14:00, Then по умолчанию открыт этот врач.
  - Given пациент 11:00 без подписанного информированного согласия, Then в чек-листе «Согласие не подписано».

#### DASH-008. Финансовый дашборд (бухгалтер)

- **История.** Как бухгалтер, я хочу видеть поступления, кассы, расходы, долги и возвраты, чтобы ежедневно сверять деньги.
- **Приоритет:** Should · A. **Права:** `finance.reports.read`. **Экран:** SCR-105. **API:** `GET /dashboard/finance`.
- **Плитки.** M03, M04, M05, M06, M13, M31 (с корзинами), M14; блоки: открытые смены касс с расчётным остатком, расхождения смен за 30 дней, возвраты `pending_approval`, оплаты по способам за период (доли), сотрудники без схемы зарплаты (B, EMP-102).
- **Критерии приёмки.**
  - Given смена с расхождением −58,02, Then она в блоке расхождений со ссылкой на REP-003.
  - Given бухгалтер без `payroll.*` (до этапа B), Then блок зарплаты скрыт.

#### DASH-009. Персональные сигналы и подписки на дашборд

- **История.** Как владелец, я хочу получать уведомление, когда показатель выходит за порог (например, неявки > 10 % за неделю), чтобы не проверять дашборд каждый день.
- **Приоритет:** Could · B. **Права:** доступ к соответствующему варианту дашборда. **Экран:** SCR-101/102 («Колокольчик» на плитке). **API:** `GET /dashboard/alerts`, `POST /dashboard/alerts`, `DELETE /dashboard/alerts/{id}`.
- **Правила.** Правило: метрика из словаря (M-код), филиал(ы), окно (день/неделя/месяц), условие (`>`, `<`, изменение > X % к прошлому окну), канал (in-app, email); проверка — после ночного пересчёта агрегатов (REP-018) и в 13:00 для дневных; не чаще 1 уведомления на правило в окно; ≤ 20 правил на пользователя. Хранение — ПМД-25. Ежедневный дайджест владельцу — REP-017.
- **Критерии приёмки.**
  - Given правило «M26 > 10 % за неделю», и неявки 12 %, Then одно уведомление в неделю.
  - Given 21-е правило, Then `422`, `code="too_many_alerts"`.

---

## 9. AUD — Аудит, журнал чувствительного чтения, доступ поддержки

**Назначение.** Неизменяемый журнал «кто, что, когда, откуда и над чем сделал» (`audit.audit_logs`, database-design §17.1) для расследований, ответов пациентам («кто смотрел мои данные») и регуляторных проверок; ограничения и прозрачность сессий поддержки Tisi. Каталог событий, семантика записи, хэш-цепочка и сроки хранения — SEC-092…SEC-098; здесь — функции продукта поверх них. События аутентификации — `auth_events` (AUTH-020).

**Пользователи.** Владелец и управляющий (`org.audit.read`), все пользователи (вкладка «История» объектов, к которым есть доступ), сотрудник поддержки Tisi (как субъект ограничений), система (запись).

**Бизнес-цель.** Ответ на запрос пациента или проверяющего «кто просматривал и менял данные пациента N» — ≤ 1 минуты, без обращения к разработчикам; 100 % чтений медданных фиксируются (fail-closed). У OdontoFlow журнала действий нет [подтверждено, research/raw-odontoflow-app.md §9]; у Dentist Plus есть реестр удалённых оплат и история изменений отдельных объектов [подтверждено, research/raw-dentist-plus.md §16] — единого журнала с поиском по пациенту не обнаружено [гипотеза].

### 9.1. Бизнес-правила AUD

- **AUD-BR-01.** Журнал только дополняется (append-only, SEC-094); никакая роль приложения, включая владельца и поддержку, не может изменить или удалить запись; UI не содержит действий изменения журнала.
- **AUD-BR-02.** Изменения пишутся в той же транзакции, что и бизнес-изменение; чтение медданных — синхронно до ответа, сбой записи → `503` (SEC-093).
- **AUD-BR-03.** Каждая запись: `action` (каталог ПМД-26 `platform.audit_actions`), `actor_type`, `actor_user_id`, `actor_membership_id`, `impersonated_by`, `support_grant_id` (DMP-24), `entity_type`, `entity_id`, `patient_id`, `branch_id`, `changes` (с маскированием ИИН, секретов, паролей), `request_id`, `ip`, `user_agent`.
- **AUD-BR-04.** Чтение журнала само аудируется (`audit.viewed`, `audit.exported`) — для контроля злоупотреблений владельцем/управляющим.
- **AUD-BR-05.** Видимость журнала: `org.audit.read` со scope `org` — вся организация; `branch` (если выдан кастомной ролью) — записи с `branch_id` в филиалах членства и записи без филиала, созданные членами этих филиалов. Записи платформы (`organization_id IS NULL`) клиентам не показываются.
- **AUD-BR-06.** Сроки хранения: оперативно 13 месяцев в основной БД, всего 5 лет (SEC-097); поиск за период старше 13 месяцев — фоновой выгрузкой из архива (AUD-005).

### 9.2. Требования AUD

#### AUD-001. Запись аудита изменений бизнес-объектов

- **История.** Как владелец, я хочу, чтобы любое создание, изменение, архивирование и восстановление данных автоматически фиксировалось с «было/стало», чтобы восстанавливать картину событий.
- **Приоритет:** Must · A. **Права:** система (`AuditService.append`, функция БД `audit.append`, SEC-095). **API:** заголовок ответа `X-Request-Id` = `request_id` записи.
- **Правила.**
  1. Состав событий — SEC-092 и разделы «Аудит» требований всех PRD; имя действия — `<entity>.<verb в прошедшем времени>` (`patient.created`, `branch.archived`); новые действия регистрируются в каталоге (ПМД-26) с локализованным названием и признаками `is_sensitive_read`, `retention_class`.
  2. `changes` — только изменённые поля; для массивов — `{"added":[…],"removed":[…]}`; бинарные/большие поля (> 4 КБ) — хэш и длина вместо значения; медицинский текст в `changes` не копируется — только ссылка на версию (`medical_record_versions.id`).
  3. Фоновые задачи пишут `actor_type='system'` и `meta.job` (имя задачи), а при действии по поручению пользователя (импорт, экспорт) — `actor_user_id` инициатора.
  4. Действия пациента (онлайн-запись, подписание по ссылке) — `actor_type='patient'`, `actor_user_id=NULL`, `meta.patient_id`.
- **Критерии приёмки.**
  - Given изменение телефона пациента, Then запись `patient.updated` с `changes.phone = {old:"+7701•••45 67", new:"+7701•••11 22"}` (маска по SEC-093) и `patient_id`.
  - Given транзакция изменения откатилась из-за ошибки, Then записи аудита нет.
  - Given ночной пересчёт агрегатов, Then записи аудита не создаются (не бизнес-изменение), а `import.completed` от имени пользователя — создаётся с его `actor_user_id`.

#### AUD-002. Журнал чувствительного чтения

- **История.** Как ответственный за защиту ПДн, я хочу, чтобы каждый просмотр медданных, ИИН, снимков и выгрузка документов пациента фиксировались, чтобы выявлять любопытство персонала и отвечать пациентам.
- **Приоритет:** Must · A. **Права:** система. **Действия:** `patient.medical_viewed`, `medical_record.viewed`, `dental_chart.viewed`, `patient.anamnesis_viewed`, `patient.iin_viewed`, `file.downloaded`, `document.printed`, `employee.iin_viewed`, `payslip.viewed` (SEC-092).
- **Правила.**
  1. Запись выполняется при каждом успешном ответе endpoint с флагом `x-audit-read` (OpenAPI) — синхронно до отправки (AUD-BR-02).
  2. Дедупликация: повторный просмотр того же объекта тем же членством в пределах 5 минут не создаёт новую запись, а увеличивает `meta.count` последней (атомарный `UPSERT` в отдельной таблице-буфере недопустим — журнал append-only, поэтому дедупликация выполняется кэшем Redis `audit:read:{membership}:{entity}` с TTL 5 мин; при недоступности Redis — запись каждого чтения).
  3. Списки (например, список пациентов) не являются чтением медданных; карточка пациента без медвкладок — `patient.viewed` (несенситивное, пишется с той же дедупликацией).
  4. Массовый просмотр (> 200 разных пациентов в час или > 3× нормы) порождает сигнал безопасности E06 (SEC-101, SEC-103) владельцу и в мониторинг платформы.
- **Критерии приёмки.**
  - Given партиция аудита недоступна, When `GET /medical-records/{id}`, Then `503`, данные не возвращены (SEC-093).
  - Given врач открыл медзапись 3 раза за 2 минуты, Then одна запись `medical_record.viewed` с `meta.count=3`.
  - Given администратор просмотрел 250 разных карточек за час, Then владелец получает уведомление «Необычно много просмотров карточек: <ФИО>».

#### AUD-003. Журнал аудита: просмотр, поиск, фильтры

- **История.** Как владелец, я хочу найти, кто удалил оплату или изменил цену, по пользователю, пациенту, действию и периоду.
- **Приоритет:** Must · A (UI — A2). **Права:** `org.audit.read` (O, M). **Экран:** SCR-1321. **API:** `GET /audit-logs`, `GET /audit-logs/{id}`, `GET /audit-logs/actions` (каталог для фильтра).
- **Сценарий.** 1) Фильтры: период (по умолчанию 7 дней, ≤ 13 месяцев онлайн), `actor_membership_id`, `patient_id`, `action` (мультивыбор, группами: «Пациенты», «Медицина», «Финансы», «Доступ», «Настройки», «Поддержка»), `entity_type`+`entity_id`, `branch_id`, `actor_type`, `only_sensitive=true`, `ip`. 2) Таблица: время (tz пользователя), кто (ФИО, роль; «Поддержка Tisi (имя сотрудника)» при `actor_type='support'`), действие (локализованное), объект (ссылка, если доступен), филиал, IP. 3) Клик → панель с `changes` (было/стало) и `request_id`.
- **Проверки.** Курсорная пагинация по `(created_at DESC, id)`; `limit` ≤ 200; запрос за период > 13 месяцев → `422 VALIDATION_ERROR` `code="use_archive_export"` (AUD-005).
- **Результат.** Список записей; ссылки на объекты, к которым у просматривающего нет доступа, — без ссылки, только id.
- **Состояния UI.** *empty* — «Нет событий за период»; *loading* — скелетон таблицы; фильтры сохраняются в URL.
- **Аудит.** `audit.viewed` (фильтры, без результатов) — не чаще 1 записи на одинаковые фильтры в 5 мин.
- **Критерии приёмки.**
  - Given администратор, When `GET /audit-logs`, Then `403`, `required_permission="org.audit.read"`.
  - Given фильтр `action=payment.refunded` за месяц, Then только возвраты, отсортированные по убыванию времени.
  - Given период 2025-01-01…2026-12-01, Then `422`, `code="use_archive_export"`.

#### AUD-004. Отчёт «Кто просматривал и изменял данные пациента»

- **История.** Как владелец, я хочу по запросу пациента сформировать отчёт обо всех просмотрах и изменениях его данных, чтобы выполнить требование Кодекса о здоровье (ст. 61(5)) и закона о ПДн.
- **Приоритет:** Must · A (UI — A2). **Права:** `org.audit.read`. **Экраны:** SCR-1321 (режим «По пациенту»), карточка пациента → «Журнал доступа» (O, M). **API:** `GET /audit-logs?patient_id=`, `POST /audit-logs/patient-report` (`patient_id`, `date_from`, `date_to`, `locale`) → PDF.
- **Правила.** Отчёт включает все действия с `patient_id` (просмотры, изменения, печать, выгрузки, сообщения) за период (по умолчанию — вся история): дата/время, сотрудник (ФИО, должность), действие, раздел; IP и технические поля — не включаются в версию для пациента (только во внутреннюю). Объединённые пациенты (`patient.merged`) — включаются записи обоих id. Формирование — фоновая задача (≤ 60 с для 10 000 записей), PDF на языке `locale` (I18N-007).
- **Аудит.** `audit.patient_report_generated` (`patient_id`).
- **Критерии приёмки.**
  - Given пациент объединён из двух карточек, Then отчёт содержит просмотры обеих.
  - Given версия «для пациента», Then в PDF нет IP-адресов и `request_id`.
  - Given 10 000 событий, Then PDF готов ≤ 60 с, владелец получает уведомление со ссылкой.

#### AUD-005. Экспорт журнала аудита и архивный поиск

- **История.** Как владелец сети, я хочу выгрузить журнал за период для внешнего аудитора или SIEM, в том числе старше 13 месяцев.
- **Приоритет:** Should · A (CSV за ≤ 13 мес. — все тарифы с `org.audit.read`), Must · C (функция `audit_export`: архив 5 лет, JSON Lines, регулярная выгрузка). **Права:** `org.audit.read` + `org.export.full` (только O). **API:** `POST /audit-logs/exports` (`date_from`, `date_to`, `filters`, `format` ∈ `csv`, `jsonl`) → `data_exports` (`scope='audit'`, ПМД-27).
- **Правила.** Фоновая задача; архив > 13 мес. — функция `audit_export`; файл с паролем, ссылка 24 ч; каждая строка содержит `hash` для проверки целостности (AUD-006); лимит — 2 экспорта аудита в сутки.
- **Ошибки.** `403 FEATURE_NOT_IN_PLAN` (`feature=audit_export` для архива/jsonl), `429 RATE_LIMITED`.
- **Аудит.** `audit.exported`, `export.downloaded`.
- **Критерии приёмки.**
  - Given тариф Standard и период 2 года назад, Then `403 FEATURE_NOT_IN_PLAN`.
  - Given экспорт CSV за месяц, Then число строк = числу записей `GET /audit-logs` с теми же фильтрами.

#### AUD-006. Контроль целостности журнала

- **История.** Как владелец, я хочу быть уверен, что журнал никто не подправил, и иметь доказательство этого для проверяющих.
- **Приоритет:** Must · A (проверка), Should · A (якорение и отображение). **Права:** система; просмотр статуса — `org.audit.read`. **Экран:** SCR-1321 (индикатор «Целостность журнала подтверждена: <дата>»). **API:** `GET /audit-logs/integrity`.
- **Правила.** Хэш-цепочка и ежедневное якорение — SEC-095 (DMP-39 `audit_chain_heads`); ответ: дата последней проверки, результат (`ok`/`broken`), диапазон проверенных записей, хэш головы и id якоря. При `broken` — инцидент P1 на стороне платформы (SEC-101), владельцу — уведомление в течение 72 ч по процедуре инцидентов (SEC §17) после расследования, индикатор — «Проверка целостности: расследуется».
- **Критерии приёмки.**
  - Given ручное изменение записи в тестовой БД, When ночная проверка, Then `GET /audit-logs/integrity` → `broken`, создан инцидент.
  - Given цепочка цела, Then `ok` и дата проверки не старше 26 ч.

#### AUD-007. Сессия поддержки: вход и ограничения

- **История.** Как владелец, открывший доступ поддержке, я хочу, чтобы сотрудник Tisi мог только то, что я разрешил, и не мог выгрузить данные, провести деньги или изменить доступы.
- **Приоритет:** Must · A (UI — A2). **Права:** `users.is_platform_admin=true` + активный грант (TEN-010, DMP-07). **Экран:** платформенная админка `apps/platform-admin` («Войти как поддержка») → кабинет клиники с красным баннером. **API:** `POST /platform/v1/support/sessions` (платформенный API, вне `/api/v1` клиники; ПМД-28), далее обычный `/api/v1` с токеном `amr=["support"]`, `act` (claim impersonation, RFC 8693).
- **Сценарий.**
  1. Сотрудник поддержки (2FA обязательна с первого входа, SEC-009) в админке вводит организацию и номер обращения; сервер проверяет активный грант (`expires_at > now()`, `revoked_at IS NULL`).
  2. Создаётся `support_sessions`; выдаётся access-токен на ≤ min(1 ч, остаток гранта) с `org`, без `mid` пользователя клиники (права — из гранта: `read_only` → все `*.read` со scope `org`, кроме медицинских при `include_medical=false`; `full` → дополнительно `org.settings.update`, справочники, исправление данных импорта).
  3. Всем онлайн-пользователям организации — WS-событие и баннер «Сейчас подключена поддержка Tisi» (TEN-010 п.3), владельцу — уведомление о начале сессии.
  4. Каждый запрос сессии аудируется (`actor_type='support'`, `impersonated_by`, `support_grant_id`), включая чтения (как чувствительные).
  5. По окончании (выход, истечение, отзыв) — сводка действий владельцу (AUD-008).
- **Запрещено в любом объёме (SEC-118)** → `403 SUPPORT_SESSION_RESTRICTED` (ПМД-29 — новый код в api-specification §1.7): любой экспорт и скачивание файлов вне просмотра в браузере; удаление/анонимизация; подписание, исправление, `entered_in_error` медзаписей; оплаты, возвраты, списания, кассовые операции, счета (проведение/отмена); изменение ролей, членств, приглашений, 2FA, паролей, учётных данных интеграций, политики безопасности; открытие/изменение доступа поддержки; изменение подписки и удаление организации. ИИН — только маской; медданные — только при `include_medical=true`.
- **Ошибки.** `403 SUPPORT_SESSION_RESTRICTED` (`details.action`), `403 FORBIDDEN` (нет гранта), `401 UNAUTHENTICATED` (грант истёк/отозван — сессия разрывается ≤ 5 с).
- **Аудит.** `support.session_started`, `support.session_ended` (`meta.reason`: `logout`, `expired`, `revoked`), все действия сессии; попытки запрещённых действий — `support.action_denied`.
- **Связи.** TEN-010, AUD-008, SEC-117, SEC-118, DMP-07, DMP-24.
- **Критерии приёмки.**
  - Given грант `read_only`, When поддержка `PATCH /settings/organization`, Then `403 FORBIDDEN`; Given грант `full` — `200`, в аудите `actor_type='support'`.
  - Given любой грант, When `POST /data-exports`, Then `403 SUPPORT_SESSION_RESTRICTED`, аудит `support.action_denied`.
  - Given `include_medical=false`, When `GET /medical-records/{id}`, Then `404`.
  - Given владелец отзывает грант, Then следующий запрос поддержки → `401`, WS-соединение поддержки разорвано ≤ 5 с.

#### AUD-008. История и сводка действий поддержки

- **История.** Как владелец, я хочу после работы поддержки видеть, что именно было просмотрено и изменено.
- **Приоритет:** Must · A2. **Права:** `org.support_access.manage` (O) и `org.audit.read`. **Экран:** SCR-1322 («История»), SCR-1321 (фильтр `actor_type=support`). **API:** `GET /support-access/{id}/sessions`, `GET /audit-logs?support_grant_id=`.
- **Правила.** По окончании сессии — уведомление владельцу (in-app + email): длительность, сотрудник поддержки (имя и должность), число просмотренных пациентов/медзаписей, список изменений (до 20 строк + ссылка на журнал), отклонённые попытки. Сессии хранятся весь срок аудита (5 лет).
- **Критерии приёмки.**
  - Given поддержка изменила 2 настройки и просмотрела 3 карточки, Then сводка содержит 2 изменения (было/стало) и «Просмотрено карточек: 3».
  - Given управляющий без `org.support_access.manage`, When `GET /support-access/{id}/sessions`, Then `403`.

#### AUD-009. Отказы в доступе и сигналы безопасности

- **История.** Как владелец, я хочу знать о попытках сотрудников открыть чужие данные, чтобы вовремя реагировать.
- **Приоритет:** Must · A. **Права:** система; просмотр — `org.audit.read`. **Действие:** `access.denied` (RBAC-011).
- **Правила.** Каждый `403 FORBIDDEN` и `404` от scope-фильтра пишется как `access.denied` (`meta.required_permission`, `meta.scope`, `entity_type`, `entity_id`); дедупликация — 1 запись на (членство, право, объект) в 5 мин. Пороговые события (SEC-101): > 20 отказов у пользователя за 10 мин → уведомление владельцу «Подозрительная активность: <ФИО>» и сигнал платформе. В SCR-1321 — быстрый фильтр «Отказы в доступе».
- **Критерии приёмки.**
  - Given бухгалтер открывает медзапись, Then `403` и запись `access.denied` с `medical.record.read` (RBAC-T04).
  - Given 25 отказов за 10 мин, Then одно уведомление владельцу (не 25).

#### AUD-010. История изменений объекта

- **История.** Как администратор, я хочу открыть вкладку «История» у записи, пациента, счёта или сотрудника и увидеть, кто и что менял.
- **Приоритет:** Must · A. **Права:** право чтения самого объекта (без `org.audit.read`); чувствительные чтения в историю объекта не выводятся без `org.audit.read`. **Экраны:** вкладка «История» карточек (SCR-1002, карточка пациента, записи, счёта, филиала). **API:** `GET /audit-logs/entity/{entity_type}/{entity_id}`.
- **Правила.** Только записи изменений (`*.created|updated|archived|restored|status_changed|…`) по этому объекту и его подчинённым (например, `appointment_services` записи); поля, которые пользователь не вправе видеть (медсодержимое, ИИН), в `changes` скрываются; пагинация 50.
- **Критерии приёмки.**
  - Given администратор открывает историю пациента, Then видит изменения контактов, но не записи `medical_record.viewed`.
  - Given врач без доступа к пациенту (scope own), When запрос истории, Then `404`.

#### AUD-011. Хранение и архивирование журналов

- **История.** Как владелец, я хочу, чтобы журналы хранились столько, сколько требует закон, и были доступны при проверке.
- **Приоритет:** Must · A. **Права:** система (роль `tisi_retention`).
- **Правила.** Месячные партиции `audit.audit_logs` старше 13 месяцев переносятся в архивное хранилище в РК (формат JSON Lines + манифест хэшей, SEC-097) и удаляются из основной БД после проверки целостности копии; через 5 лет — удаление с записью в журнал платформы; legal hold (по требованию органов/суда) блокирует удаление партиций организации (`organizations.legal_hold_until`, ПМД-30). При удалении организации (TEN-012) журналы аудита хранятся до истечения 5 лет, если иное не требуется законом [ЮРИСТ].
- **Критерии приёмки.**
  - Given партиция 14-месячной давности, When задача ретеншна, Then данные в архиве, хэш манифеста совпадает, партиция удалена из основной БД; поиск через AUD-005 возвращает её записи.
  - Given legal hold, Then партиции организации старше 5 лет не удаляются.

---

## 10. I18N — Языки, форматы, часовые пояса, локализация документов

**Назначение.** Работа системы на русском, казахском и английском (интерфейс, письма, сообщения пациентам, документы, ошибки API), корректные форматы дат, чисел, денег и телефонов, хранение времени в UTC с отображением в поясе филиала, и возможность добавить язык или страну без переписывания кода (master-prompt §13).

**Пользователи.** Все сотрудники (язык интерфейса), пациенты (язык сообщений и документов, онлайн-запись), владелец (язык организации по умолчанию, шаблоны), команда Tisi (добавление языков и стран).

**Бизнес-цель.** 100 % строк интерфейса и системных шаблонов доступны на ru и kk к запуску (en — интерфейс к запуску, шаблоны документов — по запросу); пациент получает напоминания и документы на своём языке. Конкуренты: OdontoFlow — только русский интерфейс [подтверждено, research/raw-odontoflow-app.md §1]; Dentist Plus — русский, частично казахские шаблоны документов [заявление вендора, research/raw-dentist-plus.md §1]. Казахский язык — государственный в РК; документы для пациента на казахском — конкурентное преимущество и требование части клиентов [гипотеза, research/raw-market.md].

### 10.1. Бизнес-правила I18N

- **I18N-BR-01. Языки.** Поддерживаемые `locale`: `ru`, `kk`, `en` (BCP 47; `kk` — кириллица). Резервная цепочка перевода: запрошенный → `organizations.default_locale` → `ru`. Отсутствие перевода строки интерфейса в релизе — дефект (проверка в CI).
- **I18N-BR-02. Чей язык.** Интерфейс — `users.locale`; письма системы пользователю — `users.locale`; сообщения и документы пациенту — `patients.preferred_locale` → `branches.locale` → `organizations.default_locale`; документы для внутреннего использования (акты, расчётные листы) — язык, выбранный при генерации (по умолчанию `branches.locale`); ошибки API — `Accept-Language`.
- **I18N-BR-03. Время.** Хранение — UTC (`timestamptz`); объекты филиала (записи, смены, кассы) отображаются и вводятся в `branches.timezone`, объекты организации (подписка, отчёты по сети, аудит) — в `organizations.default_timezone`; пользователь в другом поясе видит время филиала с пометкой пояса (I18N-004). «Дата» бизнес-события (`date` в отчётах, «сегодня») — дата в поясе филиала.
- **I18N-BR-04. Мультиязычные данные.** Справочные данные, которые видят пациенты или которые поставляются платформой, хранятся как `jsonb` `{"ru":…,"kk":…,"en":…}` (`services.name`, `specializations.name`, `platform.plans.name`, `employees.bio`, `message_templates.bodies`); API отдаёт объект и `*_localized` (api-specification §1.12). Пользовательские данные (ФИО, адреса, медзаписи) не переводятся.
- **I18N-BR-05. Без зашитого текста.** Строки интерфейса — только через ключи каталога сообщений (ICU MessageFormat: плюрализация для `ru` — one/few/many/other, для `kk` — one/other); сервер не формирует пользовательские тексты, кроме писем, PDF и ошибок, которые берут шаблоны из каталога по `locale`.

### 10.2. Требования I18N

#### I18N-001. Каталог сообщений и локализация интерфейса

- **История.** Как команда Tisi, я хочу хранить все тексты интерфейса, писем и ошибок в каталогах по языкам, чтобы переводить без изменения кода и добавлять языки.
- **Приоритет:** Must · A. **Права:** —. **Реализация:** фронтенд — `vue-i18n` с ленивой загрузкой каталогов по разделам; бэкенд — каталоги ошибок/писем/PDF в `@tisi/i18n`; источник истины — файлы `ru.json` (эталон), `kk.json`, `en.json` в репозитории, перевод — через систему управления переводами (TMS) без ПДн.
- **Правила.** CI-проверки: (1) каждый ключ `ru` есть в `kk` и `en` (иначе сборка падает для `kk`, предупреждение для `en`); (2) плейсхолдеры ICU совпадают; (3) длина перевода ≤ 150 % эталона для кнопок и меток (визуальные тесты 3 языков на ключевых экранах); (4) запрет строковых литералов в шаблонах Vue (lint-правило). Псевдолокаль `en-XA` (удлинение + диакритика) — на staging для поиска незахваченных строк.
- **Критерии приёмки.**
  - Given в `kk.json` нет ключа `calendar.toolbar.today`, When CI, Then сборка завершается с ошибкой с указанием ключа.
  - Given псевдолокаль на staging, When открыт календарь, Then нет строк без диакритики (все строки из каталога).
  - Given `{count, plural, one {# запись} few {# записи} many {# записей} other {# записи}}`, When `count=22`, Then «22 записи»; `count=25` — «25 записей».

#### I18N-002. Выбор и определение языка пользователя

- **История.** Как сотрудник клиники, я хочу работать на казахском, а мой коллега — на русском, и чтобы гостевые страницы сразу открывались на языке браузера.
- **Приоритет:** Must · A. **Права:** свой профиль. **Экраны:** SCR-001…008 (переключатель языка в углу), SCR-1301, SCR-1504. **API:** `PATCH /me/profile` (`locale`), заголовок `Accept-Language`.
- **Правила.** Гость: язык из `?lang=` → cookie `tisi_lang` → `navigator.languages` (первый из ru/kk/en; `kk-KZ`, `kz` → `kk`) → `ru`. При регистрации (AUTH-001) и принятии приглашения (AUTH-018) выбранный язык записывается в `users.locale`; приглашение — на языке, указанном приглашающим (RBAC-004). Аутентифицированный: `users.locale`; переключение — мгновенно, без перезагрузки; SPA отправляет `Accept-Language` = `users.locale` во всех запросах. Даты/числа форматируются по I18N-003 для выбранного языка.
- **Критерии приёмки.**
  - Given браузер с `Accept-Language: kk-KZ,ru;q=0.8`, When гость открывает `/login`, Then страница на казахском.
  - Given пользователь с `locale=en` получает ошибку валидации, Then `title` и `message` на английском, `code` неизменен.
  - Given переключение языка в меню пользователя, Then интерфейс сменился без потери несохранённых данных формы.

#### I18N-003. Форматы дат, времени, чисел, денег, телефонов и имён

- **История.** Как администратор, я хочу видеть даты, суммы и телефоны в привычном формате, чтобы не ошибаться при вводе и чтении.
- **Приоритет:** Must · A. **Права:** настройки формата — `org.settings.update` (`locale.*`). **Экран:** SCR-1304. **Реализация:** `Intl.DateTimeFormat`, `Intl.NumberFormat`, `libphonenumber`.
- **Правила.**

| Что | ru | kk | en | Настройка |
|---|---|---|---|---|
| Дата | `07.12.2026` | `07.12.2026` | `07.12.2026` (по умолчанию для KZ) или `12/07/2026` | `locale.date_format` ∈ `dd.MM.yyyy`, `yyyy-MM-dd`, `MM/dd/yyyy` |
| Время | 24 ч `14:30` | 24 ч | 24 ч (12 ч — при `locale.time_format='12h'`) | `locale.time_format` |
| Первый день недели | понедельник | понедельник | понедельник | `locale.week_start` ∈ `mon`, `sun` |
| Числа | `1 234 567,89` | `1 234 567,89` | `1,234,567.89` | — |
| Деньги | `15 000 ₸`, `15 000,50 ₸` | то же | `₸15,000.50` | валюта — `organizations.currency`; копейки (тиыны) скрываются при `,00` в плитках, всегда показываются в документах |
| Телефон | `+7 701 234 56 78` | то же | то же | ввод: допускаются `8 701…`, `701…` — нормализация в E.164 (`+7`) по `country_code` |
| ФИО | «Фамилия Имя Отчество» | то же; казахские отчества с «-ұлы/-қызы» как часть `middle_name` | «Имя Фамилия» в интерфейсе на en | `locale.name_order` ∈ `last_first`, `first_last` |

Ввод: поля дат принимают формат организации и ISO; суммы — с запятой или точкой как десятичным разделителем; API всегда в ISO 8601 и деньгах-строках (api-specification §1.5).
- **Критерии приёмки.**
  - Given ввод телефона `87012345678` при `country_code=KZ`, Then сохраняется `+77012345678`, отображается `+7 701 234 56 78`.
  - Given сумма `15000.5` в API, When отображение в плитке на ru, Then «15 000,50 ₸».
  - Given `locale.week_start=sun`, Then календарь «неделя» начинается с воскресенья, отчёты по неделям — тоже.

#### I18N-004. Часовые пояса

- **История.** Как владелец сети с филиалами в Алматы и Актау, я хочу, чтобы каждый филиал работал в своём времени, а сводные отчёты — понятно отображали время.
- **Приоритет:** Must · A. **Права:** пояс организации — `org.settings.update`; пояс филиала — `branches.branch.manage`. **Экраны:** SCR-1304, SCR-1102, SCR-008/009 (предложение по городу). **API:** `GET /reference/timezones?country_code=KZ`.
- **Правила.**
  1. Список поясов — IANA, по стране организации: для KZ — `Asia/Almaty` (единый UTC+5 с 01.03.2024, включая бывшие зоны UTC+6), `Asia/Aqtau`, `Asia/Aqtobe`, `Asia/Atyrau`, `Asia/Oral`, `Asia/Qyzylorda`, `Asia/Qostanay` (исторические идентификаторы сохраняются для корректной истории); для других стран — полный список IANA. Предложение по городу — справочник городов платформы (ПМД-31).
  2. Изменение пояса филиала, где есть будущие записи: записи сохраняют **момент в UTC**, отображаемое локальное время меняется — поэтому изменение требует подтверждения «Будущие записи (N) сместятся на ±X ч в отображении» и выполняется только владельцем; смены перегенерируются (EMP-008) по локальному времени шаблона.
  3. Отображение для пользователя в другом поясе: время филиала + подпись пояса («10:00 (Алматы)»), если пояс браузера ≠ пояс филиала; переключатель «Показывать в моём времени» — Could · B.
  4. «Сегодня», границы дней в отчётах и дашбордах, генерация смен, напоминания («за 24 ч», «в 10:00 накануне») и окна отправки сообщений — в поясе филиала; для событий уровня организации (счета подписки, дайджест владельцу) — `default_timezone`.
  5. Даты рождения и прочие «чистые» даты хранятся как `date`, без пояса.
- **Критерии приёмки.**
  - Given запись 10:00 в филиале `Asia/Aqtau` (UTC+5) и пользователь в браузере с UTC+6, Then отображается «10:00 (Актау)».
  - Given отчёт «сегодня» по сети с филиалами в разных поясах, Then каждый филиал считается по своим суткам (REP-BR-01).
  - Given изменение пояса филиала с 12 будущими записями, Then требуется подтверждение с числом записей; без подтверждения — `422 BUSINESS_RULE_VIOLATION` `rule=TIMEZONE_CHANGE_HAS_FUTURE_APPOINTMENTS` (BR-003).

#### I18N-005. Многоязычные справочники и данные платформы

- **История.** Как владелец, я хочу задать название услуги на русском и казахском, чтобы пациент видел его на своём языке в онлайн-записи, сообщениях и счетах.
- **Приоритет:** Must · A. **Права:** права соответствующего справочника. **Экраны:** редакторы справочников (SCR-1308, SCR-1317, SCR-1002). **API:** поля `jsonb` i18n + `*_localized`.
- **Правила.** Редактор i18n-поля: вкладки ru/kk/en, обязателен язык `default_locale` организации, остальные — по желанию; индикатор «Переведено 2/3»; кнопка «Скопировать из ru». Валидация: каждое значение — по правилам поля (длина и т.п.); ключи только `ru`/`kk`/`en` (`code="unsupported_locale"`). Поиск по i18n-полям — по всем языкам (индекс по конкатенации значений). Данные платформы (тарифы, функции, права, специализации, типы документов, справочник МКБ-10) поставляются платформой на всех трёх языках; МКБ-10 на казахском — по наличию официального перевода [ЮРИСТ/REG].
- **Критерии приёмки.**
  - Given услуга с `name={"ru":"Пломба"}` и пациент с `preferred_locale=kk`, Then в сообщении «Пломба» (резерв на `default_locale`) и в отчёте «Непереведённые названия» услуга видна.
  - Given `name={"de":"…"}`, Then `422`, `code="unsupported_locale"`.
  - Given `Accept-Language: kk`, When `GET /subscription/plans`, Then `name_localized` на казахском.

#### I18N-006. Язык сообщений пациенту и шаблоны уведомлений

- **История.** Как администратор, я хочу, чтобы казахоязычные пациенты получали напоминания на казахском, а русскоязычные — на русском, автоматически.
- **Приоритет:** Must · A. **Права:** шаблоны — `comms.template.manage`. **Экраны:** SCR-1312, карточка пациента (поле «Язык общения»). **Связи:** NOTIF ([02-scheduling-patients.md](02-scheduling-patients.md)).
- **Правила.** Язык сообщения — по I18N-BR-02; шаблон `message_templates.bodies[locale]`, при отсутствии текста на языке — резерв по цепочке с пометкой в журнале отправки (`outbound_messages.locale` = фактический язык). Переменные (`{patient_first_name}`, `{appointment_date}`, `{appointment_time}`, `{doctor_name}`, `{branch_address}`) форматируются по языку сообщения и поясу филиала (дата на kk — «7 желтоқсан, сейсенбі»). Шаблоны WhatsApp Business согласуются в Meta отдельно на каждый язык (integrations §6); неутверждённый язык → резерв на утверждённый с предупреждением в настройках. Язык пациента по умолчанию — язык, выбранный в онлайн-записи, иначе `branches.locale`.
- **Критерии приёмки.**
  - Given `preferred_locale=kk` и шаблон напоминания на ru и kk, Then сообщение на kk, дата «8 желтоқсан».
  - Given шаблон WhatsApp на kk не утверждён, Then отправлен утверждённый ru-шаблон, в журнале — `locale=ru`, в настройках — предупреждение.

#### I18N-007. Локализация документов и шаблонов документов

- **История.** Как врач, я хочу распечатать информированное согласие и план лечения на языке пациента, а при необходимости — на двух языках сразу.
- **Приоритет:** Must · A (ru, kk), Should · A (двуязычные документы). **Права:** `documents.template.manage` (шаблоны), `documents.document.generate`. **Экраны:** SCR-1314, диалог генерации документа (DOC). **Связи:** DOC ([03-clinical.md](03-clinical.md)), D-015.
- **Правила.** Шаблон документа (`document_templates`) имеет `locale`; системные шаблоны поставляются на ru и kk (согласие на обработку ПДн, информированные согласия, договор, план лечения, счёт, акт, выписка). При генерации язык = I18N-BR-02 с возможностью выбрать другой из доступных шаблонов этого типа; режим «двуязычный» (`locale=kk+ru`) — шаблон с двумя колонками/блоками (Should). В документ записывается фактический `locale` и `template_version`; суммы прописью — на языке документа («пятнадцать тысяч тенге 00 тиын» / «он бес мың теңге 00 тиын»); даты — словесный формат языка. Номера и реквизиты не переводятся.
- **Критерии приёмки.**
  - Given пациент с `preferred_locale=kk` и шаблон согласия на kk, When генерация, Then PDF на казахском, `documents.locale='kk'`.
  - Given сумма 15 000,00, When счёт на kk, Then «Он бес мың теңге 00 тиын».
  - Given нет шаблона на kk для типа «Выписка», Then генерация на ru с предупреждением «Шаблон на казахском отсутствует».

#### I18N-008. Поиск и ввод с учётом казахского алфавита и транслитерации

- **История.** Как администратор, я хочу найти пациента «Әлия» по вводу «Алия» и «Aliya», чтобы не создавать дубли.
- **Приоритет:** Should · A. **Права:** —. **Связи:** PAT-поиск (02-scheduling-patients), DMP-37 (`immutable_unaccent`).
- **Правила.** Нормализация для поиска: нижний регистр; казахские буквы → базовые кириллические (`ә→а`, `ғ→г`, `қ→к`, `ң→н`, `ө→о`, `ұ→у`, `ү→у`, `һ→х`, `і→и`); `ё→е`; транслитерация латиница ↔ кириллица (в т.ч. латинский алфавит казахского языка 2021 г.) — второй ключ поиска; телефон — по последним 7–10 цифрам. Отображение — всегда исходное написание. Ввод: экранная раскладка не навязывается; поля ФИО принимают казахские буквы (EMP-002, PAT).
- **Критерии приёмки.**
  - Given пациент «Әлия Қасымова», When поиск «алия касым», Then найден.
  - Given поиск «Aliya Kasymova», Then найден тот же пациент.

#### I18N-009. Добавление языка и страны

- **История.** Как команда Tisi, я хочу запустить Узбекистан или Кыргызстан, добавив язык, валюту, налоги, праздники и форматы, без переписывания модулей.
- **Приоритет:** Should · C (архитектурная готовность — Must · A). **Права:** платформа.
- **Правила.** «Пакет страны» (`platform.country_packs`, ПМД-32): `country_code`, валюта и правила округления, форматы (I18N-003), телефонный код и маска, список поясов, праздники (справочник ПМД-12), формат и проверка национального ID (для KZ — ИИН; ID для других стран — валидатор в коде по `country_code`), налоговые ставки и требования фискализации (FIN/INT), набор шаблонов документов и согласий, юридические тексты (оферта, политика ПДн), доступные языки. Новый язык = файлы каталога + переводы данных платформы + шаблоны; включается флагом. Ячейка/резидентность данных — DMP-23.
- **Критерии приёмки.**
  - Given пакет страны `UZ` с языком `uz` включён на staging, Then регистрация клиники с `country_code=UZ` предлагает валюту `UZS`, пояс `Asia/Tashkent`, языки `uz`/`ru`, и ни один модуль не содержит ветвлений по стране вне пакета (проверка код-ревью/lint на литералы `'KZ'`).
  - Given язык без полного каталога, Then он не доступен для выбора пользователю.

---

## 11. Сводка требований документа

| Модуль | Бизнес-правила | Требования | Диаграммы |
|---|---|---|---|
| AUTH | AUTH-BR-01…13 | AUTH-001…AUTH-022 | §1.2: последовательности «Регистрация», «Вход с 2FA», «Ротация refresh-токена» |
| TEN | TEN-BR-01…08 | TEN-001…TEN-012 | — |
| SUB | SUB-BR-01…10 | SUB-001…SUB-015 | §3.3: состояния подписки |
| BR | BR-BR-01…07 | BR-001…BR-008 | — |
| RBAC | RBAC-BR-01…09 | RBAC-001…RBAC-012 | §5.2: состояния членства и приглашения |
| EMP | EMP-BR-01…10 (EMP-BR-101…110 — в 04-finance-operations §8) | EMP-001…EMP-017; зарплата EMP-101…EMP-111 — в 04-finance-operations §8 | — |
| SET | SET-BR-01…06 | SET-001…SET-013 | — |
| DASH | DASH-BR-01…07 | DASH-001…DASH-009 | — |
| AUD | AUD-BR-01…06 | AUD-001…AUD-011 | — |
| I18N | I18N-BR-01…05 | I18N-001…I18N-009 | — |

Каталог endpoint — [../../05-architecture/api/01-platform.md](../../05-architecture/api/01-platform.md).

## 12. Открытые вопросы

| № | Вопрос | Предложение аналитика | Кто решает | Срок |
|---|---|---|---|---|
| 1 | **[Закрыт 07.12.2026: блоки приняты, см. D-009]** Нумерация зарплаты: блок EMP-101… введён в 04-finance-operations, там же (§8) написаны сами требования. Это допускает «пропуск» EMP-018…EMP-100 внутри префикса, что формально противоречит правилу сквозной нумерации D-009. | Зафиксировать в decision-log исключение: блоки по 100 для подмодулей (EMP-1xx — зарплата, INT-1xx — платёжные интеграции). | PM / редактор PRD | до спринта 1 |
| 2 | Права на варианты дашборда: в каталоге есть только `dashboard.owner.read`; дашборды администратора, врача, ассистента, бухгалтера опираются на права модулей (screen-map §4). Нужны ли отдельные коды `dashboard.manager.read` и т.д. для кастомных ролей? | Оставить на права модулей в фазе A; ввести коды `dashboard.<variant>.read` вместе с кастомными ролями (C). | PM + архитектор | до этапа C |
| 3 | Управляющий имеет `org.settings.update`, но политики доступа (SET-004) и безопасности (SET-006) меняют модель прав. Разрешать ли их управляющему? | Нет: новое право `org.settings.security` (O) — ПМД-19; управляющий видит эти вкладки только для чтения. | Владелец продукта, безопасность | до A2 |
| 4 | Новый код ошибки `SUPPORT_SESSION_RESTRICTED` (AUD-007) — в api-specification §1.7 его нет. | Добавить в общий перечень (ПМД-29). | Архитектор API | до A2 |
| 5 | Хранение журналов аудита удалённой организации 5 лет (AUD-011) против требования удалить данные клиники через 30 дней (TEN-012). | Аудит без медсодержимого хранится 5 лет как обязанность оператора; уточнить у юриста основание и уведомление в оферте. | [ЮРИСТ] | до запуска |
| 6 | Отсутствия в статусе `planned` уже вычитаются из доступности (CAL §1.4, консервативно), но не из M22 (только `approved`). Не путает ли это управляющих? | Оставить: доступность консервативна, метрика — по факту; подсказка «i» у M22 поясняет. | PM | A1 |
| 7 | Казахский перевод МКБ-10 и медицинской терминологии: есть ли официальный источник с правом использования? | Запрос в РЦРЗ / Минздрав; до ответа — диагнозы на ru в kk-документах с пометкой. | [ЮРИСТ], REG | до A2 |
| 8 | Проверка контрольной суммы ИИН сотрудника (EMP-002) отклоняет иностранцев без ИИН — поле необязательное, но нужен ли альтернативный идентификатор (паспорт) для зарплатных документов? | Добавить `employees.document_id` в фазе B вместе с зарплатой (ПМД-33). | Бухгалтер-эксперт | B |
| 9 | Лимит экспорта разделов (SET-013: 10 в сутки) не указан в api-specification §1.10. | Добавить строку в таблицу лимитов. | Архитектор API | A |
| 10 | Двуязычные документы (I18N-007) требуют отдельных шаблонов; достаточно ли этого для требований к документам на государственном языке? | Уточнить у юриста перечень документов, обязательных на казахском. | [ЮРИСТ] | до A2 |
| 11 | Нужно ли согласование управляющим заявок врачей на отсутствие (EMP-011) настраиваемым (`absences_require_approval`)? | Да, ключ `staff.absences_require_approval` (по умолчанию `true`); при `false` заявка врача сразу `approved`. | PM | A |

## 13. Предложения к модели данных

Не меняют [database-design.md](../../05-architecture/database-design.md) напрямую; после согласования переносятся туда архитектором. Предложения, уже описанные в [backend-architecture.md](../../05-architecture/backend-architecture.md) §20, используются по ссылке и здесь не дублируются: **DMP-01** (`processed_events`), **DMP-05** (`inbound_webhook_events`), **DMP-07** (`support_access_grants`, `support_sessions`), **DMP-10** (`organization_data_keys`), **DMP-12** (офлайн-черновики), **DMP-16** (`usage_counters`), **DMP-20** (`platform.tenant_deletions`), **DMP-21** (`import_id`), **DMP-23** (ячейка и резидентность), **DMP-24** (аудит поддержки, `support_grant_id`), **DMP-37** (`immutable_unaccent`), **DMP-38** (кросс-арендные функции, `app_private.user_memberships`), **DMP-39** (`audit_chain_heads`). Ссылки на предложения других PRD: DMP-SP-22 (ключи настроек, 02-scheduling-patients), DMP-FO-08, DMP-FO-17 (04-finance-operations), MT-P3 (`organizations.status_reason`, multi-tenancy §11).

| ID | Таблица / поле | Изменение | Зачем | Требования |
|---|---|---|---|---|
| ПМД-01 | `terms_acceptances` (новая, глобальная) | `id`, `user_id`, `organization_id NULL`, `document_type` (`offer`, `dpa`, `privacy_policy`), `document_version`, `accepted_at`, `ip`, `user_agent`; append-only | Доказательство принятия оферты и договора поручения на обработку ПДн (D-015) и версий | AUTH-001, TEN-001 |
| ПМД-02 | `users` | `+ mfa_required_since timestamptz NULL` | Отсчёт льготного периода обязательной 2FA | AUTH-008, SET-006 |
| ПМД-03 | `auth_sessions` | `+ reauth_at timestamptz NULL`, `+ amr text[]`, `+ organization_id NULL` (активная), `revoke_reason` + `mfa_timeout`, `mfa_change`, `idle`, `membership_suspended` | Повторная аутентификация, тайм-аут второго фактора, отзыв при отключении 2FA и приостановке | AUTH-005, AUTH-007, AUTH-017, AUTH-021, RBAC-008 |
| ПМД-04 | `email_tokens` | `+ new_email citext NULL` (для `purpose='change_email'`), `+ cancel_token_hash` | Смена email с отменой со старого адреса (SEC-007) | AUTH-014 |
| ПМД-05 | `auth_events.event` | Новые значения: `email_change_requested`, `email_changed`, `email_change_cancelled`, `mfa_enabled`, `mfa_disabled`, `mfa_reset_by_support`, `reauth_success`, `reauth_failed`, `profile_updated`, `organization_switched` | Полнота журнала аутентификации (SEC-019) | AUTH-006…AUTH-020, SET-001 |
| ПМД-06 | `invitations` | `+ branch_scope text NOT NULL DEFAULT 'selected'`, `+ employee_id uuid NULL` (FK `employees`), `+ locale varchar(5)`, `+ send_count int`, `+ last_sent_at` | Приглашение «во все филиалы», связь с карточкой сотрудника, язык письма, лимит повторов | RBAC-004, RBAC-005, EMP-005 |
| ПМД-07 | `organizations` | `+ legal_details jsonb NULL` (`address`, `bank_name`, `iban`, `bik`, `kbe`, `director_full_name`, `license_number`, `license_issued_at`, `vat_payer`) | Реквизиты для документов и счетов платформы | TEN-002, BR-008 |
| ПМД-08 | `data_exports.status` | Фиксированный набор `pending`, `processing`, `ready`, `failed`, `expired` + `CHECK` | Единые статусы экспорта | TEN-011, SET-013, AUD-005 |
| ПМД-09 | `platform.features` | Новые коды: `fiscalization`, `kaspi_pay`, `automations`, `tasks`, `document_signature`, `advanced_reports`, `sso`, `bi_export` | Матрица функций тарифов (SUB §3.2) | SUB-008 |
| ПМД-10 | `subscriptions` | `+ scheduled_change jsonb NULL` (`{plan_code, billing_period, branches_count, extra_doctors, effective_at}`) | Понижение тарифа с начала следующего периода | SUB-012 |
| ПМД-11 | `branches`, `rooms` | `UNIQUE (organization_id, code) WHERE code IS NOT NULL AND archived_at IS NULL`; `rooms`: `UNIQUE (branch_id, name) WHERE archived_at IS NULL` | Уникальность кода филиала (номера документов) и имени кабинета | BR-002, BR-005 |
| ПМД-12 | `platform.public_holidays` (новая) | `country_code`, `date`, `name jsonb` (i18n), `is_working_day_transfer bool` | Предложение праздников при закрытиях филиала, пакет страны | BR-007, I18N-009 |
| ПМД-13 | `employees` | `+ iin_hash bytea NULL` (HMAC, как у пациентов SEC-091), `UNIQUE (organization_id, iin_hash) WHERE archived_at IS NULL`; `+ fire_reason text NULL` | Уникальность ИИН без расшифровки, причина увольнения | EMP-002, EMP-006 |
| ПМД-14 | `work_schedules.pattern`, `schedule_breaks` | В `pattern.weekly.<day>[]` — `breaks: [{from,to,reason}]`, в `pattern.cycle` — `breaks[]`; `schedule_breaks`: `+ source` (`generated`/`manual`), `+ schedule_id NULL`, `+ branch_id` | Повторяющиеся перерывы из шаблона, генерация вместе со сменами | EMP-007, EMP-008, EMP-010 |
| ПМД-15 | `files.category` | `+ employee_document` (доступ только `staff.employee.manage`) | Скан сертификата специалиста, кадровые документы | EMP-016 |
| ПМД-16 | `calendar_feed_tokens` (новая) | `membership_id`, `token_hash` UNIQUE, `created_at`, `revoked_at`, `last_used_at` | iCal-ссылка «Мой график» без ПДн пациентов | EMP-017 (Could · B) |
| ПМД-17 | `invoice_items` | `+ assistant_id uuid NULL` (FK `employees`) | Процент ассистенту от строк, где он участвовал | EMP-104 |
| ПМД-18 | `memberships` | `+ ui_preferences jsonb NOT NULL DEFAULT '{}'` (≤ 16 КБ; `start_screen`, `theme`, `density`, `calendar`, `dashboard_variant`, `quiet_hours` — см. ПМД-23) | Синхронизация настроек интерфейса между устройствами (= screen-map §23, frontend FE-P1; FE-P1 предлагает `users`, здесь — на членство, т.к. стартовый экран зависит от ролей в организации) | SET-003, AUTH-003, AUTH-011, DASH-001 |
| ПМД-19 | `platform.permissions` (каталог, user-roles.md) | Новое право `org.settings.security` (O, org; `is_sensitive=true`) для групп `access` и `security` | Управляющий не меняет модель прав и политику безопасности | SET-004, SET-006 |
| ПМД-20 | `organizations.settings` | Ключи `security.session_max_days`, `security.allowed_ip_ranges` (C) в Zod `OrganizationSettings` | Политика сессий и ограничение по IP | SET-006 |
| ПМД-21 | `branches` | `+ settings_overrides jsonb NOT NULL DEFAULT '{}'` (только ключи с признаком `branch_overridable` в схеме) | Переопределение настроек на филиал | SET-007 |
| ПМД-22 | `dictionary_items` (новая) | std, arch; `type` (`refusal_reasons`, `patient_tags`, `absence_types`, …), `code` NULL, `name jsonb`, `color`, `sort`, `is_system`; `UNIQUE (organization_id, type, (name->>'ru')) WHERE archived_at IS NULL` | Единое хранение мелких справочников без своей таблицы | SET-008 |
| ПМД-23 | `memberships.ui_preferences.quiet_hours` | `{from:"22:00", to:"08:00"}` | Тихие часы для push и email | SET-009 |
| ПМД-24 | `employee_absences` | `+ approved_by uuid NULL`, `+ approved_at timestamptz NULL`, `+ cancel_reason text NULL`, `+ all_day bool NOT NULL DEFAULT true`; `EXCLUDE USING gist (organization_id WITH =, employee_id WITH =, period WITH &&) WHERE status IN ('planned','approved')` | Согласование отсутствий, запрет пересечения | EMP-011 |
| ПМД-25 | `dashboard_alert_rules` (новая) | std; `membership_id`, `metric_code` (M01…M38), `branch_ids uuid[]`, `window` (`day`/`week`/`month`), `operator`, `threshold numeric`, `channels text[]`, `last_triggered_at` | Пороговые уведомления по метрикам | DASH-009 |
| ПМД-26 | `platform.audit_actions` (новая, справочник платформы) | `code` PK, `group`, `name jsonb`, `is_sensitive_read bool`, `retention_class` | Каталог действий для фильтров, локализации и проверки (запрет незарегистрированных `action`) | AUD-001, AUD-003 |
| ПМД-27 | `data_exports` | `scope` + `audit`; `format` + `csv`, `jsonl`, `pdf` (отчёт AUD-004); `+ filters jsonb`, `+ row_count int` | Экспорт журнала аудита и разделов с фильтрами | AUD-005, SET-013 |
| ПМД-28 | Платформенный API `apps/platform-admin` | `POST /platform/v1/support/sessions` (вне `/api/v1` клиники), claim `act` в access-токене поддержки | Вход поддержки по гранту | AUD-007 |
| ПМД-29 | api-specification §1.7 | Новый код `403 SUPPORT_SESSION_RESTRICTED` (`details.action`) | Отличать запреты сессии поддержки от отсутствия права | AUD-007, SET-013 |
| ПМД-30 | `organizations` | `+ legal_hold_until timestamptz NULL`, `+ legal_hold_reason text NULL` (меняет только платформа) | Запрет удаления данных/журналов при требовании органов | AUD-011, TEN-012 |
| ПМД-31 | `platform.cities` (новая) | `country_code`, `name jsonb`, `timezone`, `region` | Подсказка часового пояса по городу при регистрации и создании филиала | I18N-004, AUTH-001, BR-002 |
| ПМД-32 | `platform.country_packs` (новая) | `country_code` PK, `currency`, `phone_prefix`, `locales text[]`, `default_timezone`, `formats jsonb`, `national_id_type`, `fiscal_rules jsonb`, `enabled bool` | Добавление страны без изменения кода | I18N-009 |
| ПМД-33 | Зарплата (database-design §5.4) | `payroll_payouts`: `+ method` (`cash`/`bank`), `+ reference text`, `+ reverses_payout_id`; `payroll_accruals`: `+ correction_of_period_id NULL`; `payroll_periods`: `+ approved_by`, `+ approved_at`; `payroll_schemes.params`: ключи `deduct_discounts`, `deduct_lab`, `assistant_of_doctor`, `hourly_rate`; `employees`: `+ document_id text NULL` (B) | Корректировки прошлых периодов, способ выплаты, утверждение, вычеты | EMP-101…EMP-108 |
| ПМД-34 | `organizations.settings` | Ключи `staff.absences_require_approval` (bool, `true`), `locale.date_format`, `locale.time_format`, `locale.week_start`, `locale.name_order` | Настройки согласования отсутствий и форматов | EMP-011, I18N-003 |
