# Интеграции — архитектура, провайдеры, локальная доступность

> Статус: v1.0 (2026-12-06). Владелец: CTO / архитектор решений.
> Связанные документы: [system-architecture.md](system-architecture.md) (очереди, cron, ячейки), [backend-architecture.md](backend-architecture.md) (модули, «Предложения к модели данных» DMP-xx), [multi-tenancy.md](multi-tenancy.md), [database-design.md](database-design.md) (§12 финансы, §14 коммуникации, §15 файлы, §17 интеграции), [api-specification.md](api-specification.md) §1.2, §1.9, §1.13, [../decision-log.md](../decision-log.md) D-003, D-005, D-011, D-012, D-013, [../06-security/data-protection.md](../06-security/data-protection.md).
> Источники цен и рынка: [../../research/raw-market.md](../../research/raw-market.md) (§3.2, §3.4, §7.1–7.6), [../../research/raw-dentist-plus.md](../../research/raw-dentist-plus.md) (§18–19).
> Пометки достоверности: **[подтверждено]** (есть в research со ссылкой), **[заявление вендора]**, **[гипотеза]** (нужно проверить), **[нет данных в research]**. Юридические утверждения помечены «⚖ требует подтверждения юристом (research/raw-legal.md ещё не готов)».

## 1. Принципы

1. **Каждая интеграция — адаптер за интерфейсом.** Доменные модули (`MessagingModule`, `PaymentsModule`, `FiscalModule`, `TelephonyModule`, `RegulatoryModule`, `FilesModule`, `ImportExportModule`, `AiModule`) зависят от интерфейса провайдера, а не от SDK. Конкретная реализация выбирается по `message_channels.provider` / `integration_connections.type` во время выполнения через `ProviderRegistry`.
2. **Никаких синхронных вызовов внешних систем в HTTP-запросе пользователя**, кроме двух осознанных исключений: (а) создание QR/счёта Kaspi при нажатии кассиром «Оплатить Kaspi» (пользователь ждёт QR, таймаут 8 с, при сбое — фолбэк на ручной режим), (б) click-to-call (инициирование звонка, таймаут 5 с). Всё остальное — через outbox → BullMQ (см. [system-architecture.md](system-architecture.md) §«Очереди»).
3. **Входящие вебхуки сначала сохраняются, потом обрабатываются** (DMP-05): API отвечает провайдеру `200` за < 300 мс после проверки подписи и записи сырого события; бизнес-обработка — в очереди `webhooks-inbound`.
4. **Идемпотентность на обоих концах**: исходящие — ключ идемпотентности провайдеру (где поддерживается) + наш `dedupe_key` / `idempotency_key` / `external_ref` UNIQUE; входящие — `UNIQUE (provider, external_event_id)` в `inbound_webhook_events` и `processed_events` (DMP-01) у обработчика.
5. **Секреты только в `config_encrypted`** (AES-256-GCM, ключ данных организации из DMP-10, обёрнутый мастер-ключом KMS ячейки). В логи, аудит, ответы API секреты не попадают никогда; в UI показывается только маска (`••••3f9a`).
6. **Резидентность.** ПДн пациентов покидают ячейку только туда, где это неизбежно по природе интеграции (Meta для WhatsApp, Telegram, ИИ-анализ за рубежом) и только после явного решения клиники и, где нужно, согласия пациента. Каждая такая интеграция помечена в матрице (§19) флагом «трансграничная передача». ⚖ Требует подтверждения юристом (research/raw-legal.md ещё не готов): Закон РК «О персональных данных и их защите» (требование хранения в базе на территории РК и условия трансграничной передачи).
7. **Две модели подключения каналов** (D-011): собственный аккаунт клиники у провайдера (мы не наценяем) или платформенный пакет `provider='platform_default'` по себестоимости +30% с предоплаченным балансом.
8. **Деградация без потери данных.** Сбой провайдера никогда не блокирует приём пациента: оплата фиксируется, чек ставится в очередь; сообщение уходит по каскаду или помечается `failed` с уведомлением `integration.error`.

## 2. Каталог интеграций и этапы

| # | Интеграция | Модуль | Этап | MoSCoW | Раздел |
|---|---|---|---|---|---|
| 1 | Email: системные письма сотрудникам | AuthModule / MembershipsModule → `mail-system` | A | Must | §6.6 |
| 2 | Email пациентам | MessagingModule | A | Should | §6.6 |
| 3 | SMS-шлюзы (Mobizon, SMSC, kazinfoteh) | MessagingModule | A | Must | §6.4 |
| 4 | WhatsApp Business Platform (Cloud API, официальный) | MessagingModule | A | Must | §6.2 |
| 5 | Неофициальные WhatsApp-шлюзы / Wazzup | MessagingModule | B | Could (с предупреждением) | §6.3 |
| 6 | Telegram-бот | MessagingModule | A | Should | §6.5 |
| 7 | Kaspi QR — ручная фиксация оплаты | PaymentsModule | A | Must | §7.1 |
| 8 | Kaspi Pay API (QR/счёт с автоподтверждением) | PaymentsModule | B | Should | §7.1 |
| 9 | Эквайринг Halyk / Forte (POS-терминал — ручной ввод; e-commerce — ссылки на оплату) | PaymentsModule | A (POS вручную) / B–C (API) | Must / Could | §7.2 |
| 10 | Онлайн-ККМ / ОФД (Webkassa, ReKassa) | FiscalModule | A | Should (Must для продаж в KZ к концу A) | §8 |
| 11 | Телефония (Binotel, Zadarma, Beeline Cloud PBX, Sipuni) | TelephonyModule | B | Should | §9 |
| 12 | 1С:Бухгалтерия для Казахстана — выгрузка | ImportExportModule | B | Should | §10 |
| 13 | Агрегаторы записи (2GIS, DOQ.kz-подобные, Google Business Profile) | BookingModule / IntegrationsModule | B–C | Could | §11 |
| 14 | ЭЦП: NCALayer (НУЦ РК), eGov mobile | SignaturesModule | B (REG) | Must для REG | §12 |
| 15 | Национальные системы здравоохранения (ЭПЗ/ЕПС/DAMUMED) | RegulatoryModule | REG/B | Must для REG, объём TBC | §13 |
| 16 | Объектное хранилище S3 в РК | FilesModule | A | Must | §14 |
| 17 | Оборудование: DICOM-просмотр, мосты рентген-ПО (VistaSoft, Sidexis…), интраоральные камеры | FilesModule (+ `tisi-bridge`) | B (мост, камеры) / C (DICOM) | Should / Could | §15 |
| 18 | ИИ-анализ снимков (Diagnocat-подобный) | AiModule | C | Could | §16 |
| 19 | Публичный API и исходящие вебхуки | IntegrationsModule | C | Should (Enterprise) | §17 |

## 3. Архитектура интеграционного слоя

```mermaid
flowchart LR
  subgraph Cell["Ячейка kz1 (ДЦ в РК)"]
    direction LR
    SPA["apps/web\n(кабинет)"] -->|REST| API
    BOOK["apps/booking"] -->|/public/v1| API
    subgraph API["процесс api"]
      HOOKS["/hooks/{provider}/{connection_id}\nWebhookIngressController"]
      CTRL["Контроллеры модулей"]
    end
    subgraph WK["процесс worker"]
      RELAY["OutboxRelay"]
      Q1["messages-whatsapp / -sms /\n-telegram / -email / mail-system"]
      Q2["payments / fiscal"]
      Q3["webhooks-inbound"]
      Q4["telephony / regulatory /\nintegrations-sync / ai-analysis"]
      Q5["files-process / pdf-render"]
      REG["ProviderRegistry\n(адаптеры)"]
    end
    PG[("PostgreSQL 18\noutbox_events, inbound_webhook_events,\nintegration_connections, message_channels")]
    S3[("S3 в РК\nфайлы, записи звонков")]
    CLAM["clamav"]
    GOT["gotenberg"]
    CTRL -->|tx: бизнес-строка + outbox| PG
    HOOKS -->|verify + INSERT| PG
    HOOKS -->|enqueue| Q3
    RELAY -->|SKIP LOCKED| PG
    RELAY --> Q1 & Q2 & Q4
    Q1 & Q2 & Q3 & Q4 --> REG
    Q5 --> CLAM & GOT & S3
  end
  REG -->|HTTPS| META["Meta WhatsApp Cloud API"]
  REG --> TG["Telegram Bot API"]
  REG --> SMS["SMS: Mobizon / SMSC / kazinfoteh"]
  REG --> SMTP["SMTP-релей"]
  REG --> KASPI["Kaspi Pay"]
  REG --> ACQ["Halyk / Forte e-commerce"]
  REG --> OFD["Webkassa / ReKassa → ОФД → КГД"]
  REG --> PBX["Binotel / Zadarma / Beeline ВАТС"]
  REG --> NHS["Нацсистемы МЗ РК\n(ЭПЗ/ЕПС/DAMUMED — TBC)"]
  REG --> AI["ИИ-провайдер (C)"]
  META & TG & SMS & KASPI & ACQ & OFD & PBX -.->|вебхуки| HOOKS
  BRIDGE["tisi-bridge\n(Windows-агент в клинике)"] -->|presigned PUT| S3
  BRIDGE -->|REST + токен агента| API
  NCAL["NCALayer\n(на ПК врача)"] <-->|wss://127.0.0.1:13579| SPA
```

### 3.1. Модель подключений

| Сущность | Таблица | Что хранит | Область |
|---|---|---|---|
| Канал сообщений | `message_channels` | `channel`, `provider`, `config_encrypted`, `sender_name`, `status` (`active`,`error`,`disabled`), `priority` (порядок каскада), `branch_id NULL` | организация или филиал |
| Прочие интеграции | `integration_connections` | `type` (`kaspi_pay`,`webkassa`,`binotel`,`google_calendar`,`two_gis_booking`,…), `config_encrypted`, `status`, `last_sync_at`, `last_error` | организация; филиал — после DMP-22 |
| Фискальная касса | `fiscal_devices` (DMP-08) ← `cash_registers.fiscal_device_id` | РНМ, ЗНМ, провайдер, состояние смены | касса филиала |
| Сопоставления | `external_resource_mappings` (DMP-18) | наш `entity_type/entity_id` ↔ `external_id` (внутренний номер сотрудника в ВАТС, услуга агрегатора, контрагент 1С) | подключение |
| Привязки мессенджеров | `messenger_bindings` (DMP-28) | пациент ↔ `chat_id` Telegram / `wa_id` | канал |
| Агенты в клинике | `device_agents` (DMP-15) | `tisi-bridge`: токен, версия, last_seen | филиал |

Права: подключение и изменение — `org.integrations.manage` (owner, manager); фискальные настройки — `finance.settings.manage`; аудит действий `integration.connected`, `integration.config_changed`, `integration.disconnected` (значения конфигурации в `changes` маскируются).

### 3.2. Хранение учётных данных

```ts
// packages/contracts/src/integrations/config.ts — схема конфигурации на провайдера
export const WhatsAppCloudConfig = z.object({
  waba_id: z.string().regex(/^\d+$/),
  phone_number_id: z.string().regex(/^\d+$/),
  access_token: z.string().min(20),        // system user token (бессрочный) из Embedded Signup
  app_secret: z.string().min(16),          // для X-Hub-Signature-256
  webhook_verify_token: z.string().min(16) // для GET-верификации подписки
});
export type WhatsAppCloudConfig = z.infer<typeof WhatsAppCloudConfig>;
```

```ts
// apps/api/src/modules/integrations/crypto/connection-secrets.service.ts
@Injectable()
export class ConnectionSecretsService {
  constructor(private readonly keys: OrganizationKeyService /* DMP-10 */) {}

  async seal(orgId: string, plain: unknown): Promise<Buffer> {
    const { dek, keyVersion } = await this.keys.currentDek(orgId);  // DEK расшифрован KMS, живёт в памяти ≤ 5 мин
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', dek, iv);
    cipher.setAAD(Buffer.from(`${orgId}:integration`));           // привязка шифртекста к организации
    const body = Buffer.concat([cipher.update(JSON.stringify(plain), 'utf8'), cipher.final()]);
    // формат: [1 байт версия формата][2 байта keyVersion][12 IV][16 tag][body]
    return Buffer.concat([Buffer.from([1]), u16(keyVersion), iv, cipher.getAuthTag(), body]);
  }

  async open<T>(orgId: string, sealed: Buffer, schema: z.ZodType<T>): Promise<T> {
    const keyVersion = sealed.readUInt16BE(1);
    const dek = await this.keys.dekByVersion(orgId, keyVersion);
    const iv = sealed.subarray(3, 15), tag = sealed.subarray(15, 31), body = sealed.subarray(31);
    const d = createDecipheriv('aes-256-gcm', dek, iv);
    d.setAAD(Buffer.from(`${orgId}:integration`)); d.setAuthTag(tag);
    return schema.parse(JSON.parse(Buffer.concat([d.update(body), d.final()]).toString('utf8')));
  }
}
```

Ротация мастер-ключа не требует перешифровки конфигураций (перешифровывается только обёртка DEK); ротация DEK организации — фоновая задача `maintenance`, перешифровывающая `config_encrypted` порциями.

## 4. Общий фреймворк адаптеров (TypeScript)

Все интерфейсы — в `apps/api/src/integrations/contracts/`. Реализации — `apps/api/src/integrations/providers/<provider>/`. Каждая реализация регистрируется в `ProviderRegistry` с дескриптором (код, страны, возможности, Zod-схема конфигурации, верификатор вебхука).

### 4.1. Базовые типы

```ts
export type CountryCode = 'KZ' | 'UZ' | 'KG';
export type Money = { amount: string; currency: 'KZT' | 'UZS' | 'KGS' | 'USD' }; // строка, как в API (§1.5)

export interface ProviderContext {
  organizationId: string;
  connectionId: string;        // message_channels.id | integration_connections.id
  branchId?: string;
  requestId: string;           // корреляция с логами и outbox_events.request_id (DMP-02)
  config: Readonly<unknown>;   // расшифрованная конфигурация; запрещено логировать
  signal: AbortSignal;         // таймаут задачи
  logger: PinoLogger;          // с redaction ПДн
}

export type ProviderErrorKind =
  | 'retryable'          // 5xx, таймаут, сетевой сбой → повтор BullMQ
  | 'rate_limited'       // 429 → повтор через retryAfterMs, не тратит attempts (job.moveToDelayed)
  | 'auth'               // 401/403, отозван токен → канал status='error', уведомление integration.error, без повторов
  | 'invalid_recipient'  // номер не существует / не в WhatsApp → каскад на следующий канал
  | 'policy'             // нарушение политики провайдера (шаблон не одобрен, окно 24 ч закрыто)
  | 'permanent'          // прочая неустранимая ошибка
  | 'not_supported';

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    message: string,
    readonly providerCode?: string,
    readonly retryAfterMs?: number,
    readonly raw?: unknown,      // без ПДн; сохраняется в last_error / response jsonb в усечённом виде
  ) { super(message); }
}

export interface RawWebhookRequest {
  provider: string;
  connectionId: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  query: Record<string, string>;
  rawBody: Buffer;               // подпись проверяется по сырым байтам, ДО JSON.parse
  receivedAt: Date;
  sourceIp: string;
}

export interface WebhookVerifier {
  /** true — подпись валидна. Сравнение — crypto.timingSafeEqual. */
  verify(req: RawWebhookRequest, config: unknown): boolean;
  /** Ответ на challenge-запрос (Meta GET hub.challenge и т.п.), если провайдер его использует. */
  challenge?(req: RawWebhookRequest, config: unknown): { status: number; body: string } | null;
  /** Стабильный ID события провайдера для дедупликации (DMP-05). */
  externalEventIds(payload: unknown): string[];
}

export interface ProviderDescriptor<TConfig = unknown> {
  code: string;                       // 'whatsapp_cloud', 'mobizon', 'webkassa', 'binotel', ...
  kind: 'messaging' | 'payment' | 'fiscal' | 'telephony' | 'accounting' | 'booking'
      | 'signature' | 'national_health' | 'storage' | 'imaging' | 'ai';
  countries: CountryCode[];
  capabilities: readonly string[];    // 'templates', 'delivery_reports', 'inbound', 'refund', 'click_to_call', ...
  configSchema: z.ZodType<TConfig>;
  webhook?: WebhookVerifier;
  crossBorder: boolean;               // данные уходят за пределы ячейки → требуется явное подтверждение клиники
  phase: 'A' | 'B' | 'C' | 'REG';
}

export interface HealthResult { ok: boolean; latencyMs: number; details?: string; balance?: Money }
```

### 4.2. MessagingProvider

```ts
export type MessageChannel = 'sms' | 'whatsapp' | 'telegram' | 'email';
export type MessageChannelProvider =
  'mobizon' | 'smsc' | 'kazinfoteh' | 'whatsapp_cloud' | 'wazzup' | 'telegram_bot' | 'smtp' | 'platform_default';
// 'kazinfoteh' — новое значение для message_channels.provider (см. §21)

export interface OutboundMessagePayload {
  messageId: string;                  // outbound_messages.id — ключ идемпотентности у провайдера
  to: string;                         // E.164 / chat_id / email
  locale: 'ru' | 'kk' | 'en';
  purpose: 'service' | 'marketing';
  body: string;                       // отрендеренный текст (для SMS/Telegram/email)
  whatsappTemplate?: { name: string; language: string; components: WaTemplateComponent[] };
  buttons?: Array<{ id: 'confirm' | 'cancel' | 'reschedule'; title: string }>; // Telegram inline / WA quick replies
  attachments?: Array<{ fileId: string; presignedUrl: string; mime: string; name: string }>;
  subject?: string;                   // email
}

export interface SendResult {
  providerMessageId: string;
  status: 'queued' | 'sent';          // что известно синхронно
  cost?: Money;                       // если провайдер возвращает стоимость
  segments?: number;                  // SMS: число частей
}

export type MessagingWebhookEvent =
  | { type: 'status'; providerMessageId: string; status: 'sent' | 'delivered' | 'read' | 'failed';
      occurredAt: Date; errorCode?: string; cost?: Money }
  | { type: 'inbound'; from: string; body: string; receivedAt: Date; replyToProviderMessageId?: string;
      buttonId?: string; externalUserId?: string; startPayload?: string };

export interface MessagingProvider {
  readonly descriptor: ProviderDescriptor;
  readonly channel: MessageChannel;
  send(ctx: ProviderContext, msg: OutboundMessagePayload): Promise<SendResult>;
  parseWebhook(ctx: ProviderContext, req: RawWebhookRequest): Promise<MessagingWebhookEvent[]>;
  /** Синхронизация одобренных шаблонов (WhatsApp) → message_templates.whatsapp_template_name */
  listTemplates?(ctx: ProviderContext): Promise<Array<{ name: string; language: string; status: string; category: string }>>;
  healthCheck(ctx: ProviderContext): Promise<HealthResult>;
}
```

### 4.3. PaymentProvider

```ts
export interface CreateIntentInput {
  intentId: string;                   // payment_intents.id (DMP-09) — идемпотентность у провайдера
  amount: Money;
  description: string;                // «Оплата по счёту А-000123», без диагнозов
  patientPhone?: string;              // для выставления счёта в приложение Kaspi (если поддерживается)
  expiresInSec: number;               // 600 для QR на кассе, 72 ч для ссылки
  returnUrl?: string;
}
export interface PaymentIntentResult {
  providerRef: string;
  status: 'created' | 'awaiting';
  qrPayload?: string;                 // строка для отрисовки QR на экране кассира/планшете
  paymentUrl?: string;                // ссылка для отправки пациенту
  expiresAt: Date;
}
export type ProviderPaymentStatus = 'awaiting' | 'paid' | 'expired' | 'cancelled' | 'failed';

export interface PaymentProvider {
  readonly descriptor: ProviderDescriptor;
  createIntent(ctx: ProviderContext, input: CreateIntentInput): Promise<PaymentIntentResult>;
  getStatus(ctx: ProviderContext, providerRef: string): Promise<{ status: ProviderPaymentStatus; paidAt?: Date; externalTxnId?: string }>;
  cancelIntent?(ctx: ProviderContext, providerRef: string): Promise<void>;
  refund?(ctx: ProviderContext, input: { refundId: string; externalTxnId: string; amount: Money }): Promise<{ externalRef: string; status: 'completed' | 'pending' }>;
  parseWebhook?(ctx: ProviderContext, req: RawWebhookRequest): Promise<Array<{ providerRef: string; status: ProviderPaymentStatus; externalTxnId?: string; occurredAt: Date }>>;
  /** Реестр операций за день для сверки (комиссия, возвраты) */
  fetchStatement?(ctx: ProviderContext, date: string): Promise<Array<{ externalTxnId: string; amount: Money; fee: Money; type: 'payment' | 'refund' }>>;
}
```

### 4.4. FiscalProvider

```ts
export interface FiscalReceiptInput {
  receiptId: string;                  // fiscal_receipts.id — ExternalCheckNumber у провайдера (идемпотентность)
  type: 'sale' | 'return';
  cashier: { name: string; iin?: string };
  device: { registrationNumber: string; factoryNumber?: string };  // DMP-08
  lines: Array<{ name: string; quantity: string; unitPrice: string; discount: string; total: string;
                 vatRate: string | null; unitCode: string /* 796 = шт., услуга */ ; sectionCode?: number }>;
  payments: Array<{ kind: 'cash' | 'card' | 'mobile'; amount: string }>;  // Kaspi QR → 'mobile'
  customer?: { phone?: string; email?: string; iin?: string };            // для отправки электронного чека
  originalReceipt?: { fiscalSign: string; providerReceiptId: string; issuedAt: Date }; // для возврата
}
export interface FiscalReceiptResult {
  providerReceiptId: string;
  fiscalSign: string;                 // фискальный признак
  ofdUrl: string;                     // ссылка на чек у ОФД (печатается QR-кодом)
  offline: boolean;                   // ККМ в автономном режиме — чек отправится в ОФД позже
  issuedAt: Date;
}
export interface FiscalProvider {
  readonly descriptor: ProviderDescriptor;
  openShift?(ctx: ProviderContext, device: string): Promise<{ shiftNumber: number }>;
  closeShift(ctx: ProviderContext, device: string): Promise<{ zReportNumber: number; zReportUrl?: string }>;
  shiftState(ctx: ProviderContext, device: string): Promise<{ open: boolean; openedAt?: Date; hoursOpen?: number }>;
  issue(ctx: ProviderContext, input: FiscalReceiptInput): Promise<FiscalReceiptResult>;
  findByExternalId(ctx: ProviderContext, receiptId: string): Promise<FiscalReceiptResult | null>; // восстановление после таймаута
  cashInOut?(ctx: ProviderContext, device: string, op: { direction: 'in' | 'out'; amount: string }): Promise<void>;
}
```

### 4.5. TelephonyProvider

```ts
export interface TelephonyProvider {
  readonly descriptor: ProviderDescriptor;
  /** Инициировать звонок: сначала звонит внутренний номер сотрудника, затем — пациенту. */
  clickToCall(ctx: ProviderContext, input: { requestId: string; extension: string; to: string }): Promise<{ providerCallId?: string }>;
  parseWebhook(ctx: ProviderContext, req: RawWebhookRequest): Promise<CallEvent[]>;
  getRecording?(ctx: ProviderContext, providerCallId: string): Promise<{ url: string; mime: string; expiresAt?: Date } | null>;
  listExtensions?(ctx: ProviderContext): Promise<Array<{ extension: string; name: string }>>;
  healthCheck(ctx: ProviderContext): Promise<HealthResult>;
}
export type CallEvent = {
  providerCallId: string;
  phase: 'ringing' | 'answered' | 'ended';
  direction: 'inbound' | 'outbound';
  from: string; to: string;           // E.164 после нормализации libphonenumber
  extension?: string;                 // внутренний номер сотрудника
  occurredAt: Date;
  durationSec?: number; billSec?: number;
  disposition?: 'answered' | 'missed' | 'busy' | 'failed' | 'voicemail';
  recordingAvailable?: boolean;
};
```

### 4.6. AccountingExporter

```ts
export interface AccountingExportInput {
  exportId: string;                   // accounting_exports.id (DMP-17)
  periodFrom: string; periodTo: string;   // YYYY-MM-DD, по branches.timezone
  branchIds: string[];
  include: Array<'sales' | 'payments' | 'refunds' | 'cash_operations' | 'expenses' | 'counterparties' | 'stock_movements'>;
  format: '1c_enterprise_data_xml' | 'csv' | 'xlsx';
}
export interface AccountingExporter {
  readonly descriptor: ProviderDescriptor;
  build(ctx: ProviderContext, input: AccountingExportInput, source: AccountingDataSource): Promise<{ fileId: string; stats: Record<string, number>; warnings: string[] }>;
}
```

### 4.7. BookingAggregatorProvider

```ts
export interface BookingAggregatorProvider {
  readonly descriptor: ProviderDescriptor;
  /** Публикация справочников: филиалы, врачи, услуги (с учётом external_resource_mappings). */
  pushCatalog(ctx: ProviderContext, catalog: BookingCatalog): Promise<{ mapped: number; errors: string[] }>;
  /** Push-модель: отдать агрегатору свободные слоты (или pull — агрегатор зовёт наш endpoint). */
  pushAvailability?(ctx: ProviderContext, slots: AvailabilitySlot[]): Promise<void>;
  /** Входящая запись от агрегатора → booking_requests (source = online_booking, utm.source = aggregator). */
  parseWebhook(ctx: ProviderContext, req: RawWebhookRequest): Promise<AggregatorBookingEvent[]>;
  /** Обратное уведомление агрегатора о подтверждении/отмене. */
  notifyStatus(ctx: ProviderContext, externalBookingId: string, status: 'confirmed' | 'cancelled' | 'completed' | 'no_show'): Promise<void>;
}
```

### 4.8. SignatureProvider

```ts
export type SignatureMethod = 'simple_pin' | 'eds_ncalayer' | 'egov_mobile' | 'patient_tablet'; // = signatures.method

export interface SignatureChallenge {
  challengeId: string;
  payloadHash: string;                // SHA-256 канонического JSON/HTML (medical_record_versions.content_hash, documents.html_hash)
  dataToSign: string;                 // base64 — то, что подписывает NCALayer / eGov mobile
  qrUrl?: string;                     // eGov mobile
  expiresAt: Date;
}
export interface VerifiedSignature {
  method: SignatureMethod;
  signedPayloadHash: Buffer;
  signatureData: Buffer;              // CMS/PKCS#7 (ЭЦП) или PNG (рукописная)
  certificateInfo?: { subjectCn: string; iin?: string; bin?: string; serial: string; issuer: string;
                      validFrom: Date; validTo: Date; ocspStatus: 'good' | 'revoked' | 'unknown'; tsp?: Date };
}
export interface SignatureProvider {
  readonly method: SignatureMethod;
  createChallenge(ctx: ProviderContext, input: { payloadHash: Buffer; signerEmployeeId?: string; signerPatientId?: string }): Promise<SignatureChallenge>;
  verify(ctx: ProviderContext, challengeId: string, signed: { cms?: string; pin?: string; imagePng?: Buffer }): Promise<VerifiedSignature>;
}
```

### 4.9. NationalHealthGateway

```ts
export type NationalSystem = 'epz' | 'eps' | 'damumed' | 'other_kz'; // коды — предварительные, объём подтверждается с МЗ РК/РЦЭЗ

export interface NationalHealthGateway {
  readonly system: NationalSystem;
  /** Проверка/поиск пациента в национальном регистре по ИИН (если разрешено регламентом). */
  lookupPatient?(ctx: ProviderContext, iin: string): Promise<{ found: boolean; externalId?: string; attachedOrg?: string }>;
  /** Отправка документа (запись о визите / форма / услуга). */
  submit(ctx: ProviderContext, sub: { submissionId: string; kind: string; payload: unknown; signatureCms?: string }): Promise<{ externalId: string; accepted: boolean; errors?: Array<{ code: string; message: string }> }>;
  status?(ctx: ProviderContext, externalId: string): Promise<'accepted' | 'rejected' | 'processing'>;
  /** Справочники (МКБ-10 РК, услуги, организации) для синхронизации. */
  fetchDictionary?(ctx: ProviderContext, code: string, since?: Date): Promise<AsyncIterable<unknown>>;
}
```

### 4.10. StorageProvider

```ts
export interface StorageProvider {
  presignPut(input: { bucket: string; key: string; contentType: string; maxBytes: number; sha256?: string; expiresSec: number }): Promise<{ url: string; headers: Record<string, string> }>;
  presignGet(input: { bucket: string; key: string; expiresSec: number; downloadName?: string }): Promise<string>;
  head(bucket: string, key: string): Promise<{ size: number; etag: string; contentType: string } | null>;
  getStream(bucket: string, key: string): Promise<NodeJS.ReadableStream>;
  put(bucket: string, key: string, body: Buffer | NodeJS.ReadableStream, contentType: string): Promise<void>;
  delete(bucket: string, key: string): Promise<void>;
  createMultipart?(bucket: string, key: string, contentType: string): Promise<{ uploadId: string }>;   // CBCT ≤ 2 ГБ (C)
}
```

### 4.11. ImagingBridge и AiImagingProvider

```ts
/** Протокол между сервером и агентом tisi-bridge (агент — клиент, сервер не подключается к ПК клиники). */
export interface ImagingBridgeApi {
  register(pairingCode: string, agentInfo: { hostname: string; version: string; os: string }): Promise<{ agentId: string; token: string }>;
  heartbeat(agentId: string, status: { watchedFolders: number; queueLength: number; lastError?: string }): Promise<{ config: BridgeConfig }>;
  requestUpload(agentId: string, file: { name: string; size: number; sha256: string; mime: string; takenAt?: string; patientHint?: PatientHint; modality?: string }): Promise<{ fileId: string; uploadUrl: string; headers: Record<string, string> }>;
  completeUpload(agentId: string, fileId: string): Promise<{ status: 'matched' | 'needs_matching' }>;
}
export type PatientHint = { cardNumber?: string; lastName?: string; firstName?: string; birthDate?: string; dicomPatientId?: string };

export interface AiImagingProvider {
  readonly descriptor: ProviderDescriptor;      // crossBorder: true, если обработка вне ячейки
  submit(ctx: ProviderContext, input: { analysisId: string; fileUrl: string; modality: 'opg' | 'periapical' | 'cbct' | 'intraoral_photo'; patientAgeYears?: number }): Promise<{ externalStudyId: string }>;
  fetchResult(ctx: ProviderContext, externalStudyId: string): Promise<{ status: 'processing' | 'done' | 'failed'; findings?: AiFinding[]; reportPdfUrl?: string }>;
  parseWebhook?(ctx: ProviderContext, req: RawWebhookRequest): Promise<Array<{ externalStudyId: string; status: 'done' | 'failed' }>>;
}
export type AiFinding = { tooth?: number; surfaces?: string[]; conditionCode: string /* platform.tooth_conditions.code */; confidence: number; bbox?: [number, number, number, number] };
```

### 4.12. Реестр провайдеров

```ts
@Injectable()
export class ProviderRegistry {
  private readonly byCode = new Map<string, { descriptor: ProviderDescriptor; impl: unknown }>();

  register<T>(descriptor: ProviderDescriptor, impl: T) {
    if (this.byCode.has(descriptor.code)) throw new Error(`duplicate provider ${descriptor.code}`);
    this.byCode.set(descriptor.code, { descriptor, impl });
  }

  messaging(code: MessageChannelProvider): MessagingProvider { return this.get(code, 'messaging'); }
  payment(code: string): PaymentProvider { return this.get(code, 'payment'); }
  fiscal(code: string): FiscalProvider { return this.get(code, 'fiscal'); }
  telephony(code: string): TelephonyProvider { return this.get(code, 'telephony'); }

  /** Список для UI «Интеграции» с фильтром по стране организации и фазе, включённой фичефлагом. */
  available(country: CountryCode, enabledPhases: Set<string>) {
    return [...this.byCode.values()].map(v => v.descriptor)
      .filter(d => d.countries.includes(country) && enabledPhases.has(d.phase));
  }

  private get<T>(code: string, kind: ProviderDescriptor['kind']): T {
    const e = this.byCode.get(code);
    if (!e || e.descriptor.kind !== kind) throw new ProviderError('not_supported', `provider ${code}/${kind}`);
    return e.impl as T;
  }
}
```

## 5. Входящие вебхуки (DMP-05)

URL: `POST https://api.tisi.kz/hooks/{provider}/{connection_id}` (api-specification §1.2). `connection_id` — `message_channels.id` или `integration_connections.id`; по нему определяется организация (контекст арендатора ставится **после** проверки подписи, из найденного подключения, а не из тела запроса). Для провайдеров с одним вебхуком на всё приложение (Meta App, Telegram — нет, у Telegram на бота) используется `connection_id = 'app'` и маршрутизация по `phone_number_id` → `message_channels.config` через индекс `external_account_id` (DMP-22).

```mermaid
sequenceDiagram
  autonumber
  participant P as Провайдер
  participant I as api: WebhookIngressController
  participant DB as PostgreSQL
  participant Q as BullMQ webhooks-inbound
  participant W as worker: InboundWebhookProcessor
  participant M as Модуль-владелец (Messaging/Payments/Fiscal/Telephony)
  P->>I: POST /hooks/whatsapp_cloud/app (rawBody, X-Hub-Signature-256)
  I->>DB: SELECT подключение (роль tisi_app, системный lookup без RLS по external_account_id)
  I->>I: verify(rawBody, app_secret) — timingSafeEqual
  alt подпись неверна
    I-->>P: 401 (без тела), метрика webhook_signature_invalid_total, алерт при всплеске
  else верна
    I->>DB: INSERT inbound_webhook_events (provider, connection_id, external_event_id, payload) ON CONFLICT DO NOTHING
    I->>Q: add(job name=provider, jobId=inbound_webhook_events.id)
    I-->>P: 200 OK (< 300 мс)
    Q->>W: job
    W->>DB: SET LOCAL app.organization_id = connection.organization_id
    W->>M: parseWebhook → доменные команды (status update / inbound message / payment paid)
    M->>DB: изменения + outbox_events (в одной транзакции) + processed_events (DMP-01)
    W->>DB: UPDATE inbound_webhook_events SET processed_at, status='processed'
  end
```

| Провайдер | Проверка подлинности | ID события для дедупликации |
|---|---|---|
| WhatsApp Cloud API | `X-Hub-Signature-256: sha256=HMAC(app_secret, rawBody)`; GET-верификация `hub.mode=subscribe&hub.verify_token&hub.challenge` | `statuses[].id + status`, `messages[].id` |
| Telegram Bot API | Заголовок `X-Telegram-Bot-Api-Secret-Token` = `secret_token`, заданный при `setWebhook` | `update_id` |
| SMS (Mobizon/SMSC) | Секрет в пути/параметре + allowlist IP провайдера (если опубликован) [гипотеза: уточнить механизм у каждого провайдера] | `messageId + status` |
| Kaspi Pay | Механизм подписи — ⚠ уточнить по договору/документации Kaspi [нет данных в research]; до уточнения — только опрос статуса (`payments.poll-pending`) | `providerRef + status` |
| Webkassa / ReKassa | Синхронный API, вебхуки не требуются | — |
| Binotel / Zadarma | Секретный ключ в URL + проверка подписи, если провайдер её даёт (у Zadarma — подпись запроса по ключу API [гипотеза]) + allowlist IP | `call_id + event` |
| Агрегаторы | HMAC по секрету подключения (DMP-22 `webhook_secret_encrypted`) | `external_booking_id + version` |

Хранение: `inbound_webhook_events` партиционируется по месяцам, хранится 90 дней (платёжные — 5 лет вместе с `payments.raw_payload`/`subscription_payments.raw_payload`), payload с ПДн доступен только роли `tisi_worker` и в интерфейсе поддержки — маскированно.

## 6. Коммуникации с пациентами

### 6.1. Каскад каналов, согласия и тихие часы

Создание сообщения (`outbound_messages`) происходит в `AutomationModule` (правило `automation_rules`) или вручную (`comms.message.send`). Отправка — `cron messages.dispatch-due` → очередь канала. Алгоритм выбора канала — `CascadePlanner`:

```mermaid
flowchart TD
  A["Сообщение: patient, purpose, template, scheduled_at"] --> B{"Есть согласие на purpose\nпо каналу? (последняя запись\npatient_communication_consents)"}
  B -->|marketing и нет granted=true| X1["status=skipped_no_consent"]
  B -->|ок| C{"Окно отправки\n(automation_rules.send_window,\nпо branches.timezone)"}
  C -->|вне окна, можно сдвинуть до начала окна\nи это раньше визита| C2["scheduled_at = начало окна"]
  C -->|вне окна, сдвиг бессмыслен| X2["status=skipped_quiet_hours"]
  C -->|в окне| D["Канал 1 = preferred_channel пациента\nили message_channels.priority"]
  D --> E{"Канал применим?\nWhatsApp: есть телефон и шаблон одобрен\nTelegram: есть messenger_binding\nEmail: есть email"}
  E -->|нет| F["следующий по priority"]
  E -->|да| G["send → status queued/sent"]
  G --> H{"Ответ/вебхук"}
  H -->|failed: invalid_recipient / policy| F
  H -->|не delivered за fallback_after_min\n(для service-напоминаний)| F
  H -->|delivered/read| OK["готово"]
  F --> I{"Есть ещё канал\nс согласием?"}
  I -->|да| J["новое outbound_messages\nfallback_of_message_id = исходное,\ndedupe_key = исходный + ':fb1'"]
  I -->|нет| X3["status=failed, задача админу\n(tasks.type='call') если напоминание"]
```

Правила:

1. **Согласие.** Текущее согласие = последняя запись `patient_communication_consents` по `(patient_id, channel, purpose)`. `marketing` — только при явном `granted=true`. `service` (напоминания, подтверждения) — по настройке организации `settings.messaging.require_service_consent` (по умолчанию `true` до юридического заключения; при `false` — отправка, если нет явного отказа). ⚖ Требует подтверждения юристом (research/raw-legal.md ещё не готов): можно ли считать напоминание о визите исполнением договора об оказании услуг без отдельного согласия.
2. **Отказ «STOP».** Входящее сообщение, распознанное как `interpreted_action='stop'`, создаёт запись согласия `granted=false, source='stop_reply'` для канала и `purpose='marketing'` (и `service`, если пациент написал «STOP ALL» / «СТОП ВСЁ»).
3. **Тихие часы** по умолчанию 09:00–21:00 по `branches.timezone` (D-010). Транзакционные сообщения, инициированные пациентом (OTP онлайн-записи), окну не подчиняются.
4. **Порог фолбэка** для напоминаний: `fallback_after_min` = 30 мин для WhatsApp → SMS, но не позже чем за 2 ч до визита. Для маркетинга фолбэк на SMS отключён по умолчанию (WhatsApp marketing ≈ 27,6 ₸ дороже SMS, но и SMS-рассылки стоят денег — решение клиники).
5. **Дедупликация**: `outbound_messages.dedupe_key UNIQUE` (`rule:{rule_id}:appointment:{id}:offset:{min}`) — повторная обработка события не создаёт второе напоминание; перенос записи отменяет старые `scheduled` (`status='cancelled'`) и создаёт новые с новым ключом (включает `period` в ключ).
6. **Стоимость** записывается в `outbound_messages.cost/cost_currency` (из ответа/вебхука провайдера или по тарифной таблице платформы) и агрегируется в `usage_counters.messages_sent` (DMP-16) для платформенного пакета.

```ts
// MessagingModule: исполнитель очереди messages-whatsapp (аналогично -sms/-telegram/-email)
@Processor('messages-whatsapp', { concurrency: 10, limiter: { max: 70, duration: 1000 } })
export class WhatsAppSendProcessor extends WorkerHost {
  constructor(private readonly tx: TenantTx, private readonly registry: ProviderRegistry,
              private readonly channels: ChannelConfigService, private readonly cascade: CascadePlanner) { super(); }

  async process(job: Job<{ organizationId: string; messageId: string }>) {
    return this.tx.run(job.data.organizationId, async (db) => {
      const msg = await db.outboundMessage.findUniqueOrThrow({ where: { id: job.data.messageId } });
      if (msg.status !== 'queued') return;                        // идемпотентность: уже отправлено/отменено
      const ctx = await this.channels.context(db, msg.channel_id, job);
      const provider = this.registry.messaging(ctx.provider);
      try {
        const res = await provider.send(ctx, await this.cascade.payloadFor(db, msg));
        await db.outboundMessage.update({ where: { id: msg.id },
          data: { status: 'sent', provider_message_id: res.providerMessageId, attempts: { increment: 1 },
                  cost: res.cost?.amount, cost_currency: res.cost?.currency } });
        await db.messageDeliveryEvent.create({ data: { organization_id: msg.organization_id, message_id: msg.id,
          status: 'sent', provider_payload: {}, occurred_at: new Date() } });
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;              // неизвестное → retry BullMQ
        switch (e.kind) {
          case 'rate_limited': await job.moveToDelayed(Date.now() + (e.retryAfterMs ?? 5000), job.token); throw new DelayedError();
          case 'retryable':    throw e;                             // attempts 5, exponential 30 s
          case 'auth':         await this.channels.markError(db, msg.channel_id, e); // status='error' + integration.error
                               await this.cascade.fallback(db, msg, e); return;
          default:             await this.cascade.fallback(db, msg, e); return;     // invalid_recipient/policy/permanent
        }
      }
    });
  }
}
```

Отображение статусов в `outbound_messages.status`:

| Событие | WhatsApp Cloud | SMS-шлюз (DLR) | Telegram | Email (SMTP) | Итоговый `status` |
|---|---|---|---|---|---|
| Принято нашей очередью | — | — | — | — | `queued` |
| Принято провайдером | ответ `messages[].id` | ID сообщения | `message_id` в ответе | `250 OK` от релея | `sent` |
| Доставлено | `statuses.status=delivered` | DLR «доставлено» | (нет DLR; считается `delivered` при успешном `sendMessage`) | (нет DLR; `delivered` не выставляется) | `delivered` |
| Прочитано | `statuses.status=read` | — | — | (пиксели не используем) | `read` |
| Ошибка | `statuses.status=failed` + `errors[].code` | DLR «не доставлено/отклонено/истекло» | 403 `bot was blocked` → binding `unlinked_at` | bounce (DSN) | `failed` |

### 6.2. WhatsApp Business Platform — Cloud API (официальный)

| Аспект | Содержание |
|---|---|
| Назначение | Напоминания, подтверждения визита (кнопки «Подтверждаю/Отменить»), ссылки на план лечения/счёт, ответы пациентов в окне 24 ч |
| Доступность | KZ, UZ, KG — Cloud API доступен глобально; с 01.10.2026 Казахстан выделен в отдельный тарифный рынок [подтверждено: raw-market §7.3] |
| Популярность | WhatsApp у молодёжи KZ 86,6–89,4%; >80% респондентов (Statista 2022) [подтверждено: raw-market §7.2] |
| Стоимость (Meta, за доставленное сообщение, KZ) | Utility (напоминания) **$0,0180** ≈ 8,2 ₸; Marketing **$0,0604** ≈ 27,6 ₸ (по агрегатору useinvent; Gupshup указывает $0,018 — противоречие не разрешено); Authentication $0,0180; Service — $0,018, первые 1 000/мес на номер бесплатно [подтверждено: raw-market §7.3]. Напоминание через WhatsApp ≈ в 2 раза дешевле SMS [расчёт raw-market §7.4] |
| Ориентир конкурента | Dentist Plus: WABA «от 24 900 ₸ + оплата сообщений Meta», без встроенного чата WABA [заявление вендора: raw-dentist-plus §18] |
| Юридическое | Обработчик данных — Meta (трансграничная передача номера телефона и текста сообщения). ⚖ Требует подтверждения юристом (research/raw-legal.md ещё не готов): основание трансграничной передачи, формулировка согласия пациента, запрет медицинских деталей в тексте. Политика продукта: в шаблонах **нет диагнозов и названий процедур**, только дата/время/врач/филиал/ссылка |
| Этап / MoSCoW | A / Must |

**Подключение.** Meta Embedded Signup (OAuth-диалог в нашем UI): клиника входит в свой Meta Business, выбирает/создаёт WABA и номер; мы получаем `waba_id`, `phone_number_id`, системный токен; подписываем WABA на вебхуки нашего Meta App (`subscribed_apps`). Платформа должна стать Tech Provider / работать через BSP — ⚠ решение по пути аккредитации в Meta открыто (§20). Для `platform_default` — общий номер платформы с именем отправителя «Tisi · <клиника>» [гипотеза: допустимость общего номера для многих клиник по политике Meta нужно проверить; базовый вариант — номер клиники].

**Шаблоны.** Системные шаблоны (`message_templates.is_system`, коды `appointment_reminder_24h`, `appointment_confirmation`, `appointment_rescheduled`, `appointment_cancelled`, `invoice_link`, `treatment_plan_link`, `online_booking_otp`) создаются в WABA клиники через Graph API при подключении на ru/kk/en с категорией `UTILITY` (OTP — `AUTHENTICATION`); статус модерации синхронизируется `listTemplates` раз в 15 мин и по вебхуку `message_template_status_update`. Пока шаблон не одобрен — канал для этого кода неприменим, каскад идёт на SMS.

```ts
// providers/whatsapp-cloud/whatsapp-cloud.provider.ts (фрагмент)
async send(ctx: ProviderContext, m: OutboundMessagePayload): Promise<SendResult> {
  const cfg = ctx.config as WhatsAppCloudConfig;
  if (!m.whatsappTemplate) throw new ProviderError('policy', 'business-initiated message requires approved template');
  const res = await this.http.post(`https://graph.facebook.com/${GRAPH_VERSION}/${cfg.phone_number_id}/messages`, {
    messaging_product: 'whatsapp',
    to: m.to.replace('+', ''),
    type: 'template',
    template: { name: m.whatsappTemplate.name, language: { code: m.whatsappTemplate.language },
                components: m.whatsappTemplate.components },
    biz_opaque_callback_data: m.messageId,            // вернётся в вебхуке статуса — сопоставление без поиска
  }, { headers: { Authorization: `Bearer ${cfg.access_token}` }, signal: ctx.signal, timeout: 10_000 });
  return { providerMessageId: res.data.messages[0].id, status: 'sent' };
}
```

Классификация ошибок Graph API: `131026` (получатель недоступен/нет WhatsApp) → `invalid_recipient`; `131047` (окно 24 ч закрыто) и `132xxx` (шаблон) → `policy`; `130429`/`131056` (пропускная способность/пара отправитель-получатель) → `rate_limited`; `190` (токен) → `auth`; HTTP 5xx → `retryable` [коды — по документации Meta, сверить с актуальной версией Graph API при реализации].

**Ответы пациента.** Нажатие кнопки шаблона приходит как `messages[].button.payload` (`confirm:<appointment_id>:<hmac>`), подпись payload проверяется → `AppointmentsModule.confirm(via='whatsapp_reply')` → `appointments.confirmed_via='whatsapp_reply'`. Свободный текст «1»/«2»/«STOP» парсится `InboundInterpreter` → `inbound_messages.interpreted_action`. Чат с пациентом в окне 24 ч (service, первые 1 000/мес бесплатно) — этап B, экран «Диалоги».

### 6.3. Неофициальные WhatsApp-шлюзы — риск

Неофициальные шлюзы эмулируют WhatsApp Web/мобильный клиент на номере клиники (подключение по QR). На рынке это распространено: Dentist Plus продаёт собственную неофициальную интеграцию «через QR-код, номер должен быть прогрет», 16 000 ₸/мес за канал, с лимитами «не больше 2 уведомлений одного типа, массовая рассылка до 500 получателей (рекомендуется 150–200)»; альтернатива — Wazzup от 2 400 ₽/мес за канал [заявление вендора: raw-dentist-plus §18.2, §15]. Wazzup интегрирован с MacDent [подтверждено: raw-market §7.3].

| Риск | Последствие |
|---|---|
| Нарушение условий WhatsApp (автоматизация неофициальным клиентом) | Блокировка номера клиники — номер, известный всем пациентам, теряется |
| Нет гарантий доставки и статусов | Ложные «доставлено», пропуски напоминаний → неявки |
| Хранение сессии WhatsApp у третьей стороны | Доступ к полной переписке клиники; ⚖ трансграничная передача без договора обработчика |
| Ответственность | Претензии клиники к нам за блокировку |

**Решение.** Платформа **не реализует** собственный неофициальный шлюз и не предлагает его в `platform_default` (Won't). Подключение стороннего BSP/шлюза (`provider='wazzup'`) допускается на этапе B (Could) только как «собственный аккаунт клиники» с обязательным подтверждением в UI («Я понимаю риск блокировки номера…»), записью в аудит `integration.risk_acknowledged`, флагом риска в карточке канала и без массовых маркетинговых рассылок через такой канал (`comms.campaign.send` отклоняет канал с флагом риска). Если у провайдера есть режим официального WABA — используется он.

### 6.4. SMS-шлюзы

| Аспект | Содержание |
|---|---|
| Назначение | Фолбэк напоминаний, OTP онлайн-записи (`require_sms_otp`), пациенты без WhatsApp |
| KZ | **Mobizon.kz** — цены опубликованы; **SMSC.kz** — тарифная страница недоступна (404); **kazinfoteh.kz** — используется Dentist Plus [raw-market §7.4; raw-dentist-plus §18.2] |
| UZ / KG | Dentist Plus интегрировал SMS для Узбекистана с 08.2025, провайдер не назван [raw-dentist-plus §18.2]; конкретные провайдеры и цены UZ/KG — нет данных в research (выбор на этапе C) |
| Стоимость Mobizon (₸ за SMS с НДС) | Kcell 16,60 (личное имя — 14 500 ₸/мес); Beeline 17,80 (имя — 17 400 ₸/мес); Altel/Tele2: рекламные 19,60, сервисные 16,60, транзакционные 11,40, верификационные 10,40 (имя — 20 800 ₸/мес); международные 159–170 ₸; объёмная скидка 0,2–0,4 ₸ [подтверждено: raw-market §7.4] |
| Опт (Plivo, USD) | Beeline KZ ~$0,33, Kcell ~$0,3534 за SMS [raw-market §7.4] — дороже локальных шлюзов, только как аварийный резерв [гипотеза] |
| Юридическое | Регистрация имени отправителя у операторов (через шлюз); разделение сервисных и рекламных SMS (у Altel/Tele2 — разная цена); рекламные — только с согласием `marketing`. ⚖ Требует подтверждения юристом (research/raw-legal.md ещё не готов): требования Закона РК «О рекламе» и «О связи» к SMS-рассылкам |
| Этап / MoSCoW | A / Must |

Технически: адаптеры `mobizon`, `smsc`, `kazinfoteh` реализуют `MessagingProvider`; длина сообщения считается до отправки (кириллица UCS-2: 70 символов/сегмент, 67 в составном) и показывается в редакторе шаблона со стоимостью (сегменты × тариф оператора по префиксу номера). Отчёты о доставке — вебхук или опрос (если провайдер не шлёт DLR — `integrations-sync` раз в 5 мин опрашивает статусы `sent` за последние 24 ч). Категория сообщения (сервисное/транзакционное/рекламное) передаётся провайдеру, если API это поддерживает [гипотеза].

### 6.5. Telegram-бот

| Аспект | Содержание |
|---|---|
| Назначение | Бесплатный канал напоминаний и подтверждений (кнопки ✅/❌), получение ссылок на документы, запись (B) |
| Доступность | KZ/UZ/KG — Bot API доступен; доля Telegram у молодёжи KZ 24,6% (WhatsApp 89,4%) [подтверждено: raw-market §7.2] → вторичный канал |
| Стоимость | Bot API бесплатен [общеизвестно]; у Dentist Plus бот — часть продукта [raw-dentist-plus §18.3] |
| Юридическое | Telegram — зарубежный обработчик (chat_id, текст). ⚖ Требует подтверждения юристом (research/raw-legal.md ещё не готов). Тексты — без медицинских деталей |
| Этап / MoSCoW | A / Should |

**Модель:** один бот на клинику (клиника создаёт бота в BotFather и вводит токен, `provider='telegram_bot'`) — брендинг клиники; либо платформенный бот `@TisiClinicBot` с выбором клиники (`platform_default`). Вебхук: `setWebhook(url=/hooks/telegram_bot/{channel_id}, secret_token=<random 32>, allowed_updates=["message","callback_query"])`.

**Привязка пациента (DMP-28)** — deep link без ввода ИИН:

```mermaid
sequenceDiagram
  autonumber
  participant A as Админ / авто-сообщение
  participant S as api
  participant P as Пациент
  participant T as Telegram
  A->>S: POST /patients/{id}/messenger-links {channel_id}
  S->>S: token = base64url(16 байт), хэш в Redis tg:bind:{hash} → {org, patient, channel}, TTL 7 дней
  S-->>A: https://t.me/<bot>?start=<token> (QR на стойке, SMS, WhatsApp)
  P->>T: /start <token>
  T->>S: webhook update (message.text="/start <token>", from.id, chat.id)
  S->>S: проверка токена, одноразово (DEL)
  S->>T: «Поделитесь номером» (request_contact)
  P->>T: contact.phone_number
  T->>S: webhook contact
  S->>S: телефон совпадает с patient_contacts (value_normalized)? → INSERT messenger_bindings
  S->>T: «Готово. Напоминания будут приходить сюда.»
  S->>S: patient_communication_consents (channel=telegram, purpose=service, granted=true, source=form)
```

Если телефон не совпал — привязка не создаётся, админу задача `tasks.type='message'` «Проверить привязку Telegram». Кнопки напоминания: `callback_data = "c:<appointment_short_id>:<hmac8>"` (лимит 64 байта), ответ — `answerCallbackQuery` + редактирование сообщения. 403 «bot was blocked by the user» → `messenger_bindings.unlinked_at = now()`, канал для пациента неприменим.

### 6.6. Email

| Тип | Очередь | Содержимое | Требование к провайдеру |
|---|---|---|---|
| Системные письма сотрудникам (подтверждение email, сброс пароля, приглашение, уведомления о входе с нового устройства, экспорт готов) | `mail-system` | Имя сотрудника, ссылка с одноразовым токеном; **без ПДн пациентов** | Высокая доставляемость, DKIM/SPF/DMARC на `tisi.kz` |
| Письма пациентам (напоминания, документы — ссылкой, счёт) | `messages-email` | ФИО пациента, дата визита, ссылка на документ (presigned через наш короткий URL с проверкой, PDF вложением — только если включено) | Предпочтительно релей в РК |

**Резидентность.** Письмо пациенту — это ПДн (адрес, ФИО, факт визита в стоматологию). Варианты: (1) собственный исходящий MTA (Postfix) в ячейке `kz1` + репутация IP/домена (прогрев), (2) SMTP-сервис провайдера с ДЦ в РК [гипотеза: наличие такого сервиса у облачных провайдеров РК проверить], (3) зарубежный ESP (Amazon SES, Postmark, Mailgun и т.п.) — трансграничная передача. Решение: `mail-system` (без ПДн пациентов) допустимо через зарубежный ESP ради доставляемости; `messages-email` пациентам — через релей в РК (варианты 1/2), либо через SMTP клиники (`provider='smtp'`, собственный аккаунт). ⚖ Требует подтверждения юристом (research/raw-legal.md ещё не готов). Стоимость ESP/релея — нет данных в research. Этап A: `mail-system` Must, `messages-email` Should.

Bounce/complaint: DSN/ARF-обработка (вебхук ESP или разбор bounce-ящика) → `outbound_messages.status='failed'`, при hard bounce `patient_contacts.verified_at = NULL` и пометка «email недействителен».

### 6.7. Входящие сообщения и их интерпретация

`InboundInterpreter` (MessagingModule) — детерминированные правила, без ИИ на этапе A:

| Вход | Контекст | `interpreted_action` | Действие |
|---|---|---|---|
| Кнопка `confirm:*` / текст «1», «да», «иә», «подтверждаю» | Последнее напоминание ≤ 72 ч | `confirm` | `appointments` → `confirmed`, `confirmed_via` = `whatsapp_reply` / `telegram` |
| Кнопка `cancel:*` / «2», «отмена», «болдырмау» | то же | `cancel` | Запись **не** отменяется автоматически (по умолчанию): уведомление `appointment.cancelled`-запрос админу + задача «Перезвонить»; настройка `auto_cancel_on_reply` |
| «STOP», «СТОП», «стоп» | любой | `stop` | Согласие `granted=false`, `source='stop_reply'` |
| Прочее | — | `unknown` | В ленту «Диалоги» (B), уведомление `lead.new`, если номер не найден среди пациентов (CRM, B) |

## 7. Платежи

### 7.1. Kaspi QR / Kaspi Pay

| Аспект | Содержание |
|---|---|
| Назначение | Самый распространённый безналичный способ оплаты в KZ; оплата на ресепшене QR-кодом, счёт в приложение Kaspi, ссылки на предоплату онлайн-записи (C) |
| Доступность | KZ. UZ/KG — нет данных в research |
| Стоимость | Kaspi QR **0,95%** от продажи; акция 0,69% закончилась 01.10.2026; «Платежи на Kaspi.kz» 0,3–3%, категория «медицина/стоматология» официально не подтверждена (в сниппете фигурировали 1,30%) [подтверждено: raw-market §7.1]. Пример: оборот 40 млн ₸ через Kaspi QR = 380 000 ₸ комиссии [raw-market §7.1] |
| Прецедент | MedElement интегрировал выставление счетов Kaspi [raw-market §7.1]; Dentist Plus — Kaspi только как пользовательский способ оплаты «Перевод на карту KASPI» [raw-dentist-plus §19 / §12] |
| Юридическое | Платёж Kaspi QR — мобильный платёж → **требуется фискальный чек** (§8) [raw-market §7.6]. Условия доступа к API Kaspi Pay для партнёров-ПО (договор, сертификация, кто является мерчантом) — ⚠ **подлежит подтверждению с Kaspi** [нет данных в research] |
| Этап / MoSCoW | A — ручной режим (Must); B — API (Should) |

**Этап A (ручной).** `payment_methods.code='kaspi_qr'`, `cash_register.type='kaspi'`. Кассир показывает статический QR клиники (терминал Kaspi/наклейка), пациент платит, кассир отмечает оплату; `payments.status='completed'` сразу, `external_ref` — номер операции из Kaspi Pay (необязателен, но `UNIQUE(organization_id, payment_method_id, external_ref)` ловит двойной ввод). Сверка — выгрузкой реестра (CSV из Kaspi Pay) в B.

**Этап B (API, при подтверждении доступа).** Интент DMP-09:

```mermaid
sequenceDiagram
  autonumber
  participant C as Кассир (SPA)
  participant API as api: PaymentsModule
  participant K as Kaspi Pay API
  participant W as worker: payments
  participant F as worker: fiscal
  C->>API: POST /payments/intents {invoice_id, method=kaspi_qr, amount} + Idempotency-Key
  API->>API: tx: INSERT payment_intents(status=created), payments(status=pending)
  API->>K: createIntent (таймаут 8 с)
  K-->>API: providerRef, qrPayload, expiresAt
  API-->>C: 201 {intent_id, qr_payload, expires_at}
  C->>API: WS-подписка org:{org}:user:{mid} (статус придёт событием)
  alt вебхук (если Kaspi поддерживает)
    K->>API: /hooks/kaspi_pay/{connection_id}
  else опрос
    W->>K: getStatus (cron payments.poll-pending, каждые 2 мин; на кассе — ускоренный опрос 3 с первые 3 мин)
  end
  W->>W: tx: payments.status=completed, paid_at, external_ref; payment_allocations; ledger; outbox payment.completed
  W->>F: fiscal job (receipt type=sale, payment kind=mobile)
  W-->>C: WS notification: оплата получена
```

Истечение: `expires_at` прошёл без оплаты → `payment_intents.status='expired'`, `payments.status='cancelled'`. Поздняя оплата после истечения (гонка) — платёж всё равно проводится (деньги пришли), создаётся `payment.completed` и уведомление «оплата получена после отмены интента — проверьте». Возврат Kaspi — через `PaymentProvider.refund`, если API поддерживает; иначе ручной возврат в Kaspi Pay + `refunds.external_ref` вручную.

Отображение статусов:

| Kaspi (провайдер) | `payment_intents.status` (DMP-09) | `payments.status` |
|---|---|---|
| создан, ожидает | `created` → `awaiting` | `pending` |
| оплачен | `paid` | `completed` |
| истёк | `expired` | `cancelled` |
| отменён кассиром | `cancelled` | `cancelled` |
| ошибка/отказ | `failed` | `failed` |

### 7.2. Эквайринг Halyk / Forte (карты, Единый QR)

| Аспект | Содержание |
|---|---|
| Назначение | Оплата картой на POS-терминале; альтернатива Kaspi с меньшей комиссией; e-commerce ссылки на предоплату |
| Стоимость | **Halyk**: QR 0,5% (ИП с оборотом до 45 млн ₸/год), карты Halyk и других банков 0,8%, Apple/Samsung/Google Pay 1% с 01.11.2026, межбанковский QR 1,25%. **ForteBank**: Единый QR 0,2%, карты Forte/других банков 0,4%/0,8% (оборот до 45 млн ₸ за 12 мес.). Пример: 40 млн ₸ через Единый QR Forte = 80 000 ₸ против 380 000 ₸ через Kaspi QR [подтверждено: raw-market §7.1] |
| Доступность | KZ; UZ/KG — нет данных в research |
| Юридическое | Карточный платёж → фискальный чек (§8). PCI DSS: данные карт **никогда** не проходят через нас — только POS-терминал банка или платёжная страница банка (redirect/iframe) |
| Этап / MoSCoW | A: POS вручную (`payment_methods.code='card'`, оплата фиксируется кассиром) — Must. B/C: e-commerce API банка (ссылки на оплату, предоплата онлайн-записи) — Could. Интеграция с POS-терминалом (передача суммы на терминал) — Won't-now: требует локального ПО у терминала (у Dentist Plus в РФ — через локальный KKM-Server, что даёт жалобы «отлетает касса» [raw-dentist-plus §21, п.4]) |

Продуктовый вывод: в UI выбора способа оплаты показывать ориентировочную комиссию из `payment_methods.commission_percent` — это аргумент владельцу (отчёт «чистая выручка после комиссий»).

### 7.3. Оплата подписки платформы

`subscriptions.payment_provider`: `invoice` (безнал по счёту — этап A, основной для ТОО), `kaspi_business` (B), `card_acquiring` (B, рекуррентные списания через токенизацию банка-эквайера — наличие рекуррентов у Halyk/Forte для SaaS — нет данных в research). Платежи — `subscription_payments` с `provider_payment_ref UNIQUE` и `raw_payload`. Модуль — `SubscriptionsModule`, роль БД — `tisi_platform`.

## 8. Фискализация: онлайн-ККМ и ОФД

| Аспект | Содержание |
|---|---|
| Норма | П. 1 ст. 110 НК РК (НК от 18.07.2025 № 214-VIII, действует с 01.01.2026): все расчёты наличными, картой или мобильным платежом — через ККМ с передачей данных; медицинские/стоматологические услуги в перечне исключений не найдены → клиники применяют ККМ; банковский перевод со счёта на счёт ККМ не требует; Kaspi QR и карты — требуют чек. Приказ МФ № 626 от 24.10.2025; ответственность — ст. 284 КоАП, штраф **20–40 МРП = 86 500–173 000 ₸** (2026). Чеки попадают в КГД в течение 15 минут; протокол 2.0.3 [подтверждено: raw-market §7.6]. ⚖ Требует подтверждения юристом (research/raw-legal.md ещё не готов) применительно к медуслугам и НДС |
| Провайдеры | **Webkassa** (через партнёра 1С:БИТ, с НДС): браузерная версия + WOFD **19 604 ₸/6 мес, 34 220 ₸/год**; с другими ОФД 25 404 / 44 544 ₸; «Мобильный» 17 342 / 22 620 ₸/год; ОФД 1 044 ₸/мес; регистрация 47 792 ₸ [подтверждено: raw-market §7.6]. **ReKassa**: приложение бесплатное, подписка re:Kassa+ — цена не найдена. Kassa24 — не найдено [raw-market §7.6] |
| Прецедент | Dentist Plus в KZ: WebKassa.kz — «галочка Фискальный чек», автооткрытие и закрытие смены, печать 80 мм [заявление вендора: raw-dentist-plus §19]. Рекомендация research: облачная фискализация без локального сервера [raw-dentist-plus §22] |
| Доступность | KZ. UZ (онлайн-ККМ/ОФД ГНК) и KG (ЭККМ) — нет данных в research, отдельный адаптер на этапе C |
| Этап / MoSCoW | A / Should (Must до коммерческих продаж в KZ; без неё клиника выбивает чеки вне системы) |

**Архитектура.** Только облачная ККМ (API Webkassa/ReKassa), без локальных драйверов. `cash_registers.fiscal_device_id` → `fiscal_devices` (DMP-08: РНМ, ЗНМ, `integration_connection_id`, `shift_state`). Способ оплаты с `payment_methods.is_fiscal=true` при проведении платежа создаёт `fiscal_receipts(status='pending')` в той же транзакции (+ outbox `payment.completed`) → очередь `fiscal`.

```ts
@Processor('fiscal', { concurrency: 5 })
export class FiscalReceiptProcessor extends WorkerHost {
  async process(job: Job<{ organizationId: string; receiptId: string }>) {
    const { organizationId, receiptId } = job.data;
    const r = await this.repo.load(organizationId, receiptId);
    if (r.status === 'sent') return;
    // Сериализация по кассе: ОФД требует последовательности операций в смене
    await this.locks.withLock(`lock:fiscal:${r.cash_register_id}`, 30_000, async () => {
      const ctx = await this.connections.context(organizationId, r.integration_connection_id, job);
      const provider = this.registry.fiscal(r.provider);
      // 1) после таймаута предыдущей попытки чек мог быть выбит — сначала ищем по нашему ID
      const existing = job.attemptsMade > 0 ? await provider.findByExternalId(ctx, r.id) : null;
      // 2) смена открыта и не старше 24 ч (иначе — автозакрытие/открытие по настройке)
      await this.shifts.ensureOpen(ctx, provider, r.device);
      const res = existing ?? await provider.issue(ctx, await this.builder.build(organizationId, r));
      await this.repo.markSent(organizationId, r.id, res);   // fiscal_sign, ofd_url, provider_receipt_id, response
      // payments.fiscal_receipt_id / refunds.fiscal_receipt_id — единственное допустимое изменение проведённого платежа
    });
  }
  @OnWorkerEvent('failed')
  async onFailed(job: Job, err: Error) {
    if (job.attemptsMade >= (job.opts.attempts ?? 10)) {
      await this.repo.markFailed(job.data.organizationId, job.data.receiptId, err.message); // status='failed', last_error
      await this.notifications.integrationError(job.data.organizationId, 'fiscal', err);     // owner/manager/admin филиала
    }
  }
}
```

Правила:

1. **Состав чека.** Настройка организации: «услуги одной строкой» («Стоматологические услуги по счёту А-000123») или построчно из `invoice_items`; НДС — `invoice_items.vat_rate`. В чеке нет диагнозов.
2. **Возврат** (`refunds` → `fiscal_receipts.type='return'`) ссылается на исходный чек (фискальный признак, дата).
3. **Сбой ОФД/провайдера.** Платёж уже `completed`; чек `pending` → повторы (10 попыток, exp 15 с) → `failed` + `cron fiscal.retry-failed` каждые 10 мин + баннер в кассе «N чеков не фискализированы». Закрытие кассовой смены (`cash_shifts`) предупреждает о нефискализированных чеках, но не блокирует (решение — Открытый вопрос §20).
4. **Смены ККМ** синхронизируются со сменами кассы (`cash_shifts`): открытие смены кассы в UI → `openShift` (если провайдер требует), закрытие → `closeShift` (Z-отчёт, ссылка в `cash_shifts`). Автозакрытие смены ККМ по истечении 24 ч — по настройке (у Dentist Plus — автооткрытие/закрытие).
5. **Внесение/изъятие** наличных (`cash_transactions.kind='collection'`, `adjustment`) дублируется в ККМ (`cashInOut`).
6. **Печать.** Чек печатается из браузера (HTML 80 мм с QR `ofd_url`) или отправляется пациенту ссылкой (WhatsApp/SMS) — электронный чек.

| Событие провайдера | `fiscal_receipts.status` |
|---|---|
| Создан, в очереди / повтор | `pending` |
| Чек выбит (в т.ч. ККМ в автономном режиме, `offline=true`) | `sent` |
| Исчерпаны попытки / отказ (смена > 24 ч, неверные данные) | `failed` |

> **Примечание к §9–§21.** На момент написания этих разделов [../../research/raw-legal.md](../../research/raw-legal.md) уже доступен; юридические утверждения ниже ссылаются на него напрямую. Пометки «⚖ raw-legal ещё не готов» в §1–§8 следует пересмотреть по raw-legal (это задача редактора документа, см. §20, IQ-1).

## 9. Телефония (облачные АТС)

### 9.1. Назначение и сценарии

| # | Сценарий | Кто | Результат |
|---|---|---|---|
| T1 | **Входящий звонок → всплывающая карточка**: по номеру звонящего найти пациента/лида, показать администратору филиала (имя, ближайшая запись, долг, предупреждения без медданных) | Администратор (`patients.patient.read`) | Ответ «по имени», запись за ≤ 30 с (FE-G1) |
| T2 | **Click-to-call** из карточки пациента, лида, задачи, листа ожидания, списка неподтверждённых записей | Администратор, врач (если включено) — право `comms.message.send` (звонок = коммуникация; отдельное право — IG-P3) | АТС сначала звонит на внутренний номер сотрудника, затем пациенту |
| T3 | **Журнал звонков** (`call_logs`, DMP-03): входящие/исходящие/пропущенные, длительность, запись разговора, кто ответил | Администратор, управляющий | Лента в карточке пациента («Коммуникации»), отчёт по пропущенным |
| T4 | **Пропущенный звонок → задача** «Перезвонить» (`tasks.type='call'`, SLA из настроек, по умолчанию 15 мин в рабочее время) | Автоматически | Ни один пропущенный не теряется |
| T5 | **Звонок → лид** (этап B, CRM): номер не найден среди пациентов и открытых лидов → `leads` (`source_id` = «Телефон», `phone_normalized`) | Автоматически; администратор квалифицирует | Воронка «Новые обращения» |
| T6 | **Аналитика**: пропущенные по часам, время до перезвона, конверсия звонок → запись | Владелец, управляющий (`reports.operational.read`) | Отчёт REP (B) |

Прецедент на рынке: у Dentist Plus — всплывающая карточка, заявка в CRM, запись звонка, исходящий кликом, статистика; операторы UIS, Sipuni, Binotel; только на тарифах с CRM [заявление вендора: raw-dentist-plus §18.1]. Наш тариф: телефония — Professional (D-011).

### 9.2. Провайдеры и локальная доступность

| Провайдер | KZ | UZ | KG | Стоимость | Интеграционная модель | Приоритет |
|---|---|---|---|---|---|---|
| **Binotel** | ✓ (заметная доля рынка ВАТС KZ) | нет данных | нет данных | Цены в ₸ не найдены; каталоги: от ~220 ₽/мес или от 9 у.е./мес (дата неизвестна) [raw-market §7.5] | Вебхуки событий звонка на URL CRM + API (click-to-call, записи) [по прецеденту Dentist Plus — вебхук `…/binotel/call/id_clinic`, raw-dentist-plus §18.1] | **1** (B) |
| **Zadarma** | ✓ | ✓ [гипотеза: международный провайдер] | ✓ [гипотеза] | Тариф «Office» KZ **$44/мес** (звонки по KZ, облачная АТС, номера); номер Актау $0 подключение, **$6/мес**; стационарные KZ $0,032–0,04/мин, мобильные ~$0,07–0,09/мин [подтверждено: raw-market §7.5] | Публичный REST API + уведомления о звонках (`NOTIFY_START`, `NOTIFY_END`, `NOTIFY_RECORD` [гипотеза: названия событий проверить по документации]) | **2** (B) — единственный с опубликованными ценами, удобен для мультистранового запуска |
| **Sipuni** | ✓ | ✓ | ✓ | Не найдено [raw-market §7.5] | Вебхуки (у Dentist Plus — `…/sipuni/call/ID_CLINIC`) [raw-dentist-plus §18.1] | 3 (B/C) |
| **Beeline Cloud PBX (KZ)** | Нет данных: в research найдено только приложение Beeline **KG** в Bitrix24 [raw-market §7.5] | — | ✓ (Bitrix24) | Не найдено | Через партнёрский API оператора [гипотеза] | 4 — после подтверждения наличия API в KZ |
| ВАТС Казахтелеком, Kcell | ✓ | — | — | Не найдено; интеграции существуют в Bitrix24 [raw-market §7.5] | Через приложения itoolabs-подобных платформ [гипотеза] | Под запрос сети клиник (C) |
| Казтехносвязь (Miatel) | ✓ | — | — | Без абонентской платы и платы за линии, только звонки [raw-market §7.5] | Есть приложение для Bitrix24 → вероятно есть API [гипотеза] | Под запрос (C) |
| Универсальный адаптер «Webhook PBX» | любая АТС, умеющая слать HTTP-уведомления | | | — | Клиника настраивает в своей АТС URL `/hooks/generic_pbx/{connection_id}` с шаблоном тела (как UIS у Dentist Plus — raw-dentist-plus §18.1); только T1, T3, T4 (без click-to-call и записей) | B (Could) |

Модель подключения — **собственный аккаунт клиники у оператора** (мы не перепродаём телефонию): ключи API в `integration_connections.config_encrypted`, `type` ∈ {`binotel`, `zadarma`, `sipuni`, `beeline_cloud_pbx`, `generic_pbx`}; подключение на уровне филиала (`integration_connections.branch_id`, DMP-22) — у разных филиалов могут быть разные номера и АТС.

### 9.3. Юридические требования

1. **Запись разговоров — обработка ПДн** (голос, номер, содержание о здоровье). Пациента нужно предупреждать о записи (стандартное голосовое приветствие АТС «разговор записывается») и отражать запись в политике клиники; ⚖ основание обработки и необходимость отдельного согласия — [ЮРИСТ] (raw-legal §1.4 — согласие; §2.1 — врачебная тайна, ст. 273 Кодекса о здоровье: содержание разговора о лечении — врачебная тайна).
2. **Локализация записей** (ст. 12(2) Закона о ПД, raw-legal §1.5): записи разговоров пациентов РК должны храниться в РК. Если АТС хранит записи за пределами РК (у Zadarma и Sipuni [гипотеза: ЦОД вне РК]), это зона ответственности клиники как оператора, но мы: (а) по умолчанию **скачиваем запись в S3 ячейки** (`recording_file_id`, `files.kind='other'`, категория `call_recording` — IG-P4) и (б) показываем в UI подключения предупреждение «Записи хранятся у оператора за пределами РК — проверьте договор» (флаг `crossBorder` в `ProviderDescriptor`).
3. **Срок хранения записей** — настройка организации (по умолчанию 180 дней [гипотеза: норматива нет в research]), удаление движком retention (SEC-128).
4. Номер телефона в событиях — ПДн → `inbound_webhook_events` хранится 90 дней (§5), в логах номера маскируются.

### 9.4. Техническая реализация

```ts
// apps/api/src/integrations/providers/binotel/binotel.provider.ts (схема; поля API — уточнить по документации Binotel)
export const BinotelConfig = z.object({
  api_key: z.string().min(8), api_secret: z.string().min(8),
  webhook_token: z.string().min(24),                 // секрет в URL вебхука (Binotel не подписывает тело [гипотеза])
  allowed_ips: z.array(z.ipv4()).default([]),        // allowlist, если оператор публикует диапазоны
});

@RegisterProvider({ code: 'binotel', kind: 'telephony', countries: ['KZ'], phase: 'B', crossBorder: false,
                    capabilities: ['click_to_call', 'call_events', 'recordings', 'extensions'], configSchema: BinotelConfig,
                    webhook: binotelWebhookVerifier })
export class BinotelProvider implements TelephonyProvider {
  async clickToCall(ctx: ProviderContext, { requestId, extension, to }: { requestId: string; extension: string; to: string }) {
    const cfg = ctx.config as z.infer<typeof BinotelConfig>;
    const res = await this.http.post(BINOTEL_CALLS_URL, {
      key: cfg.api_key, secret: cfg.api_secret,
      ext_number: extension, phone_number: toNational(to),   // формат номера — по документации оператора
    }, { signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(5_000)]) });  // исключение из правила «без синхронных вызовов» (§1 п. 2)
    return { providerCallId: res.data?.generalCallID };
  }

  async parseWebhook(ctx: ProviderContext, req: RawWebhookRequest): Promise<CallEvent[]> {
    const p = parseFormOrJson(req.rawBody);                   // некоторые АТС шлют form-urlencoded
    return [{
      providerCallId: String(p.generalCallID ?? p.call_id),
      phase: mapPhase(p.callType, p.disposition),            // ringing | answered | ended
      direction: p.callType === '0' ? 'inbound' : 'outbound',
      from: normalizeE164(p.externalNumber ?? p.from, 'KZ'), to: normalizeE164(p.internalNumber ?? p.to, 'KZ'),
      extension: p.internalNumber, occurredAt: new Date(Number(p.startTime) * 1000),
      durationSec: num(p.duration), billSec: num(p.billsec),
      disposition: mapDisposition(p.disposition), recordingAvailable: Boolean(p.recordingLink ?? p.isRecorded),
    }];
  }
  // getRecording, listExtensions, healthCheck — аналогично
}
```

```mermaid
sequenceDiagram
  autonumber
  participant PBX as Облачная АТС
  participant H as api: /hooks/binotel/{connection_id}
  participant Q as webhooks-inbound → telephony
  participant T as TelephonyModule (worker)
  participant DB as PostgreSQL
  participant WS as Socket.IO
  participant A as Администратор (web)
  PBX->>H: событие ringing (from=+7701…, ext=101)
  H->>H: проверка токена URL + IP allowlist
  H->>DB: INSERT inbound_webhook_events ON CONFLICT DO NOTHING
  H-->>PBX: 200 (< 300 мс)
  H->>Q: job (jobId = event id)
  Q->>T: call.event
  T->>DB: UPSERT call_logs (status='ringing'); поиск patient по patient_contacts.value_normalized, затем leads.phone_normalized
  T->>DB: outbox call.ringing {call_log_id, patient_id?, lead_id?, extension}
  DB-->>WS: relay → комната org:{o}:user:{mid сотрудника с extension} и org:{o}:branch:{b}:ops
  WS-->>A: call.ringing → всплывающая карточка (имя, ближайшая запись, долг)
  PBX->>H: событие ended (disposition=missed)
  H->>Q: job
  Q->>T: call.event
  T->>DB: call_logs.status='missed'; INSERT tasks(type='call', due_at=now()+SLA, related lead/patient); при неизвестном номере (B, фича crm) — INSERT leads
  T->>Q: recording.fetch (если answered и запись есть) → S3 ячейки, call_logs.recording_file_id
```

Правила:

1. **Сопоставление сотрудника** — по внутреннему номеру через `external_resource_mappings (entity_type='employee', external_id=extension)` (DMP-18); UI сопоставления — список `listExtensions()` × сотрудники филиала.
2. **Сопоставление пациента** — по `patient_contacts.value_normalized` (E.164); при нескольких пациентах на номере (мама и ребёнок) — карточка показывает список. Номер, принадлежащий сотруднику, не создаёт лид.
3. **Идемпотентность** — `UNIQUE (organization_id, provider, provider_call_id)` в `call_logs`; события приходят не по порядку → статус переходит только «вперёд» (`ringing → answered → ended-статусы`), позднее `ringing` после `answered` игнорируется.
4. **Click-to-call** — синхронно (таймаут 5 с, §1 п. 2), `Idempotency-Key` от клиента, чтобы двойной клик не вызвал два звонка; результат звонка придёт вебхуками.
5. **Очередь** — `telephony` (system-architecture §8.2): `call.event` (concurrency 5, политика `internal`), `recording.fetch` (`heavy`, файлы до 50 МБ потоком в S3), `call.match` (пересопоставление при создании пациента с этим номером в течение 24 ч).
6. **Права:** журнал звонков — `comms.message.read`; прослушивание записи — `comms.message.read` + чувствительное действие в аудите (`call_recording.played`); click-to-call — `comms.message.send`.
7. **WS-события** `call.ringing`, `call.ended` — добавляются в маппинг backend-architecture §10.4 (IG-P5).

**Этап / MoSCoW:** B / Should (Professional). Порядок: Binotel → Zadarma → generic webhook → Sipuni.

## 10. Бухгалтерия: выгрузка в 1С:Бухгалтерия для Казахстана

### 10.1. Назначение и границы

Клиники 1–10 кресел в РК ведут бухгалтерию у приходящего бухгалтера в **1С:Бухгалтерия для Казахстана** (типовая конфигурация) либо в БИТ-решениях на 1С (рынок: «БИТ.Стоматология для Казахстана» — коробочная МИС на 1С, 195 000 ₸ за 3 места [raw-market §3.1]). Цель — **односторонняя выгрузка** первичных данных за период, чтобы бухгалтер не перепечатывал продажи и оплаты. Двусторонняя синхронизация (остатки, взаиморасчёты из 1С обратно) — Won't-now.

Прецедент: у Dentist Plus интеграции с 1С **нет** («интегрируется с бухгалтерскими системами» — без деталей) [raw-dentist-plus §19, §17 п. 5] → для владельцев это аргумент выбора.

| Что выгружаем | Источник | Документ в 1С (типовой) [гипотеза: сопоставление проверить с бухгалтером-методологом] |
|---|---|---|
| Реализация услуг (по дням/по счетам) | `invoices`(`issued`), `invoice_items` | «Реализация товаров и услуг» (или «Отчёт о розничных продажах» для ККМ-продаж) |
| Оплаты наличными | `payments` (`cash`) + `cash_transactions` | «Приходный кассовый ордер» |
| Оплаты картой / Kaspi QR | `payments` (`card`, `kaspi_qr`) | «Платёжное поручение входящее» / «Операция по платёжной карте» (поступление от банка-эквайера за вычетом комиссии) |
| Возвраты | `refunds` | «Возврат товаров от покупателя» / «Расходный кассовый ордер» |
| Инкассация, внесения/изъятия | `cash_transactions` (`collection`, `adjustment`) | «Расходный кассовый ордер» |
| Расходы из кассы | `expenses` (`finance.expense.manage`) | «Расходный кассовый ордер» + статья |
| Контрагенты | Пациенты-физлица — **агрегированно** («Розничный покупатель»), юрлица-плательщики (страховые, B–C) — по БИН | «Контрагенты» |
| Номенклатура | `services` (+ код НКТ, если ведётся — raw-legal §4: НКТ в чеке) | «Номенклатура» (вид «Услуга») |
| Движения склада (B) | `stock_movements` | «Поступление товаров», «Списание товаров» |

**ПДн:** пациенты-физлица по умолчанию **не** выгружаются поимённо (бухгалтерии нужны суммы, а не ФИО и диагнозы) — режим «Розничный покупатель». Поимённая выгрузка (ФИО + ИИН — для ЭСФ/договоров с физлицами) — только по явной настройке владельца с предупреждением; бухгалтер клиники — работник оператора, передача внутри оператора [ИНТЕРПРЕТАЦИЯ по raw-legal §1.2].

### 10.2. Формат и механизм

| Вариант | Описание | Решение |
|---|---|---|
| **EnterpriseData (XML)** через типовую обработку «Универсальный обмен данными в формате XML» / «Загрузка данных из файла» | Стандартный формат обмена 1С; версия формата должна совпадать с версией конфигурации клиента | Основной (B), формат `1c_enterprise_data_xml` |
| XLSX/CSV в шаблоне «Загрузка из табличного документа» | Универсально, бухгалтер настраивает соответствие колонок | Фолбэк, формат `xlsx`/`csv` (B, раньше EnterpriseData) |
| HTTP-сервис 1С / OData (онлайн-синхронизация) | Требует публикации базы клиники в интернет, лицензий веб-клиента, поддержки | Won't-now; Enterprise (C) — по проекту |
| Выгрузка через партнёра 1С:БИТ (они же продают Webkassa — raw-market §7.6) | Партнёрская обработка | Исследовать как канал продаж (IQ-6) |

```ts
// apps/api/src/integrations/providers/onec-kz/onec-enterprise-data.exporter.ts
@RegisterProvider({ code: '1c_accounting_kz', kind: 'accounting', countries: ['KZ'], phase: 'B', crossBorder: false,
                    capabilities: ['sales', 'payments', 'refunds', 'cash_operations', 'expenses', 'counterparties', 'stock_movements'],
                    configSchema: OneCExportConfig })
export class OneCEnterpriseDataExporter implements AccountingExporter {
  async build(ctx: ProviderContext, input: AccountingExportInput, src: AccountingDataSource) {
    const cfg = ctx.config as OneCExportConfig;            // { format_version: '1.8' | …, retail_counterparty_code, vat_mode, cash_account_codes, bank_account_by_method }
    const xml = new EnterpriseDataWriter(cfg.format_version);
    const warnings: string[] = [];
    for await (const day of src.salesByDay(input)) {        // поток по дням и филиалам — без загрузки периода в память
      xml.retailSalesReport({ date: day.date, branchCode: day.branchCode, lines: day.lines.map(toNomenclatureLine), vat: day.vat });
      if (day.linesWithoutNkt > 0) warnings.push(`${day.date}: ${day.linesWithoutNkt} услуг без кода НКТ`);
    }
    for await (const p of src.payments(input)) xml.payment(mapPaymentDoc(p, cfg));      // ПКО / поступление от эквайера
    for await (const r of src.refunds(input)) xml.refund(mapRefundDoc(r, cfg));
    const fileId = await src.storeExport(xml.finish(), `1c_${input.periodFrom}_${input.periodTo}.xml`);  // S3 exports, 7 дней
    return { fileId, stats: xml.stats(), warnings };
  }
}
```

Процесс: `POST /accounting-exports {period_start, period_end, branch_id?, format, scope[]}` (право `finance.reports.read` + фича тарифа Standard+; аудит `export.requested`) → `accounting_exports(status='queued')` (DMP-17) → очередь `exports`, job `accounting.export` (семафор 1 на организацию, политика `heavy`) → `completed` + `stats` (число документов и суммы для сверки) + уведомление `export.ready` → скачивание по presigned URL (аудит `export.downloaded`).

Правила: (1) период закрыт по `branches.timezone`; (2) повторная выгрузка периода создаёт **новую** запись с теми же данными плюс поздние сторно — документы 1С идентифицируются нашим `number` (идентификатор объекта в XML = uuid нашего документа), поэтому повторная загрузка в 1С обновляет, а не дублирует [гипотеза: зависит от правил обработки в конфигурации]; (3) сторнирующие операции (D-007) выгружаются отдельными документами со ссылкой на исходный номер; (4) суммы — строки `numeric(14,2)`, без потери точности.

**Стоимость для нас:** только разработка; для клиники — бесплатно в Standard+. **Доступность:** KZ (1С:Бухгалтерия для Казахстана); UZ/KG — свои редакции 1С/иные системы — нет данных в research (C). **Этап / MoSCoW:** B / Should; XLSX-выгрузка — B / Must (как часть «расширенных отчётов»).

## 11. Агрегаторы онлайн-записи и каталоги (2GIS, Google Business Profile, DOQ.kz-подобные)

### 11.1. Рынок и доступность

| Площадка | Масштаб / факт | Доступность | Модель интеграции | Стоимость |
|---|---|---|---|---|
| **DOQ.kz** | 1 100+ клиник, 12 000 врачей, 5 стран (KZ, KG, Венгрия, Румыния, ОАЭ); привлекли > $1 млн [подтверждено: raw-market §3.2] | KZ, KG | Партнёрский API — публичной документации в research нет [нет данных в research]; вероятная модель — их виджет/кабинет клиники с передачей заявок или синхронизация расписания по API партнёра | Модель комиссии/подписки для клиники — нет данных |
| **iDoctor.kz** | 13 946 врачей, 2 500 клиник (данные 2019, устарели) [raw-market §3.2] | KZ | Нет данных | Нет данных |
| **2ГИС** | Главный справочник: «стоматология» — Алматы 1 225, Астана 781, Шымкент 616, Ташкент 965, Бишкек 602 карточек [подтверждено: raw-market §4.1] | KZ, UZ, KG | Кнопка «Записаться» в карточке организации ведёт на внешнюю ссылку (наш `book.tisi.kz/<slug>` с UTM) [гипотеза: наличие партнёрской программы онлайн-записи 2ГИС с API проверить]; `integration_connections.type='two_gis_booking'` уже предусмотрен database-design §17.2 | Размещение карточки — бесплатно/рекламные тарифы 2ГИС [нет данных в research] |
| **Google Business Profile** | Карточка в Google Maps/Поиске | KZ, UZ, KG | Кнопка «Записаться» / ссылка на запись (URL онлайн-записи); программа Reserve with Google требует партнёрства с Google [гипотеза: доступность для KZ не проверена] | Бесплатно |
| **Instagram / WhatsApp-бизнес-профиль** | Основной канал привлечения малых клиник [гипотеза] | — | Ссылка на онлайн-запись в профиле, UTM | Бесплатно |
| ПроДокторов (РФ) | Интеграции у Dentist Plus и Medods [raw-market §3.2] | РФ | — | Вне рынка (не наш этап) |

### 11.2. Подход по уровням

| Уровень | Что делаем | Этап / MoSCoW |
|---|---|---|
| **L0 — ссылка с атрибуцией** | Для каждой площадки генерируем ссылку `book.tisi.kz/<slug>?utm_source=2gis&utm_medium=listing&branch=<id>` и QR; заявка получает `booking_requests.utm` и `patients.source_id` (`acquisition_sources` «2GIS», «Google», «Instagram»); отчёт «Источники записей» | A / Must (часть BOOK) |
| **L1 — приём заявок по вебхуку** | Площадка присылает заявку на `/hooks/{aggregator}/{connection_id}` (HMAC по `webhook_secret_encrypted`, DMP-22) → `booking_requests (status='pending')` через тот же сервис, что и наша онлайн-запись (те же проверки: hold слота, лимиты, дубли пациента) → обратное уведомление `notifyStatus` при подтверждении/отклонении | B / Could (под конкретного партнёра с API) |
| **L2 — публикация каталога и слотов** | Площадка показывает наши свободные слоты в реальном времени: push каталога (`pushCatalog`) и слотов (`pushAvailability`) или pull — площадка вызывает наш партнёрский API `GET /partner/v1/availability` (API-ключ партнёра, scope `booking:read`) | C / Could |

```ts
// apps/api/src/integrations/providers/aggregator-generic/generic-aggregator.provider.ts
export const GenericAggregatorConfig = z.object({
  partner_code: z.enum(['doq', 'two_gis', 'google_reserve', 'other']),
  inbound_hmac_secret: z.string().min(32),
  outbound_base_url: z.url().optional(),       // для notifyStatus / pushCatalog, если партнёр поддерживает
  outbound_api_key: z.string().optional(),
  auto_confirm: z.boolean().default(false),    // по умолчанию заявки от площадок подтверждает администратор
});

export const AggregatorBookingEvent = z.object({
  external_booking_id: z.string(), version: z.number().int(),
  action: z.enum(['create', 'cancel', 'reschedule']),
  branch_external_id: z.string(), doctor_external_id: z.string().optional(), service_external_id: z.string().optional(),
  start: z.iso.datetime({ offset: true }), duration_min: z.number().int().positive().optional(),
  patient: z.object({ full_name: z.string().min(2).max(200), phone: z.string(), comment: z.string().max(1000).optional() }),
  consents: z.object({ personal_data: z.literal(true), marketing: z.boolean().default(false) }),
});

@Injectable()
export class AggregatorBookingHandler {
  constructor(private readonly booking: BookingPublicService, private readonly mappings: ExternalMappingService) {}

  async handle(ctx: ProviderContext, e: z.infer<typeof AggregatorBookingEvent>) {
    const branchId = await this.mappings.resolve(ctx.connectionId, 'branch', e.branch_external_id);   // DMP-18
    const doctorId = e.doctor_external_id && await this.mappings.resolve(ctx.connectionId, 'employee', e.doctor_external_id);
    const serviceId = e.service_external_id && await this.mappings.resolve(ctx.connectionId, 'service', e.service_external_id);
    if (e.action === 'create')
      return this.booking.createRequest({
        branchId, doctorId, serviceId, start: e.start, fullName: e.patient.full_name, phone: e.patient.phone,
        comment: e.patient.comment, source: 'online_booking', utm: { source: ctx.descriptorCode, external_id: e.external_booking_id },
        idempotencyKey: `${ctx.connectionId}:${e.external_booking_id}:${e.version}`,       // повтор вебхука не создаёт дубль
        consentSource: 'online_booking', marketingConsent: e.consents.marketing,
      });
    if (e.action === 'cancel') return this.booking.cancelByExternalRef(ctx.connectionId, e.external_booking_id, 'cancelled_by_patient');
    return this.booking.rescheduleRequest(ctx.connectionId, e.external_booking_id, e.start);
  }
}
```

Правила: (1) заявка от площадки **никогда не обходит** конфликтный контроль — слот проверяется `EXCLUDE`-ограничением, при конфликте площадке возвращается `409` в формате партнёра и заявка `rejected`; (2) пациент сопоставляется по телефону, дубли — через стандартный механизм PAT; (3) согласие на обработку ПДн собирает площадка — фиксируем `patient_communication_consents.source='online_booking'` с указанием площадки в `utm`; маркетинговое — только если передано явно; (4) очередь — `webhooks-inbound` (приём), `integrations-sync` (`aggregator.push-catalog`, `aggregator.push-availability` раз в 5 мин и по событиям `appointment.*`); (5) права настройки — `booking.settings.manage` + `org.integrations.manage`.

**Юридическое:** площадка — самостоятельный оператор ПДн пациента (собирает их сама) и передаёт их клинике; договор клиники с площадкой — забота клиники; мы обрабатываем полученные данные как третье лицо по поручению клиники ([raw-legal §1.2](../../research/raw-legal.md); ⚖ квалификация «третьего лица» — SEC OQ-1). Площадки с серверами вне РК, получающие наши слоты (без ПДн пациентов), — не трансграничная передача ПДн; push имён врачей — ПДн сотрудников (минимальные, публичные в профиле клиники) — отражается в согласии сотрудника [гипотеза].

## 12. ЭЦП и электронный документооборот: NCALayer, eGov Mobile

### 12.1. Правовая основа

| Норма | Следствие для продукта | Источник |
|---|---|---|
| Цифровой кодекс РК (№ 255-VIII, с 12.07.2026): ЭЦП равнозначна собственноручной (ст. 49); SMS/push-код — «цифровое подтверждение», не ЭЦП (ст. 47) | Простая подпись PIN (MVP) — внутреннее подтверждение авторства; юридически значимая подпись врача — только ЭЦП НУЦ | D-015; [raw-legal §3.1](../../research/raw-legal.md) |
| П. 9 ДСМ-30: медработник документирует в МЦС электронные записи, включая информированное согласие, **с ЭЦП медработника** | Для REG/МЦС ЭЦП врача обязательна на медзаписях и согласиях | raw-legal §2.3, §3.3 |
| ДСМ-80 (ред. 2025, вторичный пересказ): поддержка всех носителей ключей аккредитованного УЦ, экспорт документов со всеми подписями, проверка полномочий подписанта, хранение неизменными с метками времени и статусом отзыва; журнал неуспешных попыток аутентификации по ЭЦП; MFA, в т.ч. с цифровыми сертификатами | CMS с TSP и OCSP-ответом хранится весь срок хранения документа; вход по ЭЦП как второй фактор (B) | raw-legal §2.4 |
| Согласие пациента на медвмешательство — письменно (форма МЗ) или электронный документ с ЭЦП пациента; графическая подпись на планшете ЭЦП не является — [ЮРИСТ] | Подпись пациента через eGov Mobile QR — надёжный вариант; `patient_tablet` — до заключения юриста как дополнение к бумаге | raw-legal §3.3 |

### 12.2. Способы подписания

| Метод (`signatures.method`) | Кто | Как | Где работает | Этап |
|---|---|---|---|---|
| `simple_pin` | Сотрудник | Повторный ввод PIN/пароля; фиксируются хэш, время, IP, сессия | Везде | A (Must) |
| `eds_ncalayer` | Врач, руководитель | **NCALayer** — локальное приложение НУЦ РК на ПК; браузер связывается с ним по WebSocket `wss://127.0.0.1:13579`, передаёт данные, получает CMS [raw-legal §3.2] | Windows/macOS/Linux ПК; **не работает на телефонах** | B (REG, Must для REG) |
| `egov_mobile` | Врач, **пациент** | **QR-подписание через eGov Mobile**: ИС показывает QR, приложение скачивает данные, подписывает ключом в приложении и возвращает подпись; NCALayer не нужен. Требуется регистрация на **Smart Bridge** (sb.egov.kz) и заявка на подключение к сервису QR-подписания — «процесс может затянуться» [raw-legal §3.2] | Любое устройство с eGov Mobile | B (REG) — подать заявку на Smart Bridge в мес. 1–2 |
| `patient_tablet` | Пациент | Рукописная подпись на планшете (canvas → PNG) | Планшет на ресепшене | A (как дополнительное подтверждение; юр. сила — [ЮРИСТ]) |

### 12.3. Технический поток NCALayer

```mermaid
sequenceDiagram
  autonumber
  participant D as Врач (SPA)
  participant N as NCALayer (wss://127.0.0.1:13579)
  participant API as api: SignaturesModule
  participant TSP as TSP/OCSP НУЦ РК
  D->>API: POST /medical-records/{id}/sign/prepare {method:'eds_ncalayer'} (If-Match)
  API->>API: канонизация (RFC 8785) → content_hash; challenge (DMP: signature_challenges, 5 мин)
  API-->>D: {challenge_id, data_to_sign: base64(content_hash || meta)}
  D->>N: {module:'kz.gov.pki.knca.basics', method:'sign', args:{allowedStorages:['PKCS12','AKKaztokenStore','AKKZIDCardStore'], format:'cms', data, signingParams:{decode:true, encapsulate:false, digested:false, tsaProfile:{}}, signerParams:{extKeyUsageOids:['1.3.6.1.5.5.7.3.4'], iin: employees.iin}}}
  N-->>D: CMS (base64)
  D->>API: POST /medical-records/{id}/sign {method:'eds_ncalayer', challenge_id, cms}
  API->>API: проверка CMS: подпись над data_to_sign, цепочка до корневых НУЦ РК, срок действия
  API->>TSP: OCSP (статус сертификата), TSP (метка времени, если не вложена)
  TSP-->>API: good, tsp token
  API->>API: ИИН из сертификата (SERIALNUMBER=IIN…) == employees.iin (расшифрованный) — иначе 422 SIGNER_MISMATCH
  API->>API: INSERT signatures(certificate_info: subject, iin, serial, issuer, validity, ocsp, tsp), medical_record_versions(kind='signed'), outbox medical_record.signed
  API-->>D: 200 {status:'signed', version}
```

```ts
// apps/web/src/services/signing/ncalayer.ts — клиент NCALayer (только ПК; на мобильных метод скрыт)
export async function signWithNcaLayer(dataB64: string, iin?: string, timeoutMs = 120_000): Promise<string> {
  const ws = new WebSocket('wss://127.0.0.1:13579/')
  await onceOpen(ws, 3_000).catch(() => { throw new SigningError('NCALAYER_NOT_RUNNING') })   // UI: «Запустите NCALayer» + ссылка на pki.gov.kz
  try {
    const reply = await requestOnce(ws, {
      module: 'kz.gov.pki.knca.basics', method: 'sign',
      args: { allowedStorages: ['PKCS12', 'AKKaztokenStore', 'AKKZIDCardStore', 'AKEToken72KStore', 'AKJaCartaStore'],
              format: 'cms', data: dataB64,
              signingParams: { decode: true, encapsulate: false, digested: false, tsaProfile: {} },
              signerParams: { extKeyUsageOids: ['1.3.6.1.5.5.7.3.4'], ...(iin ? { iin } : {}) }, locale: currentLocale() },
    }, timeoutMs)
    if (reply.status !== true) throw new SigningError(reply.code === '500' ? 'NCALAYER_CANCELLED' : 'NCALAYER_ERROR', reply.message)
    return reply.body.result[0] as string                    // CMS base64
  } finally { ws.close() }
}
// Параметры API модуля basics — по документации НУЦ (pki.gov.kz) актуальной версии NCALayer; проверить при реализации.
```

```ts
// apps/api/src/integrations/providers/kz-eds/kz-eds.verifier.ts
@Injectable()
export class KzEdsVerifier {
  constructor(private readonly trust: KzTrustStore /* корневые и промежуточные сертификаты НУЦ РК, обновление по cron */,
              private readonly ocsp: OcspClient, private readonly tsp: TspClient) {}

  async verify(cmsB64: string, expectedData: Buffer, expectedIin: string): Promise<VerifiedSignature['certificateInfo']> {
    const cms = parseCms(Buffer.from(cmsB64, 'base64'))                          // pkijs / @peculiar/x509 + ГОСТ 34.10-2015 (поддержка ГОСТ-алгоритмов РК — через библиотеку с ГОСТ, см. IQ-3)
    if (!cms.verifyDetached(expectedData)) throw new DomainError('SIGNATURE_INVALID')
    const chain = await this.trust.buildChain(cms.signerCertificate)            // до корня НУЦ РК
    const ocsp = await this.ocsp.check(cms.signerCertificate, chain.issuer)     // good | revoked | unknown
    if (ocsp.status !== 'good') throw new DomainError('CERTIFICATE_REVOKED', { status: ocsp.status })
    const iin = extractIin(cms.signerCertificate)                               // из SERIALNUMBER субъекта
    if (iin !== expectedIin) throw new DomainError('SIGNER_MISMATCH')
    const tsp = cms.timestampToken ?? await this.tsp.stamp(cms.signatureValue)  // метка времени для долговременного хранения
    return { subjectCn: cms.signerCertificate.subjectCn, iin, serial: cms.signerCertificate.serial, issuer: chain.issuerCn,
             validFrom: cms.signerCertificate.notBefore, validTo: cms.signerCertificate.notAfter, ocspStatus: 'good', tsp: tsp.genTime };
  }
}
```

### 12.4. Поток eGov Mobile (QR) — для врача и пациента

1. `POST /signatures/challenges {target:'medical_record'|'document', id, method:'egov_mobile'}` → сервер регистрирует сессию подписания в сервисе QR-подписания (через Smart Bridge) и возвращает `qrUrl` (`SignatureChallenge.qrUrl`), TTL 5 мин.
2. SPA показывает QR (на экране врача или на планшете для пациента); пациент сканирует в eGov Mobile, видит документ (наш presigned URL на PDF/HTML, доступный только по токену сессии подписания, 5 мин) и подписывает.
3. Сервис QR-подписания возвращает подписанные данные нашему callback-эндпоинту (`/hooks/egov_qr/{connection_id}`) или мы опрашиваем статус (`integrations-sync`); результат — `VerifiedSignature` → `signatures(method='egov_mobile')`, `documents.status='signed'`.
4. Протокол обмена и требования Smart Bridge — по документам eGov после регистрации (детали в research отсутствуют) — IQ-2.

### 12.5. Требования хранения и проверки

- `signatures.signature_data` — CMS как есть (с вложенными сертификатами), `certificate_info` — разобранные атрибуты, `signed_payload_hash` — SHA-256 подписанного содержимого; OCSP-ответ и TSP-токен сохраняются (IG-P6) — для проверки подписи после истечения срока сертификата (требование «хранения с метками времени и статусом отзыва» ДСМ-80).
- Экспорт документа «со всеми подписями»: `GET /documents/{id}/signed-package` → ZIP (PDF + `.cms` + `verification.json`) — для пациента, суда, проверки МЗ.
- Журнал неуспешных попыток подписания/аутентификации по ЭЦП — `auth_events.event='eds_failed'` (IG-P7).
- Очередь: синхронная проверка CMS в запросе (≤ 2 с: OCSP с таймаутом 3 с, при недоступности OCSP — подпись принимается со статусом `ocsp_status='unknown'` и задачей `integrations-sync`/`eds.ocsp-recheck` [решение — IQ-4]); метки времени — синхронно.
- **Доступность:** только KZ (НУЦ РК). UZ (E-IMZO) и KG (ЭЦП ГРС/Тундук) — нет данных в research, отдельные `SignatureProvider` на этапе C.
- **Стоимость:** NCALayer и ЭЦП НУЦ для физлиц/сотрудников — бесплатны [общеизвестно, проверить для юрлиц]; Smart Bridge — регистрация и согласование (стоимость/сроки — нет данных).

## 13. Национальные системы здравоохранения РК (ЭПЗ / платформа ЭЗ / СУР-2 / DAMUMED)

### 13.1. Что известно и что нет

| Контур | Что это | Обязанность | Статус данных |
|---|---|---|---|
| **Национальный электронный паспорт здоровья** (ЭПЗ) | Гос. ресурс (ст. 58, 60 Кодекса о здоровье) | «Субъекты здравоохранения **обязаны** обеспечить передачу данных в Нацпаспорт здоровья» в объёме и периодичности, которые определяет МЗ (ст. 60 п. 2); частные клиники — субъекты здравоохранения (ст. 63(2)) | Норма подтверждена [raw-legal §2.2]; **объём, форматы, API — неизвестны** |
| **Платформа «электронного здравоохранения»** | Оператор определяется Правительством (ст. 59-1, с 12.07.2026) | Интеграция МЦС «по мере готовности» | [raw-legal §2.2, §2.5] |
| **СУР-2** (учёт ресурсов) | ИС МЗ | Все субъекты здравоохранения обязаны вести учётную запись в СУР-2 | [raw-legal §2.4]; у Dentist Plus — только статья, интеграции нет [raw-dentist-plus §19] |
| Сервисы идентификации пациента ГОБМП/ОСМС | Гос. сервисы | ДСМ-80 (ред. 2025): идентификация пациента через сервисы МЗ, передача расписаний врачей в реальном времени, учёт лекарств и изделий | [raw-legal §2.4], вторичный пересказ |
| Кабинет пациента eGov | Уведомление пациента об использовании его медданных (п. 14 ДСМ-30) | Через информационное взаимодействие | [raw-legal §2.3] |
| **DAMUMED** | **Коммерческая МИС** (ЦИТ «ДАМУ»), входит в перечень МЦС — **конкурент, а не госсистема** | Обязательной интеграции нет | [raw-legal §2.5]; в каталоге §2 и DMP-04 код `damumed` оставлен как возможный партнёрский обмен — переименовать в «партнёрские МИС» (IG-P8) |
| «ЕПС», «ЭРДБ» | Названия в открытых источниках 2026 года **не подтвердились** | — | [raw-legal §2.5]; код `eps` в DMP-04 — временный |

**Вывод:** обязательность передачи данных — норма закона, но **техническая спецификация отсутствует в открытом доступе**. Требуется запрос в МЗ РК / РЦЭЗ: перечень обязательных интеграций, спецификации API, порядок подключения (Smart Bridge / шлюз электронного правительства), тестовый контур, сроки — это задача №1 трека REG вместе с получением текста приказа № 79 (D-013, raw-legal §2.4 [ЮРИСТ]).

### 13.2. Архитектура RegulatoryModule (готова до получения спецификаций)

```mermaid
flowchart LR
  subgraph Domain["Доменные события (outbox)"]
    E1[medical_record.signed / amended]
    E2[appointment.created / status_changed]
    E3[procedure.performed]
    E4[employee.schedule_changed]
  end
  subgraph REG["RegulatoryModule"]
    P[SubmissionPlanner<br/>правила: какое событие → какой документ МЗ]
    B[PayloadBuilder<br/>маппинг в формат МЗ + справочники]
    S[(regulatory_submissions<br/>DMP-04)]
    L[(regulatory_exchange_log<br/>шифрованные тела)]
    G[NationalHealthGateway<br/>адаптер на систему]
  end
  E1 & E2 & E3 & E4 --> P --> S
  S -->|regulatory.dispatch-due / submission.send| B --> G
  G <-->|HTTPS / ШЭП, ЭЦП организации| MZ[(Системы МЗ РК)]
  G --> L
  G -->|accepted/rejected| S
  S -->|rejected| N[Уведомление integration.error<br/>+ задача ответственному]
```

```ts
// apps/api/src/modules/regulatory/submission.planner.ts
export interface SubmissionRule {
  system: NationalSystem;
  documentKind: string;                                   // 'visit_record' | 'dental_card_form' | 'doctor_schedule' | …
  on: DomainEventType[];
  applies(evt: EventEnvelope, org: OrganizationRegSettings): boolean;   // организация включила REG, есть лицензия/код МО, пациент — гражданин РК и т.п.
  requiresSignature: 'doctor' | 'organization' | 'none';
  deadline?: (evt: EventEnvelope) => Date;                // если МЗ установит срок передачи
}

@OnDomainEvent('medical_record.signed', 'medical_record.amended', 'appointment.status_changed', 'procedure.performed', 'employee.schedule_changed')
async plan(evt: EventEnvelope) {
  const org = await this.settings.forOrganization(evt.organizationId);
  if (!org.regulatory.enabled) return;                                      // фича включается после подключения клиники к МЗ
  for (const rule of this.rules.for(evt.type)) {
    if (!rule.applies(evt, org)) continue;
    await this.submissions.enqueue({                                        // INSERT … ON CONFLICT (ux_regsub__entity) DO NOTHING
      system: rule.system, documentKind: rule.documentKind, entityType: evt.aggregateType, entityId: evt.aggregateId,
      entityVersion: evt.payload.version ?? null, patientId: evt.payload.patient_id ?? null,
      nextAttemptAt: new Date(), status: 'pending',
    });
  }
}
```

Правила:

1. **Отправка только подписанного:** медзапись уходит в МЗ только в статусе `signed` (версия фиксируется в `entity_version`); исправление (`amended`) — новая отправка с версией, ссылкой на предыдущий `external_id` (если МЗ поддерживает исправления).
2. **ЭЦП:** если МЗ требует подписи — используется подпись врача из `signatures` (CMS над тем же `content_hash`) и/или ЭЦП организации (ключ организации хранится в HSM/KMS ячейки — IQ-5).
3. **Ретраи:** очередь `regulatory` (concurrency 2, политика `regulatory`, system-architecture §8.2), после исчерпания — `next_attempt_at` и `regulatory.dispatch-due` каждые 5 мин; `rejected` (ошибка данных) не повторяется автоматически — задача ответственному с текстом ошибки МЗ.
4. **Журнал обмена** (`regulatory_exchange_log`, DMP-04): тела запросов/ответов шифруются DEK организации, хэш — открыт; хранится не меньше срока хранения медзаписи (раздел D-015 о сроках) [гипотеза: срок журнала обмена уточнить с МЗ].
5. **Справочники МЗ** (МКБ-10 РК, номенклатура услуг, коды МО, НКТ) — `dictionary.sync` в `regulatory`; версии справочников хранятся, маппинг наших `services`/`diagnoses` → коды МЗ — через `external_resource_mappings` или справочные поля (IG-P9).
6. **Подключение ПО к госсистемам** влечёт применение ЕТ ИКТ и ИБ (ПП № 832, п. 2, 92) — хостинг в РК, протокол испытаний ИБ ([raw-legal §2.5, §5.2](../../research/raw-legal.md)) — учитывается в треке REG.

**Доступность:** только KZ. UZ (DMED/EMR UZ) и KG — нет данных в research (C). **Стоимость:** разработка + испытания ИБ (стоимость и сроки неизвестны — [ЮРИСТ], raw-legal §2.4). **Этап / MoSCoW:** REG — Must (без этого нельзя быть основной МЦС, D-013); техническая реализация адаптеров — после получения спецификаций (ориентир этап B).

## 14. Объектное хранилище в РК (S3-совместимое)

### 14.1. Требования

- **Локализация.** Снимки, фото, PDF документов, экспорты, записи разговоров, бэкапы — ПДн и медданные пациентов РК; хранятся только на серверах, физически размещённых в РК (ст. 12(2) Закона о ПД; п. 19 ДСМ-30; п. 92 ЕТ — [raw-legal §1.5, §8.1](../../research/raw-legal.md)). Это касается **всех** копий: основной зоны, реплики, DR, версий объектов.
- **Сроки:** изображения — 10 лет (взрослые) / 15 лет (дети), резервирование меддокументации на весь срок хранения (п. 21–23, 26 ДСМ-30, [raw-legal §2.3](../../research/raw-legal.md)) → нужны холодные классы хранения и lifecycle-правила.
- **Безопасность:** SSE (AES-256), версионирование, запрет публичных бакетов, удаление версий только ролью ретеншн-движка (SEC-073, SEC-074); Object Lock для бэкапов ([../06-security/backup-recovery.md](../06-security/backup-recovery.md) §5).
- **API:** S3-совместимый (AWS Signature V4, presigned PUT/GET, multipart, versioning, lifecycle, CORS). Мы не используем расширения конкретного провайдера → смена провайдера = смена endpoint и ключей (`StorageProvider`, §4.10).

### 14.2. Провайдеры (ориентиры, декабрь 2026)

| Провайдер | ЦОД в РК | S3 | Классы | Цена (ориентир) | Комментарий | Приоритет |
|---|---|---|---|---|---|---|
| **Yandex Cloud, регион «Казахстан»** | Да, зона `kz1-a` (одна зона) | Object Storage, `storage.yandexcloud.kz` | Standard / Cold / Ice | Standard ≈ 16,67 ₸/ГБ·мес; Cold ≈ 8,91 ₸; Ice ≈ 4,45 ₸; GET ≈ 3,26 ₸/10 тыс.; исходящий трафик ≈ 12,69 ₸/ГБ (с НДС, на 13.11.2026) [подтверждено: raw-legal §5.4] | Публичные цены, DPA для KZ, заявление о соответствии Закону 94-V [заявление вендора]; одна зона → второй ЦОД у другого провайдера | **1** (основной кандидат A) |
| **PS Cloud (ps.kz)** | Несколько ЦОД, оптическое кольцо | S3 и OpenStack Swift | universal / cold / archive | Публичных цен нет (калькулятор/запрос) [raw-legal §5.4] | ISO/IEC 27001:2022, СТ РК ISO/IEC 27001:2023, PCI DSS [заявление вендора] | **1–2** (основной или второй ЦОД) |
| **Kazteleport** | 5 ЦОД, Tier III (Sairam, Ерейментау) | Заявлено «Объектное хранилище S3» | нет данных | По запросу [raw-legal §5.4] | Кандидат на площадку бэкапов/DR | 2 |
| **QazCloud** (Казахтелеком, платформа VK Cloud) | Да | Не указано на главной | нет данных | По запросу [raw-legal §5.4] | Проверить наличие S3 API | 3 |
| **Hoster.kz** | Расположение ЦОД не указано | Не указано | — | Серверы от 3 100 ₸/мес [raw-legal §5.4] | Не подходит без подтверждения ЦОД в РК | — |
| **Self-hosted** (MinIO/Ceph RGW на арендованных серверах в РК) | Да (где арендуем) | S3-совместимый | Сами | CAPEX/OPEX серверов | Запасной вариант, если у облаков нет Object Lock или цены выше; требует собственной эксплуатации | Резерв |

UZ / KG: провайдеры S3 с ЦОД в стране — нет данных в research (этап C, ячейка `uz1`).

**Чек-лист выбора** (по raw-legal §5.4 [ИНТЕРПРЕТАЦИЯ]): (1) все зоны, включая бэкап/DR, — в РК; (2) юрлицо-резидент и договор с DPA; (3) ISO 27001 и, при появлении, аттестат ЦОД по требованиям МИИЦР; (4) KMS/СКЗИ в РК (п. 48 ЕТ); (5) возможность пройти испытания ИБ МЦС на этой инфраструктуре; (6) **технически:** Object Lock (compliance mode), версионирование, lifecycle с переходом классов, SSE-KMS, логи доступа к бакету, отдельные ключи доступа на бакет/префикс, multipart до 5 ГБ, межпровайдерная выгрузка без ограничения скорости.

### 14.3. Бакеты, ключи, классы

| Бакет | Содержимое | Версионирование | Lifecycle | Доступ |
|---|---|---|---|---|
| `tisi-kz1-files` | Снимки, фото, PDF документов, подписи, аватары, записи звонков (`org/{org_id}/{yyyy}/{mm}/{uuid}`) | Вкл. | Нетекущие версии → удаление через 35 дней (кроме удержанных legal hold — копия в `tisi-kz1-hold`); текущие объекты `kind IN ('xray','ct','photo')` старше 365 дней без доступа → Cold (если класс поддерживается) | `api` — только presign; `worker` — get/put/delete текущей версии; `tisi_retention` — delete версий |
| `tisi-kz1-exports` | Архивы экспорта, отчёты XLSX, выгрузки 1С | Выкл. | Удаление через 7 дней (R-15) | `worker` put; presign GET инициатору |
| `tisi-kz1-imports` | Исходные файлы импорта и файлы ошибок | Выкл. | 30 дней (R-16) | `worker` |
| `tisi-kz1-quarantine` | Файлы с `scan_result` ≠ `clean` | Выкл. | 30 дней, затем удаление | Только служба безопасности |
| `tisi-kz1-hold` | Копии объектов под юридической блокировкой | Вкл. + Object Lock (governance) | Нет (снимается вручную) | `tisi_retention` |
| `tisi-kz1-backups` (второй ЦОД/провайдер) | pgBackRest-репозиторий, реплика `files` | Вкл. + Object Lock (compliance, 35 дней) | backup-recovery §4–§5 | Учётка ячейки — только запись |

```ts
// packages/config/src/storage.ts — конфигурация провайдера (значения — из секрет-менеджера)
export const storageConfigSchema = z.object({
  STORAGE_PROVIDER: z.enum(['yandex_kz', 'ps_cloud', 'kazteleport', 'minio']),
  S3_ENDPOINT: z.string().url(),                 // https://storage.yandexcloud.kz
  S3_REGION: z.string().default('kz1'),
  S3_FORCE_PATH_STYLE: z.coerce.boolean().default(false),
  S3_BUCKET_FILES: z.string().default('tisi-kz1-files'),
  S3_BUCKET_EXPORTS: z.string().default('tisi-kz1-exports'),
  S3_SSE: z.enum(['AES256', 'aws:kms']).default('aws:kms'),
  S3_KMS_KEY_ID: z.string().optional(),
  S3_PRESIGN_PUT_TTL_SEC: z.coerce.number().default(300),
  S3_PRESIGN_GET_TTL_SEC: z.coerce.number().default(120),
  S3_RESIDENCY_ASSERT: z.literal('KZ'),          // старт процесса падает, если endpoint не из allowlist РК (SEC-135)
});
```

### 14.4. Потоки

- **Загрузка:** presigned PUT (5 мин, `Content-Length` ≤ лимита `kind`, `x-amz-checksum-sha256`) → `files.status='uploading'` → `POST /files/{id}/complete` → `files-process`/`scan-and-thumbnail` (ClamAV, sniffing, EXIF, превью) → `ready` (system-architecture §6.5, SEC-068–SEC-071).
- **Просмотр:** presigned GET 2 мин после проверки права и записи аудита (SEC-072); превью кэшируются браузером по `ETag`, но не CDN (CDN вне РК запрещён; CDN в РК — открытый вопрос IQ-8).
- **CBCT (C):** multipart до 2 ГБ, части по 16 МБ, параллельно 4; `dicom-index` извлекает `StudyInstanceUID`, серию и превью среза.
- **Удаление:** логическое (`files.deleted_at`) → физическое по сроку движком хранения ([../06-security/data-protection.md](../06-security/data-protection.md) §13.8), включая все версии.
- **Ретраи:** S3 SDK — 3 попытки, экспоненциально, таймаут 30 с на запрос (кроме multipart-частей — 120 с); при недоступности S3 — баннер «Загрузка снимков временно недоступна», запись приёма и медзаписи не блокируются (§1 п. 8).
- **Мониторинг:** синтетика put/get/delete каждые 5 мин на служебный префикс `_probe/`; метрики `s3_request_duration`, `s3_errors_total{op}`; рост объёма по организациям → `usage_counters` (DMP-16, квота хранилища тарифа).

**Этап / MoSCoW:** A — Must. **Доступность:** KZ (UZ/KG — C). **Стоимость (оценка):** 1 клиника ≈ 5–20 ГБ/год снимков [гипотеза]; при 1 000 клиник × 15 ГБ = 15 ТБ/год ≈ 250 тыс. ₸/мес в Standard по ценам Yandex KZ (без реплики и трафика) [расчёт по raw-legal §5.4].

## 15. Стоматологическое оборудование: рентген-ПО, DICOM, интраоральные камеры

### 15.1. Реальность клиник и что делаем

Рентгенографические системы (визиографы, ОПТГ, КЛКТ) управляются **локальным ПО вендора** на ПК в кабинете (Dürr VistaSoft, Dentsply Sirona Sidexis, Planmeca Romexis, Carestream CS Imaging, Vatech EzDent-i и др.) [общеизвестно; в research — только упоминание вкладки «Снимки (Рентген)» у Dentist Plus, raw-dentist-plus §6]. Облачная система не может обращаться к ПК клиники напрямую (NAT, отсутствие белого IP, ИБ клиники). Поэтому:

| Уровень | Механизм | Этап | MoSCoW |
|---|---|---|---|
| L0 | Ручная загрузка файла (drag & drop) в карточку пациента — JPEG/PNG/TIFF/DICOM | A | Must |
| L1 | **`tisi-bridge`** — локальный агент: папка-наблюдатель (экспорт из рентген-ПО) → автозагрузка с сопоставлением пациенту | B | Should |
| L2 | Мост «открыть пациента в рентген-ПО» (передача ФИО/номера карты через командную строку/`bridge`-файл вендора) | B–C | Could |
| L3 | DICOM: просмотр в браузере (OHIF/Cornerstone3D), приём DICOM C-STORE от модальности через агент | C | Could |
| L4 | Интраоральные камеры: захват кадра из браузера (WebRTC `getUserMedia`, UVC-камеры) или через агент (папка) | B | Should |

### 15.2. Агент `tisi-bridge`

- **Технология:** Go (один бинарник, Windows 10/11 x64 как основная платформа, macOS — C), служба Windows, автообновление с проверкой подписи (Authenticode + наш ed25519-манифест), MSI-установщик. Причина Go, а не Node/Electron: размер ~10 МБ, нет зависимостей, работа на старых ПК кабинета.
- **Сопряжение:** администратор в «Настройки → Оборудование» создаёт агента (`device_agents`, DMP-15) → одноразовый код сопряжения (8 символов, 15 мин) → агент обменивает его на токен (`token_hash` в БД, сам токен — в Windows DPAPI). Агент — **только клиент** (исходящий HTTPS 443 на `api.tisi.kz`); входящих портов нет.
- **Наблюдение:** `fsnotify` + периодический скан (на случай сетевых папок SMB, где события ненадёжны); файл считается готовым, если размер не меняется 5 с; маски из `watch_config` (`*.dcm`, `*.jpg`, `*.tif`, `*.png`).
- **Сопоставление с пациентом** (`PatientHint`): (1) DICOM-теги `PatientID`/`PatientName`/`PatientBirthDate`; (2) шаблон имени файла/подпапки из `watch_config` (например, `{card_number}_{lastName}_*.jpg` — VistaSoft/Sidexis позволяют настроить шаблон экспорта); (3) иначе — `needs_matching`: файл попадает во «Входящие снимки» филиала, ассистент вручную привязывает к пациенту (или к текущему приёму в кабинете — подсказка по `appointments` кресла агента в окне ±30 мин).
- **Очередь на диске** (SQLite): при отсутствии сети файлы ждут; повтор с экспоненциальной задержкой до 1 ч; дедупликация по SHA-256 (сервер отвечает `409 duplicate`, если такой `sha256` уже есть у пациента).
- **Безопасность:** токен агента даёт только `requestUpload`/`completeUpload`/`heartbeat` для своего филиала; загрузка идёт по presigned PUT в S3 РК; исходный файл на ПК не удаляется (это зона рентген-ПО); логи агента без ПДн (только хэши и ID). Отзыв: `device_agents.status='revoked'` → 401 → агент останавливается.
- **Мониторинг:** `heartbeat` каждые 60 с; `last_seen_at` > 10 мин в рабочие часы филиала → уведомление администратору «Рентген-мост не на связи».

```mermaid
sequenceDiagram
  participant X as Рентген-ПО (VistaSoft/Sidexis)
  participant A as tisi-bridge (ПК кабинета)
  participant API as api.tisi.kz
  participant S3 as S3 tisi-kz1-files
  participant W as worker (files-process)
  X->>A: экспорт OPG_00123_Иванов.dcm в C:\XrayExport
  A->>A: файл стабилен 5 с, SHA-256, DICOM-теги
  A->>API: requestUpload(meta, patientHint)
  API->>API: files(status=uploading, source=xray_bridge, device_agent_id)
  API-->>A: presigned PUT
  A->>S3: PUT (TLS)
  A->>API: completeUpload(fileId)
  API->>W: outbox file.uploaded → scan-and-thumbnail, dicom-index
  W-->>API: ready; сопоставление: matched | needs_matching
  API-->>Кабинет: WS file.ready (комната patient:{id} / branch:{id}:inbox)
```

### 15.3. DICOM

- Хранение: исходный DICOM-файл без изменения (требование СТ РК ISO 12052-2021 по п. 21–23 ДСМ-30 [raw-legal §2.3]) + извлечённые метаданные (`files.dicom_study_uid`, серия, модальность, дата) + PNG-превью.
- Просмотр: этап A — превью и скачивание исходника (врач открывает в своём просмотрщике); этап C — встроенный просмотрщик на базе **Cornerstone3D/OHIF** (MIT) с отдачей через собственный DICOMweb-прокси (WADO-RS `GET /dicomweb/studies/{uid}/...` поверх S3, presign на каждый фрейм) — без PACS-сервера. КЛКТ (сотни срезов, ≤ 2 ГБ): загрузка zip-архива серии, индексация в `dicom-index`, рендеринг MPR в браузере (WebGL) — Could / C.
- Анонимизация DICOM при экспорте за пределы клиники (ИИ, обучение) — удаление тегов PS3.15 Basic Profile (Patient Name/ID/BirthDate, Institution) до отправки (§16).
- PACS-интеграция (C-STORE/C-FIND) — Won't-now; при необходимости агент принимает C-STORE на локальном порту (DCMTK `storescp`-эквивалент на Go) и складывает файлы в наблюдаемую папку.

### 15.4. Интраоральные камеры

- UVC-камеры (большинство USB-камер) видны браузеру как веб-камера: компонент `CameraCapture` в карточке визита (`getUserMedia`, снимок по кнопке/педали, которую ОС видит как клавишу) → загрузка как `files.kind='photo'`, `attachments.category='intraoral_photo'`, `source='intraoral_camera'`.
- Камеры с собственным ПО — через папку агента (L1).
- HTTPS обязателен (уже есть); разрешение камеры запрашивается один раз на рабочее место.

**Доступность:** не зависит от страны. **Стоимость:** собственная разработка; лицензии вендоров рентген-ПО не нужны для режима «папка экспорта» [гипотеза: L2 мост открытия пациента у некоторых вендоров требует SDK/партнёрства — IQ-9]. **Очереди:** `files-process` (`scan-and-thumbnail`, `dicom-index`). **Ретраи:** на стороне агента; сервер идемпотентен по `(organization_id, patient_id, sha256)`.

## 16. ИИ-анализ снимков (Diagnocat-подобные сервисы)

### 16.1. Рынок и позиция

- Прецедент: Dentist Plus — «отправка снимка в один клик, расшифровка в карте», вкладка Diagnocat в визите [заявление вендора: raw-dentist-plus §6, §16.4]. Для владельцев это заметный аргумент в демо.
- Где обрабатываются данные Diagnocat и аналогов, есть ли у них ЦОД в РК — **нет данных в research** [гипотеза: обработка за пределами РК] → интеграция по умолчанию считается **трансграничной передачей медданных**.
- Правовые рамки: локализация хранения (ст. 12(2)) не запрещает передачу копии при соблюдении ст. 16 (трансграничная передача) — но для медданных нужна отдельная правовая оценка и, вероятно, отдельное письменное согласие пациента [ИНТЕРПРЕТАЦИЯ, raw-legal §1.5–1.6, [ЮРИСТ]]; если результат ИИ влияет на решения о пациенте — ст. 19-1 (автоматизированные решения, с 18.01.2026) [raw-legal §1.10]: у нас ИИ **только предлагает**, решение принимает врач. Если сервис позиционируется как средство диагностики — это может быть медицинское изделие с требованием регистрации в РК [ЮРИСТ] (ответственность вендора ИИ, но клиника должна использовать зарегистрированное изделие).

### 16.2. Техническая схема

```mermaid
sequenceDiagram
  participant D as Врач (SPA)
  participant API as api
  participant W as worker (ai-analysis)
  participant P as AI-провайдер (вне РК?)
  D->>API: POST /files/{id}/ai-analyses (modality)
  API->>API: проверки: фича тарифа, интеграция включена владельцем,<br/>согласие пациента (consent_document_id), лимит
  API->>API: ai_analyses(status=queued) + outbox
  W->>W: копия снимка: DICOM — удаление тегов PS3.15; JPEG — без EXIF;<br/>псевдоним study = ai_analyses.id
  W->>P: submit (presigned GET 15 мин на обезличенную копию в tisi-kz1-files/_ai/)
  P-->>API: webhook /hooks/{provider}/{connection_id} (или poll)
  W->>P: fetchResult
  W->>API: ai_analyses.result, report_file_id (PDF в S3 РК)
  API-->>D: WS ai_analysis.completed
  D->>API: «Принять находки» → dental_chart_events(source=ai, confirmed_by=doctor) (DMP-14)
```

Правила:

1. **Минимизация:** провайдеру уходят только пиксели снимка, модальность, возраст в годах (если нужен моделью) и наш псевдоним; ФИО, ИИН, номер карты, название клиники — нет. Обезличенная копия удаляется через 24 ч.
2. **Явное включение:** владелец организации включает интеграцию (`integration_connections.type='ai_imaging'`, принятие условий провайдера, указание, что он ознакомлен с трансграничной передачей); кнопка «Анализ ИИ» скрыта, пока не включено.
3. **Согласие пациента:** шаблон `document_templates` «Согласие на передачу снимка для ИИ-анализа» (с указанием страны обработки); без подписанного согласия — 409 `consent_required` [ЮРИСТ — нужно ли, если снимок обезличен: обезличенные данные по Закону о ПД не являются ПДн, но DICOM-пиксели могут содержать вшитые надписи].
4. **Результат не меняет медкарту автоматически:** находки показываются слоем поверх формулы; перенос — только подтверждением врача (событие с `source='ai'`, DMP-14); в медзапись — пометка «использован ИИ-анализ <провайдер>, отчёт №».
5. **Очередь:** `ai-analysis` (concurrency 2, `heavy`), ретраи 5 × exp 1 мин; поллинг `analysis.poll` каждые 2 мин до 2 ч, затем `failed`.
6. **Стоимость:** у Dentist Plus — отдельная функция [raw-dentist-plus §16.4; цена в research не указана]; у нас — перепродажа пакета анализов по себестоимости + наценка или собственный договор клиники (как в D-011); учёт в `ai_analyses.cost` и `usage_counters`.

```ts
// apps/api/src/modules/ai/ai-analysis.service.ts (фрагмент)
async request(ctx: RequestContext, fileId: string, modality: AiModality) {
  await this.features.assert(ctx.organizationId, 'ai_imaging');                     // тариф + фичефлаг этапа C
  const conn = await this.connections.active(ctx.organizationId, 'ai_imaging');      // включено владельцем
  const file = await this.files.getForPatient(ctx, fileId, ['xray', 'ct', 'photo']); // RLS + scope врача
  const consent = await this.documents.findSigned(ctx, file.patientId, 'ai_imaging_consent');
  if (conn.settings.requireConsent && !consent) throw new ConflictException({ code: 'consent_required' });
  return this.tx.run(async (em) => {
    const a = await em.aiAnalyses.insert({ fileId, patientId: file.patientId, provider: conn.provider,
      status: 'queued', requestedBy: ctx.membershipId, consentDocumentId: consent?.id ?? null });
    await this.outbox.add(em, 'ai_analysis.requested', a.id, { modality });
    return a;
  });
}
```

**Доступность:** определяется провайдером (KZ/UZ/KG — нет данных). **Этап / MoSCoW:** C — Could; предварительно — юридическая оценка и DPIA ([../06-security/data-protection.md](../06-security/data-protection.md) §11).

## 17. Публичный API и исходящие вебхуки (Enterprise, этап C)

- **API:** `/api/v1` с ключами организации (`api_keys`: префикс `tsk_live_`, хэш SHA-256, скоупы из того же словаря прав, что и роли, IP-allowlist, срок жизни ≤ 1 год), rate limit по ключу (api-specification §1.9). Для сетей клиник — интеграция с их BI/ERP; OAuth-приложения третьих сторон — Won't-now.
- **Исходящие вебхуки:** подписки `webhook_endpoints(url, events[], secret_encrypted, status)`; доставка из очереди `webhooks-outbound` (system-architecture §8.2): тело — событие outbox в публичной схеме (без медконтента; для медданных — только ID и тип события, данные забираются через API со скоупом `medical.*`), заголовки `Tisi-Signature: t=<ts>,v1=<HMAC-SHA256(secret, ts + "." + body)>`, `Tisi-Event-Id`; повторы 8 раз exp (1 мин … ~4 ч), затем endpoint → `failing` и письмо владельцу; журнал `webhook_deliveries` 30 дней.
- **Ограничение резидентности:** URL вебхука может указывать за пределы РК; владелец при создании подтверждает ответственность за передачу (запись в аудите `integration.webhook_endpoint.created` с флагом `cross_border_ack`); SSRF-защита — запрет приватных диапазонов и DNS rebinding (резолв + проверка IP перед каждым запросом, SEC-063).

## 18. Эксплуатация интеграций

| Что | Как | Порог / действие |
|---|---|---|
| Здоровье подключения | `integrations-sync`/`connection.health` каждые 15 мин для каждого активного `message_channels` / `integration_connections` (проверка токена, баланса, статуса номера WABA, смены ККМ) | Ошибка 2 раза подряд → `status='error'`, `last_error`, уведомление `integration.error` владельцу/управляющему, баннер в «Интеграции» |
| Ошибки адаптеров | `integration_requests_total{provider,op,outcome}`, `integration_request_duration_seconds` | Доля ошибок провайдера > 20 % за 10 мин → алерт дежурному; > 50 % → автоматическое отключение «круга» (circuit breaker, полуоткрытое состояние через 2 мин) |
| Входящие вебхуки | `inbound_webhook_events` по статусам, задержка обработки | `received` старше 5 мин > 100 → алерт; неверная подпись > 20/ч с одного IP → блок WAF (TM-xxx «webhook spoofing» в threat-model) |
| Баланс платформенных пакетов | `usage_counters` + баланс у провайдера | < 20 % месячного объёма → письмо Tisi-финансам; < 5 % → алерт |
| Фискализация | `fiscal_receipts` `pending`/`failed` | Чек не `sent` за 15 мин > 1 % → алерт (SLO system-architecture §13.1) |
| Регуляторный обмен | `regulatory_submissions` `rejected` / просроченные `deadline` | Каждое `rejected` → задача ответственному в клинике; просрочка → алерт Tisi |
| Мост рентгена | `device_agents.last_seen_at` | > 10 мин в рабочие часы → уведомление клинике |

Каждый адаптер покрыт: (1) контрактными тестами на записанных ответах провайдера (`nock`/`msw`, фикстуры в `packages/integrations/__fixtures__`), (2) тестом проверки подписи вебхука (валидная/неверная/просроченная), (3) ночным smoke-тестом на sandbox провайдера в `staging` (где sandbox есть: Meta test numbers, Kaspi test, Webkassa demo).

## 19. Сводная матрица: этапы, приоритеты, резидентность

| # | Интеграция | Страны | Этап | MoSCoW | Очередь | Вебхук | Трансграничная передача ПДн | Ориентир стоимости | Основной риск |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Email системный | все | A | Must | `mail-system` | — | Нет (релей в РК, §6.6) | минимальна | Доставляемость |
| 2 | Email пациентам | все | A | Should | `messages-email` | bounce | Нет (релей в РК) | минимальна | Спам-фильтры |
| 3 | SMS (Mobizon, SMSC, kazinfoteh) | KZ (UZ/KG — C) | A | Must | `messages-sms` | DLR | Нет (провайдеры РК) | по тарифам [raw-market §7.4] | SMS pumping (threat-model) |
| 4 | WhatsApp Cloud API | все | A | Must | `messages-whatsapp` | да | **Да** (Meta) — SEC-136, согласие | Тарифы Meta по шаблонам | Аккредитация Tech Provider/BSP |
| 5 | Неофициальные WA-шлюзы | KZ | B | Could | `messages-whatsapp` | да | **Да** | 16 000 ₸/мес у конкурента [raw-dentist-plus §18.2] | Блокировка номера |
| 6 | Telegram-бот | все | A | Should | `messages-telegram` | да | **Да** (Telegram) | бесплатно | Привязка чата |
| 7–8 | Kaspi QR / Kaspi Pay API | KZ | A / B | Must / Should | `payments` | да (B) | Нет | комиссия Kaspi [raw-market §7.1] | Доступ к API для мерчантов |
| 9 | Эквайринг Halyk/Forte | KZ | A (вручную) / B–C | Must / Could | `payments` | да | Нет | комиссия банка | Договоры с банками |
| 10 | Онлайн-ККМ/ОФД (Webkassa, ReKassa) | KZ | A | Should→Must | `fiscal` | — | Нет | подписка ККМ [raw-market §7.6] | Сбой ОФД, смены |
| 11 | Телефония (Binotel, Zadarma, Beeline, Sipuni) | KZ (Zadarma/Sipuni — также UZ/KG) | B | Should | `telephony` | да | Возможна (записи у АТС вне РК, §9.3) | тариф АТС клиники | Локализация записей |
| 12 | 1С:Бухгалтерия для КЗ | KZ | B | Should | `exports` | — | Нет | собственная разработка | Вариативность конфигураций 1С |
| 13 | Агрегаторы (2ГИС, Google, DOQ) | KZ, UZ, KG | B–C | Could | `integrations-sync` | частично | Google — **да** (только данные клиники, не пациентов) | бесплатно/реклама | Нет API у 2ГИС [гипотеза] |
| 14 | ЭЦП NCALayer / eGov Mobile | KZ | B (REG) | Must для REG | синхронно + `integrations-sync` | eGov QR | Нет | бесплатно (физлица) | ГОСТ-криптография, Smart Bridge |
| 15 | Нацсистемы МЗ РК | KZ | REG / B | Must для REG | `regulatory` | TBC | Нет | неизвестно | Нет спецификаций |
| 16 | S3 в РК | KZ | A | Must | `files-process` | — | Нет | ≈ 16,67 ₸/ГБ·мес (Yandex KZ) | Одна зона у провайдера |
| 17 | Рентген-мост, камеры | все | B | Should | `files-process` | — | Нет | собственная разработка | Зоопарк рентген-ПО |
| 17a | DICOM-просмотр, КЛКТ | все | C | Could | `files-process` | — | Нет | открытые библиотеки | Производительность в браузере |
| 18 | ИИ-анализ снимков | по провайдеру | C | Could | `ai-analysis` | да | **Да** (вероятно) | за анализ | Право, медизделие |
| 19 | Публичный API / вебхуки | все | C | Should (Enterprise) | `webhooks-outbound` | исходящие | По выбору клиента | — | SSRF, утечка ключей |

**Порядок реализации внутри этапов:**
- **A (MVP):** S3 → SMS → WhatsApp Cloud → email → Kaspi QR (ручная фиксация) → Telegram → ККМ/ОФД (к концу A, до продаж в KZ).
- **B:** Kaspi Pay API → телефония (Binotel первым) → рентген-мост и камеры → 1С → неофициальный WA (если решим) → ЭЦП и REG-адаптеры (параллельно, по готовности спецификаций МЗ).
- **C:** агрегаторы с API, DICOM/КЛКТ-просмотр, ИИ, публичный API, провайдеры UZ/KG.

## 20. Открытые вопросы

| ID | Вопрос | Кому | Блокирует |
|---|---|---|---|
| IQ-1 | Пересмотреть пометки «⚖ raw-legal ещё не готов» в §1–§8 по `research/raw-legal.md` и data-protection.md (особенно §1 п. 6, §6.2–§6.5, §7) | Редактор документа + юрист | Качество документа |
| IQ-2 | Протокол и регламент подключения к Smart Bridge / сервису QR-подписания eGov Mobile: регистрация, тестовый контур, сроки, стоимость | Tisi → оператор ЭП | ЭЦП пациента (B) |
| IQ-3 | Библиотека проверки CMS с ГОСТ 34.10-2015/34.11 РК на Node.js: готовая (NCANode, kalkan-обёртки) или собственный микросервис на Java (Kalkan SDK НУЦ) | CTO | Проверка ЭЦП (B) |
| IQ-4 | Принимать ли подпись при недоступном OCSP со статусом `unknown` и перепроверкой, или блокировать подписание | Архитектор безопасности + юрист | §12.5 |
| IQ-5 | ЭЦП организации для обмена с МЗ: где хранится ключ (HSM/облачный KMS в РК с поддержкой ГОСТ, или подписание на стороне клиники через NCALayer) | CTO + юрист | REG |
| IQ-6 | Партнёрство с франчайзи 1С (1С:БИТ) — канал продаж и готовая обработка загрузки | CEO / продажи | §10 (не блокирует) |
| IQ-7 | Объём обязательной передачи в ЭПЗ/платформу ЭЗ, СУР-2, сервисы идентификации ГОБМП/ОСМС для частной стоматологии без госзаказа; спецификации API; текст приказа № 79 | Запрос в МЗ РК / РЦЭЗ, юрист | REG (критично) |
| IQ-8 | Допустим ли CDN для статических превью снимков; есть ли CDN с точками только в РК | Архитектор + юрист | Производительность (C) |
| IQ-9 | Нужны ли SDK/партнёрские соглашения с Dürr, Dentsply Sirona, Planmeca, Vatech для моста L2 «открыть пациента»; какие версии ПО стоят в клиниках пилота | Продукт (опрос пилотов) | §15 L2 |
| IQ-10 | Где обрабатывает данные выбранный ИИ-провайдер; есть ли у него ЦОД в РК; является ли сервис медизделием и зарегистрирован ли в РК | Юрист + продукт | §16 |
| IQ-11 | Аккредитация в Meta: Tech Provider напрямую или через BSP; допустим ли общий номер платформы для `platform_default` | CTO | §6.2 |
| IQ-12 | Выбор основного S3-провайдера и второго ЦОД (Yandex KZ одна зона → второй провайдер для бэкапов); наличие Object Lock в compliance-режиме у PS Cloud / Kazteleport | CTO, закупки | A (критично) |
| IQ-13 | Блокировать ли закрытие кассовой смены при наличии нефискализированных чеков (§8) | Продукт + бухгалтер | A |
| IQ-14 | Есть ли у 2ГИС партнёрский API онлайн-записи; условия DOQ.kz-подобных агрегаторов | Партнёрства | §11 (C) |
| IQ-15 | Провайдеры SMS, S3, ККМ/фискализации и ЭЦП для Узбекистана и Кыргызстана | Исследование рынка (этап C) | Ячейка `uz1` |

## 21. Предложения к модели данных

Базовые предложения уже сформулированы в [backend-architecture.md](backend-architecture.md) §20 и здесь только используются: DMP-01 (`processed_events`), DMP-02 (расширение `outbox_events`), DMP-03 (`call_logs`), DMP-04 (`regulatory_submissions`, `regulatory_exchange_log`), DMP-05 (`inbound_webhook_events`), DMP-08 (`fiscal_devices`), DMP-09 (`payment_intents`), DMP-10 (`organization_data_keys`), DMP-15 (`files.source`, `device_agents`), DMP-16 (`usage_counters`), DMP-17 (`accounting_exports`), DMP-18 (`external_resource_mappings`), DMP-19 (`ai_analyses`), DMP-22 (внешние учётные записи каналов), DMP-28 (`messenger_bindings`). Ниже — дополнительные предложения этого документа (IG-Px); `database-design.md` не меняется до их принятия.

| ID | Таблица / объект | Изменение | Зачем | Этап |
|---|---|---|---|---|
| IG-P1 | `message_channels.provider` | Добавить значения `kazinfoteh`, `wazzup` (если ещё нет) в CHECK | SMS-провайдер, используемый на рынке KZ (§6.4), неофициальный WA (§6.3) | A / B |
| IG-P2 | `integration_connections.type` | Расширить CHECK: `kaspi_pay`, `halyk_epay`, `forte_pay`, `webkassa`, `rekassa`, `binotel`, `zadarma`, `beeline_cloud_pbx`, `sipuni`, `generic_pbx`, `onec_export`, `two_gis_booking`, `google_business`, `doq_booking`, `ncalayer`, `egov_qr`, `mz_kz_gateway`, `partner_mis`, `ai_imaging`, `s3_custom` (C); поле `provider text NULL` для подтипов `ai_imaging` | Единый реестр подключений вместо разрозненных флагов | A–C |
| IG-P3 | Справочник прав | Право `comms.call.make` (click-to-call) и `comms.call.recording.listen` (прослушивание записей — чувствительное, с аудитом) | §9.1 T2, §9.3 | B |
| IG-P4 | `attachments.category` | Значение `call_recording`; `files.kind='audio'` | Записи разговоров в S3 РК (§9.3) | B |
| IG-P5 | Маппинг WS-событий (backend-architecture §10.4) | `call.ringing`, `call.ended`, `file.ready`, `file.needs_matching`, `ai_analysis.completed`, `integration.status_changed` | Всплывающая карточка звонка, входящие снимки, ИИ | B–C |
| IG-P6 | `signatures` | `ocsp_response bytea NULL`, `tsp_token bytea NULL`, `ocsp_checked_at timestamptz NULL`, `ocsp_status text NULL CHECK (ocsp_status IN ('good','revoked','unknown'))` | Долговременная проверка ЭЦП (§12.5) | B |
| IG-P7 | `auth_events.event` | Значения `eds_login`, `eds_failed`, `eds_sign_failed` | Журнал неуспешных попыток по ЭЦП (§12.5, требование ДСМ-80) | B |
| IG-P8 | `regulatory_submissions.system` (DMP-04) | Заменить `damumed`/`eps` на `epz`, `ez_platform`, `sur2`, `gobmp_id`, `partner_mis` — окончательный список после IQ-7 | DAMUMED — коммерческая МИС, ЕПС не подтверждена (§13.1) | REG |
| IG-P9 | `regulatory_dictionaries`, `regulatory_dictionary_items` (`system`, `code`, `version`, `item_code`, `name_ru`, `name_kk`, `valid_from`, `valid_to`, `payload jsonb`) — глобальные, без `organization_id` | Справочники МЗ с версиями; маппинг услуг/диагнозов клиники — через `external_resource_mappings` (DMP-18) | §13.2 п. 5 | REG |
| IG-P10 | `webhook_endpoints` | `status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','failing','disabled'))` вместо/вместе с `enabled`; `cross_border_ack_at timestamptz NULL`; `ip_resolved_last inet NULL` | Состояние `failing` из очереди `webhooks-outbound`, подтверждение передачи за рубеж, расследование SSRF (§17) | C |
| IG-P11 | `api_keys` | `ip_allowlist cidr[] NULL`, `created_by uuid NOT NULL` | Ограничение ключей Enterprise (§17) | C |
| IG-P12 | `ai_analyses` (DMP-19) | `provider` — расширить CHECK списком из реестра; `deidentified_file_key text NULL`, `deidentified_purged_at timestamptz NULL`, `processing_country char(2) NULL` | Контроль удаления обезличенной копии и страны обработки (§16) | C |
| IG-P13 | `device_agents` (DMP-15) | `pairing_code_hash bytea NULL`, `pairing_expires_at timestamptz NULL`, `os text NULL`, `queue_length int NULL`, `last_error text NULL`; `type` + `'dicom_receiver'` | Сопряжение и мониторинг моста (§15.2), приём C-STORE (§15.3) | B / C |
| IG-P14 | `files` | `inbox_branch_id uuid NULL` + частичный индекс `WHERE patient_id IS NULL AND status='ready'` (если `patient_id` в `files` допускает NULL) или отдельная `imaging_inbox (file_id, branch_id, patient_hint jsonb, matched_at)` | «Входящие снимки» без сопоставления (§15.2) | B |
| IG-P15 | `integration_connections` | `health_status text`, `health_checked_at timestamptz`, `consecutive_failures int NOT NULL DEFAULT 0` | Circuit breaker и баннеры (§18) | A |
