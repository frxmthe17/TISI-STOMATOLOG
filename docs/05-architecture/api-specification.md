# API Specification — REST API v1

> Статус: v1.0 (2026-12-06). Часть 1 — общие правила (обязательны для всех endpoint). Часть 2 — endpoint по модулям. Имена полей совпадают с [database-design.md](database-design.md) (snake_case в JSON), коды прав — с [../03-product/user-roles.md](../03-product/user-roles.md).
> Машиночитаемая спецификация OpenAPI 3.1 генерируется из Zod-схем пакета `@tisi/contracts` (`/api/v1/openapi.json`, Swagger UI — только на dev/staging).

# Часть 1. Общие правила

## 1.1. Почему REST

REST + JSON: простые кэшируемые GET, понятные коды ошибок, OpenAPI-генерация клиента для Vue и для партнёров, вебхуки. GraphQL отвергнут: усложняет авторизацию на уровне полей/строк и rate limiting, преимуществ для нашего набора экранов нет. Для real-time — WebSocket-канал событий (§1.14), а не подписки GraphQL.

## 1.2. Базовые URL и версионирование

| Назначение | URL |
|---|---|
| API кабинета | `https://api.tisi.kz/api/v1/...` (ячейка KZ; для других стран — `api.<cell>.tisi.app`) |
| Публичная онлайн-запись | `https://api.tisi.kz/public/v1/booking/{org_slug}/...` |
| Вебхуки входящие (провайдеры) | `https://api.tisi.kz/hooks/{provider}/{connection_id}` |
| WebSocket | `wss://api.tisi.kz/ws` (Socket.IO, namespace `/app`) |

- Версия — в пути (`/v1`). Обратно совместимые изменения (новые поля, новые endpoint, новые значения enum, помеченные в схеме как расширяемые) — без смены версии. Несовместимые — `/v2`, старая версия поддерживается ≥ 12 месяцев, ответы старой версии содержат заголовки `Deprecation: true` и `Sunset: <date>`.
- Клиенты обязаны игнорировать неизвестные поля.

## 1.3. Аутентификация

- **Access token**: JWT (EdDSA/Ed25519), TTL 15 минут, хранится **только в памяти** SPA, передаётся `Authorization: Bearer <token>`. Claims: `sub` (user_id), `sid` (session_id), `org` (активная организация), `mid` (membership_id), `amr` (`pwd`, `mfa`), `iat`, `exp`. Права в токен не кладём (меняются) — берутся из кэша по `mid`.
- **Refresh token**: непрозрачная случайная строка 256 бит, cookie `__Host-tisi_rt` (`HttpOnly; Secure; SameSite=Strict; Path=/`), TTL 30 дней скользящий, абсолютный предел сессии 90 дней. Ротация при каждом `POST /auth/refresh`; повторное использование старого токена → отзыв всей сессии и событие `token_reuse_detected`.
- **CSRF**: refresh-эндпоинт принимает только `SameSite=Strict` cookie + заголовок `X-Requested-With: tisi-web`; остальные эндпоинты используют Bearer-токен из памяти (не cookie) → классический CSRF неприменим.
- **Смена организации**: `POST /auth/switch-organization` выдаёт новый access token с другим `org`/`mid`.
- **API-ключи** (Enterprise, этап C): `Authorization: Bearer tisi_live_<prefix>_<secret>`, scope-ограничения, без доступа к медицинскому содержимому, если не выдано явно.
- **Публичная онлайн-запись**: без авторизации, защита — rate limit, Turnstile/hCaptcha-подобная проверка, SMS/WhatsApp OTP по настройке.

## 1.4. Контекст арендатора и филиала

- Организация определяется **только** из токена (`org`). Никогда — из тела запроса или query. Любой `organization_id` в теле игнорируется.
- Филиал: заголовок `X-Branch-Id` — текущий выбранный филиал (для значений по умолчанию и фильтров). Для операций, создающих объекты филиала, `branch_id` передаётся в теле явно и проверяется на доступность членству.
- Объект другой организации → `404 NOT_FOUND` (не 403).

## 1.5. Формат запросов и ответов

- `Content-Type: application/json; charset=utf-8`. Даты-время — ISO 8601 с зоной (`2026-12-07T10:00:00+05:00`), сервер отвечает в UTC (`Z`) + для объектов филиала добавляет `timezone`. Даты — `YYYY-MM-DD`. Деньги — **строки** с двумя знаками (`"15000.00"`) + `currency`, чтобы не терять точность в JS.
- Ресурс отдаётся объектом без обёртки: `GET /patients/{id}` → `{...patient}`.
- Списки:

```json
{
  "data": [ { "id": "0193f0c2-…", "last_name": "Ахметова" } ],
  "page": { "next_cursor": "eyJpZCI6IjAxOTMifQ", "has_more": true, "limit": 50 },
  "meta": { "total": 1284 }
}
```

`meta.total` возвращается только если запрошено `?include_total=true` (дорогой COUNT).

## 1.6. Пагинация, фильтрация, сортировка

- **Курсорная** пагинация по умолчанию: `?limit=50&cursor=<opaque>`; `limit` 1–200 (по умолчанию 50). Курсор кодирует значения ключа сортировки + `id` (keyset pagination) — стабильна при вставках.
- Для экранов с номерами страниц (таблицы отчётов) допускается `?page=3&limit=50` (offset), только на эндпоинтах, где это явно указано.
- Фильтры — плоские query-параметры: `?status=scheduled,confirmed&doctor_id=…&date_from=2026-12-01&date_to=2026-12-31&q=ахмет`. Множественные значения — через запятую. Диапазоны — `_from`/`_to`. Полнотекстовый поиск — `q`.
- Сортировка: `?sort=-created_at,last_name` (минус — по убыванию). Допустимые поля сортировки перечислены у каждого endpoint; неизвестное поле → `400 VALIDATION_ERROR`.
- Разреженные поля и связи: `?fields=id,last_name,phone_primary`, `?expand=patient,doctor` (только перечисленные в спецификации связи).

## 1.7. Ошибки

Единый формат (RFC 9457 Problem Details, расширенный):

```json
{
  "type": "https://docs.tisi.kz/errors/APPOINTMENT_CONFLICT",
  "title": "Время уже занято",
  "status": 409,
  "code": "APPOINTMENT_CONFLICT",
  "detail": "У врача Иванова А. уже есть запись 07.12.2026 10:00–10:45",
  "request_id": "req_01JF3K…",
  "errors": [],
  "details": { "conflicts": [ { "appointment_id": "…", "resource": "doctor", "period": ["2026-12-07T05:00:00Z", "2026-12-07T05:45:00Z"] } ] }
}
```

- `title`/`detail` локализуются по `Accept-Language` (ru, kk, en). Клиент ориентируется на `code`.
- Ошибки валидации: `422 VALIDATION_ERROR`, `errors: [{ "field": "phone", "code": "invalid_phone", "message": "…" }]`. `400` — только для синтаксически неверного запроса (битый JSON, неизвестный параметр сортировки).
- В ответах **никогда** нет стектрейсов, SQL, имён внутренних маршрутов фреймворка (в отличие от OdontoFlow, который возвращает отладочный текст Laravel).

Общие коды:

| HTTP | code | Когда |
|---|---|---|
| 400 | `BAD_REQUEST` | Неразбираемый запрос |
| 401 | `UNAUTHENTICATED` | Нет/просрочен access token |
| 401 | `MFA_REQUIRED` | Требуется второй фактор |
| 403 | `FORBIDDEN` | Нет права; `details.required_permission` |
| 403 | `FEATURE_NOT_IN_PLAN` | Функция не входит в тариф; `details.feature`, `details.required_plan` |
| 403 | `SUBSCRIPTION_INACTIVE` | Подписка приостановлена (разрешены только чтение и экспорт) |
| 404 | `NOT_FOUND` | Нет объекта или он в другой организации |
| 409 | `VERSION_CONFLICT` | Не совпала `version` (оптимистичная блокировка); `details.current` — актуальный объект |
| 409 | `APPOINTMENT_CONFLICT` | Пересечение по врачу/креслу/пациенту |
| 409 | `IDEMPOTENCY_KEY_REUSED` | Тот же ключ с другим телом |
| 409 | `STATE_CONFLICT` | Недопустимый переход статуса; `details.from`, `details.to`, `details.allowed` |
| 422 | `VALIDATION_ERROR` | Ошибки полей |
| 422 | `BUSINESS_RULE_VIOLATION` | Нарушение правила; `details.rule` (напр. `LAST_OWNER`, `SOD_VIOLATION`, `REFUND_EXCEEDS_PAYMENT`, `RECORD_LOCKED`) |
| 423 | `LOCKED` | Учётная запись временно заблокирована |
| 429 | `RATE_LIMITED` | Превышен лимит; заголовок `Retry-After` |
| 500 | `INTERNAL` | Непредвиденная ошибка (только `request_id`) |
| 503 | `MAINTENANCE` | Плановые работы |

## 1.8. Конкурентные изменения (оптимистичная блокировка)

- Каждый изменяемый ресурс возвращает поле `version` и заголовок `ETag: "v<version>"`.
- `PATCH`/`PUT`/переходы статусов требуют `If-Match: "v<version>"` (или поле `version` в теле). Несовпадение → `409 VERSION_CONFLICT` с актуальным объектом; фронтенд показывает «Запись изменил(а) <кто> в <когда>» и предлагает «Обновить» или «Перезаписать мои изменения» (если пользователь подтверждает — повтор с новой версией).

## 1.9. Идемпотентность

- Заголовок `Idempotency-Key: <uuid>` **обязателен** для: `POST /payments`, `POST /refunds`, `POST /invoices/{id}/issue`, `POST /appointments`, `POST /public/v1/booking/*/requests`, `POST /messages`, `POST /cash-shifts/*`. Рекомендован для любых POST.
- Ключ хранится 24 часа в рамках организации. Повтор с тем же телом → тот же ответ (статус и тело) с заголовком `Idempotent-Replayed: true`. Повтор с другим телом → `409 IDEMPOTENCY_KEY_REUSED`. Параллельный повтор, пока первый в обработке → `409` с `code: REQUEST_IN_PROGRESS` и `Retry-After: 1`.

## 1.10. Rate limiting

Алгоритм — скользящее окно в Redis. Заголовки ответа: `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`.

| Область | Лимит |
|---|---|
| `POST /auth/login` | 5 попыток / 15 мин на пару (email, IP) и 20 / 15 мин на IP; после 10 неудач подряд на аккаунт — блокировка 15 мин (`423 LOCKED`), уведомление владельцу аккаунта на email |
| `POST /auth/password/forgot` | 3 / час на email, 10 / час на IP; ответ всегда одинаковый (нет перечисления аккаунтов) |
| `POST /auth/mfa/verify` | 5 / 5 мин на сессию |
| Аутентифицированный API | 600 запросов / мин на пользователя, 3 000 / мин на организацию |
| Тяжёлые (отчёты, экспорт) | 30 / мин на пользователя; экспорт полный — 1 / сутки на организацию |
| Публичная онлайн-запись | 60 / мин на IP для чтения слотов; 5 заявок / час на IP и 3 / сутки на номер телефона |
| OTP по SMS/WhatsApp | 3 / 10 мин на номер, 10 / сутки на номер |

## 1.11. Загрузка файлов

Двухшаговая прямая загрузка в S3 (файлы не проходят через API-сервер):

1. `POST /files/upload-url` → `{ file_id, upload_url, headers, expires_at }` (presigned PUT, 15 мин; ограничения `content-type` и `content-length-range` в подписи).
2. Клиент `PUT` в хранилище.
3. `POST /files/{file_id}/complete` → сервер проверяет размер/хэш, ставит задачу антивирусной проверки и генерации превью; статус `uploading → ready` (или `infected`). Привязка к сущности — `POST /attachments`.
4. Скачивание: `GET /files/{id}/download-url` → presigned GET на 5 минут, каждое получение пишется в аудит (`file.downloaded`).

Лимиты: изображение ≤ 25 МБ, PDF ≤ 50 МБ, DICOM/CBCT-архив ≤ 2 ГБ (multipart upload, этап C). Разрешённые MIME — белый список: `image/jpeg`, `image/png`, `image/webp`, `image/heic`, `application/pdf`, `application/dicom`, `application/zip` (только для DICOM).

## 1.12. Локализация

`Accept-Language: ru|kk|en` — язык сообщений об ошибках и i18n-полей (`name` услуг возвращается как объект `{"ru":"…","kk":"…"}` и дополнительное поле `name_localized`).

## 1.13. Вебхуки исходящие (этап C, Enterprise)

- Подписка: `POST /webhook-endpoints { url, events[] }`. События: `patient.created`, `patient.updated`, `appointment.created`, `appointment.updated`, `appointment.status_changed`, `invoice.issued`, `payment.completed`, `refund.completed`, `lead.created`, `treatment_plan.accepted`.
- Доставка: `POST` JSON `{ id, type, created_at, organization_id, data }`, заголовки `Tisi-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, t + "." + body)>`, `Tisi-Event-Id`. Получатель отвечает 2xx за ≤ 10 с.
- Повторы: экспоненциально 1 мин → 5 мин → 30 мин → 2 ч → 6 ч → 24 ч (6 попыток), затем endpoint помечается `failing`, владелец получает уведомление. Порядок не гарантируется; получатель дедуплицирует по `Tisi-Event-Id`.
- Медицинское содержимое в вебхуки не включается — только идентификаторы и метаданные.

## 1.14. Real-time (WebSocket)

- Подключение: Socket.IO `wss://api.tisi.kz/ws`, `auth: { token: <access token> }`; при истечении токена сервер разрывает соединение с `reason: token_expired`, клиент обновляет токен и переподключается.
- Комнаты: `org:{org_id}:branch:{branch_id}:calendar:{date}`, `org:{org_id}:user:{membership_id}` (личные уведомления), `org:{org_id}:patient:{patient_id}` (открытая карточка — для предупреждения о параллельном редактировании).
- Клиент подписывается: `emit('subscribe', { room: 'calendar', branch_id, date_from, date_to })`; сервер проверяет права и вступает в соответствующие комнаты.
- События (сервер → клиент): `appointment.created|updated|status_changed|deleted` с полным объектом записи в формате API; `notification.created`; `booking_request.created`; `patient.locked_by` (кто редактирует карточку). Каждое событие содержит `version` — клиент игнорирует события с версией ≤ имеющейся.
- WebSocket — только канал уведомлений; все изменения — через REST. После переподключения клиент перезапрашивает видимый диапазон календаря (`GET /appointments/calendar`), чтобы не потерять события, пришедшие во время разрыва.

## 1.15. Права в спецификации

У каждого endpoint указаны: требуемое право (`permission`), применимый scope и требуемая функция тарифа (`feature`, если есть). В OpenAPI — расширения `x-permission`, `x-feature`, `x-audit` (какое действие пишется в аудит).

## 1.16. Соглашения о путях

- Ресурсы во множественном числе, kebab-case: `/treatment-plans`, `/cash-shifts`.
- Вложенность ≤ 2 уровней: `/patients/{id}/dental-chart`, `/treatment-plans/{id}/items`.
- Действия, не сводимые к CRUD, — подресурс-глагол через `POST`: `/appointments/{id}/cancel`, `/medical-records/{id}/sign`, `/invoices/{id}/issue`.
- `DELETE` используется только для объектов без юридического значения (черновики, теги, шаблоны); для мастер-данных — `POST /{id}/archive` и `/restore`.

# Часть 2. Endpoint по модулям

Разделы ниже — по группам модулей. В каждой группе: таблица endpoint (метод, путь, назначение, право), затем подробности по ключевым endpoint (request, response, ошибки).

Каталоги endpoint вынесены в отдельные файлы папки [`api/`](api/), по одному на часть PRD. Правила части 1 в них не повторяются и действуют полностью.

| Группа | Файл | Модули и требования | Endpoint (≈) | Основные ресурсы | Специфичные коды ошибок | Real-time и вебхуки |
|---|---|---|---|---|---|---|
| 01 Платформа | [api/01-platform.md](api/01-platform.md) | AUTH, TEN, SUB, BR, RBAC, EMP (графики, отсутствия), SET, DASH, AUD, I18N — [PRD 01](../03-product/prd/01-platform.md) | 156 | `/auth`, `/organization`, `/subscription`, `/branches`, `/chairs`, `/rooms`, `/roles`, `/memberships`, `/invitations`, `/employees`, `/schedules`, `/shifts`, `/absences`, `/settings`, `/imports`, `/data-exports`, `/dashboard`, `/audit-logs`, `/support-access`; админка платформы — `/platform/*` (§12, вне `/api/v1` клиники) | §0.1 | §11 |
| 02 Запись и пациенты | [api/02-scheduling-patients.md](api/02-scheduling-patients.md) | CAL, WL, BOOK, PAT, NOTIF — [PRD 02](../03-product/prd/02-scheduling-patients.md) | 148 | `/appointments`, `/waitlist`, `/patients`, `/booking-*`, `/public/*`, `/messages`, `/message-templates`, `/message-channels`, `/automation-rules` | в описаниях endpoint | §8 входящие вебхуки `/hooks/*`, §9 WebSocket |
| 03 Клиника | [api/03-clinical.md](api/03-clinical.md) | DENT, MED, TP, SVC, DOC, FILE — [PRD 03](../03-product/prd/03-clinical.md) | 132 | `/patients/{id}/dental-chart`, `/medical-records`, `/performed-procedures`, `/treatment-plans`, `/services`, `/price-lists`, `/documents`, `/files`, `/signatures` | §11 | в описаниях endpoint |
| 04 Финансы и операции | [api/04-finance-operations.md](api/04-finance-operations.md) | FIN, INT-101…, INV, CRM, REP, LAB, EMP-101… (зарплата) — [PRD 04](../03-product/prd/04-finance-operations.md) | 144 | `/invoices`, `/payments`, `/refunds`, `/cash-*`, `/fiscal-*`, `/expenses`, `/warehouses`, `/stock-*`, `/leads`, `/pipelines`, `/tasks`, `/recalls`, `/reports`, `/lab-orders`, `/payroll` | §9 | §9 |

Число endpoint подсчитано по уникальным парам «метод + путь» на 07.12.2026 и приблизительно: один путь может описываться в нескольких местах файла.

## 2.1. Правила для каталогов модулей

1. **Пути.** В api/01 пути записаны полностью (`/api/v1/auth/login`), в api/02–04 — относительно базы `/api/v1` (`/appointments`). Это одно и то же; в OpenAPI все пути относительны `servers[0].url = /api/v1`.
2. **Владелец ресурса.** Каждый ресурс описан в одном каталоге. Если другой модуль вызывает этот ресурс (например, `POST /invoices` из карточки визита), он ссылается на каталог-владелец, а не описывает endpoint заново. Подресурсы пациента (`/patients/{id}/…`) описаны в каталоге того модуля, к которому относятся данные: формула — в 03, финансы пациента — в 04, карточка — в 02.
3. **Коды ошибок.** Новые коды из каталогов модулей (`SUPPORT_SESSION_RESTRICTED`, значения `details.rule` клинического контура и др.) переносятся в общий реестр `packages/contracts/errors.yaml` и в таблицу §1.7 до начала реализации модуля. Код не может иметь разный смысл в разных каталогах.
4. **WebSocket-события.** Имена событий — `<ресурс>.<действие>` (`appointment.updated`). Перечни ведутся в каталогах модулей, общий транспорт и комнаты — §1.14.
5. **Изменения.** Изменение endpoint делается в одном pull request с PRD и database-design.md (см. [../README.md](../README.md), «Правила работы с документацией»). Ломающее изменение допустимо только в новой версии API (§1.2).

## 2.2. Открытые вопросы каталогов

Вопросы ведутся в конце каждого каталога: api/01 §13, api/02 §10, api/03 §12, api/04 §9–10. Сквозные:
- перенести дополнительные коды ошибок из каталогов в §1.7 (api/01 §0.1, api/03 §11, api/04 §9);
- добавить в §1.10 лимит экспорта разделов (SET-013: 10 в сутки), см. PRD 01 §12 п. 9.
