# DevOps — инфраструктура, CI/CD, наблюдаемость, эксплуатация

> Версия 1.0 · 2026-12-07 · Владелец: DevOps lead (утверждает CTO).
> Канон: [system-architecture §10–§13](../05-architecture/system-architecture.md) (ячейки, окружения, топология `kz1`, ёмкость, SLO), [backup-recovery](../06-security/backup-recovery.md) (RPO/RTO, pgBackRest, площадки — документ ведётся параллельно, здесь только ссылки), [security-requirements](../06-security/security-requirements.md) (SEC-077 – SEC-080, SEC-104 – SEC-127, SEC-132 – SEC-135), [05-nfr](../03-product/prd/05-nfr.md) (NFR-020 – NFR-053), D-003, D-005, D-015, ADR-008, ADR-013, ADR-014.
> Этот документ описывает, **как** инфраструктура строится и эксплуатируется. Процесс выпуска и отката — [deployment-strategy.md](deployment-strategy.md); тестовые гейты — [testing-strategy.md](testing-strategy.md); правила кода — [coding-standards.md](coding-standards.md).
> Все цены — **[оценка]** на декабрь 2026, в KZT с пересчётом в USD по курсу **457 ₸/$**; кроме цен S3 Yandex Cloud KZ (публичные, [raw-legal §5.4](../../research/raw-legal.md)) публичных тарифов провайдеров РК нет — цифры подлежат замене после запроса коммерческих предложений (OQ-1).

## 1. Принципы и рамки

| # | Принцип | Следствие |
|---|---|---|
| P1 | **Всё с ПДн — в РК** (D-015, DR-2) | ВМ, диски, S3, бэкапы, реплики, логи, трейсы, Sentry, CI-раннеры, которые касаются `staging`/`prod`, — в ЦОД на территории РК. Внешние SaaS — только без ПДн (GitHub — код без данных; статус-страница — без данных) |
| P2 | **Ячейка — единица развёртывания** (D-005, ADR-008) | Один набор Terraform-модулей разворачивает ячейку `kz1`; `uz1`/`kg1` — те же модули с другими переменными. Глобальный контур (каталог `org slug → cell`) — без ПДн |
| P3 | **Минимум движущихся частей на этапе A** (DR-8, ADR-013) | Docker Compose на ВМ, без Kubernetes до этапа B; управляемые сервисы провайдера — только если они в РК и переносимы (S3-API) |
| P4 | **Нет единой точки отказа в `prod`** (DR-3, SEC-134) | 2 зоны/зала в Алматы + DR в Астане у второго провайдера/площадки, если у основного одна зона (backup-recovery §2.3) |
| P5 | **Инфраструктура как код, без ручных изменений** | Terraform + Ansible в `infra/`; ручное изменение в консоли = инцидент P3 и дрейф, который устраняется кодом; ежедневный `terraform plan` ищет дрейф |
| P6 | **Неизменяемые артефакты** | Один образ `tisi-api:<version>` для `api`/`worker`/`scheduler` (D-002), подписан cosign, продвигается без пересборки dev → staging → prod |
| P7 | **Наблюдаемость с первого дня, self-hosted в ячейке** (ADR-014) | OTel → Prometheus/Mimir, Loki, Tempo, Grafana, Sentry — на ВМ `obs` внутри ячейки |
| P8 | **Наименьшие привилегии и короткоживущие учётные данные** (SEC-112, SEC-116) | OIDC из CI, SSH-сертификаты ≤ 8 ч через бастион, секреты из секрет-менеджера, break-glass по SEC-119 |

---

## 2. Инфраструктура в ЦОД Казахстана

### 2.1. Кандидаты (D-015, system-architecture §1.3, integrations §14.2)

| Провайдер | Что есть (по research) | Роль в нашей схеме | Риски |
|---|---|---|---|
| **Yandex Cloud, регион «Казахстан»** | ЦОД в РК, одна зона `kz1-a`, Object Storage `storage.yandexcloud.kz` с публичными ценами (Standard ≈ 16,67 ₸/ГБ·мес, Cold ≈ 8,91, Ice ≈ 4,45; трафик ≈ 12,69 ₸/ГБ), DPA для KZ [подтверждено: raw-legal §5.4] | Кандидат №1 на основную площадку (ВМ + S3) | Одна зона → «зона B» и DR обязаны быть у другого провайдера/в другом зале; наличие Managed Kubernetes, KMS/Lockbox в регионе KZ — уточнить |
| **PS Cloud (ps.kz)** | Несколько ЦОД с оптическим кольцом, S3 и Swift (universal/cold/archive), Kubernetes, ISO 27001, PCI DSS [заявление вендора] | Кандидат №1–2: основная площадка или второй ЦОД/зона B | Публичных цен нет |
| **Kazteleport** | 5 ЦОД, Tier III (Sairam — Алматы, Ерейментау), IaaS, colocation, S3 заявлено [заявление вендора] | DR-площадка в Астанинском регионе, хранилище бэкапов `repo2` | Цены по запросу; зрелость S3 API (Object Lock) проверить |
| **QazCloud** (Казахтелеком, платформа VK Cloud) | IaaS, DRaaS, BaaS [заявление вендора] | Альтернатива DR | S3 API не подтверждён |
| **Hoster.kz** | ВМ от 3 100 ₸/мес, расположение ЦОД не указано | Не используем для ПДн; допустим для внешней синтетики (blackbox) и статус-страницы, если ЦОД в РК подтверждён | Нет подтверждения ЦОД в РК |

**Целевая схема (до получения КП):** основная площадка — Yandex Cloud KZ **или** PS Cloud (Алматы); зона B — второй зал того же провайдера, если есть, иначе второй провайдер в Алматы; DR и `repo2` — Kazteleport (Ерейментау/Астана) или PS Cloud в другом ЦОД. Обязательные технические условия выбора — чек-лист integrations §14.2 (Object Lock compliance, версионирование, lifecycle, SSE-KMS, логи доступа, KMS/СКЗИ в РК, возможность пройти испытания ИБ МЦС).

### 2.2. Сетевая схема ячейки `kz1` (этап A)

```mermaid
flowchart TB
  U[Клиники и пациенты] -->|HTTPS 443| DNS["DNS api.tisi.kz / app.tisi.kz / book.tisi.kz<br/>TTL 60 с, 2 провайдера DNS"]
  DNS --> LB1 & LB2
  subgraph P1["Провайдер P1 — Алматы"]
    subgraph PUB["Публичная подсеть"]
      LB1["LB-A + WAF (Coraza/OWASP CRS)"]
      LB2["LB-B + WAF"]
      BAS["bastion (Teleport/OpenSSH CA), запись сессий"]
    end
    subgraph APPNET["Подсеть app (без публичных IP)"]
      APP1["app-1: api×2, worker×1, scheduler(leader), pgbouncer, gotenberg, clamav, otel-agent"]
      APP2["app-2: то же, scheduler(standby)"]
    end
    subgraph DATANET["Подсеть data"]
      PG1[("pg-1 primary")] --- PG2[("pg-2 sync standby")]
      R1[("redis-1 + sentinel")] --- R2[("redis-2 + sentinel")]
      SEC["secrets: OpenBao (raft ×3 с этапа B)"]
    end
    subgraph OBSNET["Подсеть obs"]
      OBS["obs: otel-gateway, Mimir/Prometheus, Loki, Tempo, Grafana, Alertmanager, sentinel-3, etcd-3"]
      SENTRY["sentry (self-hosted)"]
    end
    S3[("S3 tisi-kz1-files / exports / imports / quarantine")]
  end
  subgraph P2["Провайдер/площадка P2 — Астана (DR)"]
    PGDR[("pg-dr standby cluster")]
    REPO[("tisi-kz1-backups: pgBackRest repo2 + реплика S3, Object Lock")]
    APPDR["app-dr (холодный)"]
  end
  LB1 & LB2 --> APP1 & APP2
  APP1 & APP2 --> PG1 & R1 & S3
  PG1 -. async .-> PGDR
  PG1 -. WAL .-> REPO
  S3 -. replication .-> REPO
  P1 <-->|"WireGuard ×2 канала, ≥ 200 Мбит/с"| P2
  BAS -.SSH-сертификаты.-> APP1 & APP2 & PG1 & OBS
```

Правила сети:

- Публичные IP — только у балансировщиков и бастиона; исходящий трафик app-подсети — через NAT с **allowlist egress** (Meta Graph API, Telegram Bot API, SMS-провайдер, Webkassa/ОФД, Kaspi, NCALayer-сервисы, репозиторий образов). Неизвестный egress блокируется и логируется (SEC, threat-model: эксфильтрация).
- Межсервисный трафик внутри ячейки — TLS (PostgreSQL `hostssl`, Redis TLS, S3 HTTPS); между площадками — WireGuard.
- Security groups по принципу «подсеть → порт»: app → pgbouncer:6432 (локально), app → pg:5432 только для `DATABASE_DIRECT_URL`/миграций, app → redis:6379, app → obs:4317/4318 (OTLP), bastion → все:22.
- TLS-сертификаты — Let's Encrypt (ACME DNS-01) с автообновлением за 30 дней (SEC-078); внутренние — собственный CA в OpenBao PKI, срок 90 дней.

### 2.3. Глобальный контур (вне ячеек, без ПДн)

| Компонент | Где | Содержимое |
|---|---|---|
| Каталог ячеек `tisi_directory` (DMP-06) | Небольшой PostgreSQL в `kz1` (как «домашней» ячейке) с репликой в DR | `org slug → cell`, без ПДн |
| DNS | Два провайдера DNS (основной + вторичный) | Зоны `tisi.kz`, `tisi.app` |
| Статус-страница `status.tisi.kz` | Отдельная площадка (не P1/P2), статический генератор (Gatus/Upptime) | Только статусы компонентов |
| Репозиторий кода и CI-оркестрация | GitHub (Team) | Код без данных; секретов продуктива нет (SEC-112) |
| Реестр образов | Harbor self-hosted в `kz1` (ВМ `obs` → отдельная ВМ с этапа B) + зеркало в DR | Образы, SBOM, подписи cosign |

---

## 3. Окружения

Матрица назначения и доступа — system-architecture §11.1; здесь — инфраструктурная реализация.

| Окружение | Хостинг | Топология | Размер (этап A) | Данные | Доступ | Развёртывание |
|---|---|---|---|---|---|---|
| `local` | Ноутбук | `compose.local.yml` (system-architecture §11.2) + процессы на хосте | — | Сиды/синтетика | Разработчик | `pnpm infra:up` |
| `dev` (`preview`) | ЦОД РК, отдельный аккаунт/проект облака | 1 ВМ Compose: api, worker, scheduler, web, booking, PG, Redis, MinIO, эмуляторы провайдеров; этап B — namespace k3s на PR, TTL 72 ч | 8 vCPU / 32 ГБ | `seed:e2e`, синтетика | Команда (SSO) | Автоматически из `main` и PR (этап B) |
| `staging` | ЦОД РК, отдельный аккаунт | Как prod в уменьшенном виде: 2× app, PG primary + standby (Patroni), Redis + sentinel, obs-lite; DR-учения — на временном стенде в P2 | app 2×(4 vCPU/8 ГБ), pg 2×(4 vCPU/16 ГБ) | Синтетика, `seed:perf` | Команда, QA, пилотные клиники (UAT-0) | Автоматически после зелёного `dev` (RC — по тегу) |
| `staging-perf` | Временный стенд в аккаунте staging | Как prod (размеры prod) | По требованию, поднимается Terraform на время теста | `seed:perf --profile=mvp/stageC` | DevOps, QA | Ежемесячно, уничтожается после |
| `prod` (`kz1`) | ЦОД РК: Алматы + Астана (DR) | system-architecture §11.3 | §11 | Реальные | CI/CD и дежурный через бастион | Ручное одобрение второго человека (SEC-112) |

Разделение (SEC-113): разные аккаунты облака, сети, ключи KMS, секрет-менеджеры (или отдельные mount/namespace OpenBao с раздельными политиками), разные ключи подписи JWT (SEC-080). Учётные данные `prod` недоступны из `dev`/`staging` и из PR-джобов.

---

## 4. Инфраструктура как код

### 4.1. Разделение ответственности

| Слой | Инструмент | Что описывает | Где |
|---|---|---|---|
| Облачные ресурсы | **Terraform** (OpenTofu-совместимо) | Сети, подсети, security groups, ВМ, диски, LB, S3-бакеты и политики (версионирование, lifecycle, Object Lock), DNS-записи, KMS-ключи, сервисные аккаунты | `infra/terraform` |
| Конфигурация ВМ | **Ansible** | ОС-харднинг (CIS Level 1), Docker Engine, node-exporter, otel-agent, PostgreSQL 18 + Patroni + pgBackRest + PgBouncer, Redis/Valkey + Sentinel, etcd, WireGuard, бастион, Harbor, obs-стек | `infra/ansible` |
| Рантайм приложения (A) | **Docker Compose** | Сервисы приложения на app-ВМ | `infra/compose/compose.prod.yml` |
| Рантайм приложения (B+) | **Helm** + Argo CD (GitOps) | Deployments, HPA, PDB, NetworkPolicy | `infra/k8s` |
| Секреты | OpenBao (политики, auth-методы — Terraform-провайдер `vault`) | Пути, роли, TTL | `infra/terraform/secrets` |

Провайдер-специфика изолирована в модулях `infra/terraform/modules/<provider>/{network,vm,s3,lb}` с единым интерфейсом переменных — смена провайдера или DR у другого провайдера = другой модуль под тем же корневым конфигом ячейки.

### 4.2. Структура

```
infra/terraform/
  modules/
    cell/                 # композиция ячейки: network + vm-группы + s3 + lb + dns
    yandex-kz/ network/ vm/ s3/ lb/      # реализация для Yandex Cloud KZ
    pscloud/   network/ vm/ s3/ lb/      # реализация для PS Cloud (OpenStack-провайдер)
    kazteleport/ ...                     # DR (если API доступен; иначе — ручная инвентаризация + Ansible)
  envs/
    dev/     main.tf  terraform.tfvars
    staging/ main.tf  terraform.tfvars
    kz1/     main.tf  terraform.tfvars  dr.tf
  global/    dns.tf  directory.tf  status.tf
```

```hcl
# infra/terraform/envs/kz1/main.tf (фрагмент)
terraform {
  required_version = ">= 1.9"
  backend "s3" {                                   # state — в S3 РК, отдельный бакет с версионированием и блокировкой
    bucket                      = "tisi-tfstate-kz1"
    key                         = "kz1/terraform.tfstate"
    endpoints                   = { s3 = "https://storage.yandexcloud.kz" }
    region                      = "kz1"
    use_lockfile                = true
    skip_region_validation      = true
    skip_credentials_validation = true
  }
}

module "cell" {
  source     = "../../modules/cell"
  provider_impl = "yandex-kz"
  cell_code  = "kz1"
  env        = "prod"
  residency  = "KZ"                                # модуль отклоняет зоны/endpoint вне allowlist РК (SEC-135)
  app_nodes  = [{ name = "app-1", zone = "a", vcpu = 4, ram_gb = 8 },  { name = "app-2", zone = "b", vcpu = 4, ram_gb = 8 }]
  pg_nodes   = [{ name = "pg-1",  zone = "a", vcpu = 8, ram_gb = 32, disk_gb = 500, disk_type = "nvme" },
                { name = "pg-2",  zone = "b", vcpu = 8, ram_gb = 32, disk_gb = 500, disk_type = "nvme" }]
  redis_nodes = [{ name = "redis-1", zone = "a", vcpu = 2, ram_gb = 4 }, { name = "redis-2", zone = "b", vcpu = 2, ram_gb = 4 }]
  obs_node   = { vcpu = 4, ram_gb = 16, disk_gb = 1000, disk_type = "hdd" }
  buckets = {
    files      = { versioning = true,  object_lock = null, lifecycle = "files" }
    exports    = { versioning = false, expire_days = 7 }
    imports    = { versioning = false, expire_days = 30 }
    quarantine = { versioning = false, expire_days = 30 }
    hold       = { versioning = true,  object_lock = { mode = "GOVERNANCE" } }
  }
  egress_allowlist = var.egress_allowlist            # graph.facebook.com, api.telegram.org, SMS, ОФД, Kaspi …
}

module "dr" {
  source        = "../../modules/cell-dr"
  provider_impl = "pscloud"                         # второй провайдер, если у P1 одна зона (backup-recovery §2.3)
  pg_dr         = { vcpu = 8, ram_gb = 32, disk_gb = 500 }
  app_dr        = { vcpu = 4, ram_gb = 8, state = "stopped" }   # холодный резерв, образы предзагружены
  backups_bucket = { name = "tisi-kz1-backups", object_lock = { mode = "COMPLIANCE", days = 35 } }
}
```

### 4.3. Правила IaC

| ID | Правило |
|---|---|
| IAC-1 | Изменения инфраструктуры — только PR в `infra/` (CODEOWNERS `@tisi/devops` + `@tisi/security`, SEC-111); `terraform plan` публикуется комментарием в PR, `apply` — из CI после merge с ручным одобрением для `kz1` |
| IAC-2 | Trivy/tfsec + Checkov на каждый PR (SEC-107): публичный бакет, открытая security group `0.0.0.0/0` на порты, кроме 443 LB, ВМ с публичным IP вне allowlist → блок |
| IAC-3 | Дрейф: ночной `terraform plan -detailed-exitcode` по всем окружениям; ненулевой дифф → задача P3 |
| IAC-4 | State — в S3 РК с версионированием и блокировкой; доступ к state `kz1` — только CI-роль и два администратора |
| IAC-5 | Ansible-плейбуки идемпотентны; проверка `--check --diff` еженедельно; роли тестируются Molecule на образах ОС |
| IAC-6 | Образы ВМ — единая базовая ОС (Ubuntu 24.04 LTS или Astra/иная ОС, если потребуется для испытаний МЦС — OQ-6), патчи ОС ежемесячно, критические — по SEC-108 |
| IAC-7 | Метки на всех ресурсах: `cell`, `env`, `role`, `owner`, `data_class` (`pii`/`no-pii`) — используются для отчёта резидентности SEC-135 и учёта стоимости |

---

## 5. CI/CD

### 5.1. Платформа и раннеры

- **Оркестрация** — GitHub Actions (D-003; GitLab CI self-hosted в РК — запасной вариант, если юрист потребует размещать и код в РК — OQ-4).
- **Раннеры:**
  - *GitHub-hosted* — для джобов без доступа к окружениям и без данных: lint, typecheck, unit, интеграционные на Testcontainers (синтетика), сборка, SAST/SCA. Подтверждение допустимости — testing-strategy OQ-3.
  - *Self-hosted в РК* (`runs-on: [self-hosted, kz, ephemeral]`) — всё, что обращается к `dev`/`staging`/`prod`, реестру Harbor, секрет-менеджеру: деплой, E2E, k6, ZAP, миграции. Этап A — 2 ВМ (8 vCPU / 16 ГБ) с эфемерными раннерами (`--ephemeral`, новая ВМ-песочница/контейнер на каждый джоб); этап B — Actions Runner Controller в k3s.
- **Безопасность CI** (SEC-112): действия закреплены по SHA (Renovate обновляет), `permissions: read-all` по умолчанию, расширение на уровне джоба; OIDC-федерация GitHub → OpenBao (JWT auth, роль на `repo:tisi/tisi:environment:<env>`), секреты продуктива выдаются только джобам в `environment: prod` с ручным одобрением второго человека; PR из форков не получают секретов; кэш Turborepo — self-hosted (S3 РК) с отдельным ключом на окружение.

### 5.2. Стадии конвейера

```mermaid
flowchart LR
  subgraph PR["Pull request (≤ 15 мин p90)"]
    CH[changes<br/>turbo --affected] --> Q1[lint · typecheck · i18n]
    CH --> Q2[unit · component]
    CH --> Q3["integration ×4 шарда<br/>Testcontainers PG18+Valkey"]
    CH --> Q4["tenancy-suite + pgTAP<br/>(SEC-041)"]
    CH --> Q5["contract: oasdiff, api:check"]
    CH --> Q6["security: Semgrep, OSV, gitleaks,<br/>Trivy IaC/Dockerfile, license"]
    CH --> Q7["migrations M1–M4"]
    CH --> Q8[size-limit · coverage]
    Q1 & Q2 & Q3 & Q4 & Q5 & Q6 & Q7 & Q8 --> SM["E2E smoke на preview"]
  end
  subgraph MAIN["main"]
    B["build образов tisi-api, tisi-web, tisi-booking"] --> SB["SBOM (Syft, CycloneDX)<br/>Trivy image"] --> SG["cosign sign + attest<br/>push Harbor kz1"]
    SG --> D1["deploy dev"] --> E1["E2E smoke"]
  end
  subgraph REL["Release candidate (тег vX.Y.Z-rc.N)"]
    D2["deploy staging<br/>migrate job → rolling"] --> E2["полный E2E · k6 · ZAP · M5–M7"] --> QG{"QA gate<br/>(testing-strategy §12.2)"}
  end
  subgraph PROD["Production"]
    AP{"Ручное одобрение<br/>release manager + второй человек"} --> MG["migrate job kz1"] --> CN["canary: app-1 / 10 %"] --> OB{"30 мин наблюдения<br/>SLO-метрики"} --> FULL["100 % kz1"]
  end
  SM --> MAIN
  E1 --> REL
  QG --> AP
```

| Стадия | Джобы | Раннер | Блокирует |
|---|---|---|---|
| PR | См. testing-strategy §11.1 | GitHub-hosted + self-hosted KZ (E2E smoke) | Merge |
| main | build, SBOM, sign, push, deploy dev, E2E smoke | self-hosted KZ (push/deploy) | Создание RC |
| RC | deploy staging, полный E2E, k6, ZAP full (по условию), миграции на объёме | self-hosted KZ | Продвижение в prod |
| prod | одобрение, migrate, canary, observe, full, post-deploy smoke | self-hosted KZ, `environment: prod` | — |
| nightly/weekly | testing-strategy §11.1; `terraform plan` (дрейф); Trivy по работающим образам; пересборка базовых образов (SEC-107) | оба | Создают задачи |

### 5.3. Образы

Один образ бэкенда на три процесса (D-002); роль задаётся `PROCESS_ROLE`. Требования SEC-107: минимальный базовый образ, не root, read-only корневая ФС, без лишних capabilities.

```dockerfile
# infra/docker/api.Dockerfile
# syntax=docker/dockerfile:1.7
ARG NODE_IMAGE=node:24.11-bookworm-slim@sha256:<digest>
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN corepack enable

FROM base AS deps
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch --frozen-lockfile

FROM deps AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --offline \
 && pnpm turbo run build --filter=@tisi/api... \
 && pnpm --filter @tisi/api exec prisma generate \
 && pnpm deploy --filter=@tisi/api --prod /out

FROM gcr.io/distroless/nodejs24-debian12:nonroot@sha256:<digest> AS runtime
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /out ./
ARG VERSION GIT_SHA
ENV NODE_ENV=production APP_VERSION=${VERSION} GIT_SHA=${GIT_SHA} NODE_OPTIONS="--enable-source-maps --max-old-space-size=1536"
LABEL org.opencontainers.image.version=${VERSION} org.opencontainers.image.revision=${GIT_SHA} \
      org.opencontainers.image.source="https://github.com/tisi/tisi"
USER nonroot
EXPOSE 3000
# Процесс выбирается переменной PROCESS_ROLE: dist/main.api.js | main.worker.js | main.scheduler.js
ENTRYPOINT ["/nodejs/bin/node", "dist/main.js"]
```

`apps/web` и `apps/booking` собираются в статику и упаковываются в образ `nginx-unprivileged` с CSP и правилами кэширования (deployment-strategy §8); альтернатива — выгрузка статики в S3 РК за LB (решение на этапе B).

### 5.4. Workflow (фрагмент)

```yaml
# .github/workflows/release.yml (фрагмент)
name: release
on:
  push: { tags: ['v*.*.*'] }
permissions: read-all
jobs:
  build:
    runs-on: [self-hosted, kz, ephemeral]
    permissions: { contents: read, id-token: write }
    outputs: { digest: ${{ steps.push.outputs.digest }} }
    steps:
      - uses: actions/checkout@<sha>
      - uses: docker/setup-buildx-action@<sha>
      - id: vault
        uses: hashicorp/vault-action@<sha>                      # совместим с OpenBao; OIDC → короткоживущий токен
        with: { url: https://bao.kz1.internal, method: jwt, role: ci-build,
                secrets: 'ci/data/harbor robot_user | HARBOR_USER ; ci/data/harbor robot_token | HARBOR_TOKEN' }
      - run: echo "$HARBOR_TOKEN" | docker login harbor.kz1.internal -u "$HARBOR_USER" --password-stdin
      - id: push
        uses: docker/build-push-action@<sha>
        with:
          file: infra/docker/api.Dockerfile
          tags: harbor.kz1.internal/tisi/api:${{ github.ref_name }}
          build-args: |
            VERSION=${{ github.ref_name }}
            GIT_SHA=${{ github.sha }}
          push: true
          provenance: mode=max
          sbom: true
      - run: syft harbor.kz1.internal/tisi/api@${{ steps.push.outputs.digest }} -o cyclonedx-json > sbom.cdx.json
      - run: trivy image --exit-code 1 --severity CRITICAL,HIGH --ignorefile .trivyignore harbor.kz1.internal/tisi/api@${{ steps.push.outputs.digest }}
      - run: |
          cosign sign --yes --key "hashivault://cosign-kz1" harbor.kz1.internal/tisi/api@${{ steps.push.outputs.digest }}
          cosign attest --yes --key "hashivault://cosign-kz1" --type cyclonedx --predicate sbom.cdx.json harbor.kz1.internal/tisi/api@${{ steps.push.outputs.digest }}
      - uses: actions/upload-artifact@<sha>
        with: { name: sbom-${{ github.ref_name }}, path: sbom.cdx.json, retention-days: 90 }   # долговременно (5 лет) — в S3 РК (SEC-107)

  deploy-prod:
    needs: [build, staging-gate]
    runs-on: [self-hosted, kz, ephemeral]
    environment: { name: prod, url: https://app.tisi.kz }     # required reviewers: 2, без самоодобрения
    concurrency: { group: deploy-kz1, cancel-in-progress: false }
    permissions: { contents: read, id-token: write }
    steps:
      - uses: actions/checkout@<sha>
      - run: cosign verify --key "hashivault://cosign-kz1" harbor.kz1.internal/tisi/api@${{ needs.build.outputs.digest }}
      - run: ./infra/scripts/deploy.sh kz1 ${{ needs.build.outputs.digest }}   # migrate → canary → observe → full (deployment-strategy §4–§5)
```

### 5.5. Метрики поставки (DORA)

| Метрика | Цель этапа A | Цель этапа B | Источник |
|---|---|---|---|
| Частота релизов в prod | ≥ 1 в неделю | ≥ 3 в неделю | Теги + журнал деплоя |
| Lead time (merge → prod) | ≤ 5 рабочих дней | ≤ 2 дней | GitHub API |
| Доля неудачных изменений (откат/хотфикс) | ≤ 15 % | ≤ 10 % | Журнал релизов |
| Время восстановления после неудачного релиза | ≤ 1 ч | ≤ 30 мин | Инциденты |

---

## 6. Контейнерная платформа

### 6.1. Выбор и обоснование (ADR-013)

| Критерий | Docker Compose на ВМ | k3s на ВМ | Managed Kubernetes провайдера РК | Nomad / Docker Swarm |
|---|---|---|---|---|
| Сложность эксплуатации для 1 DevOps + 4–8 разработчиков | **Низкая** | Средняя | Средняя (зависит от провайдера) | Средняя, малое сообщество |
| Rolling/canary, HPA, PDB | Скриптом поверх LB (достаточно для 2 узлов) | Встроено | Встроено | Частично |
| Переносимость между провайдерами (DR у другого провайдера) | Высокая | **Высокая** (одинаково везде) | Низкая–средняя (разные API, не у всех есть) | Высокая |
| Эфемерные стенды на PR | Трудно | Namespace на PR | Namespace на PR | Трудно |
| Наличие в РК | Везде | Везде | PS Cloud заявляет Kubernetes; у Yandex Cloud KZ — уточнить | — |
| Стоимость | Минимальная | + 3 малых control-plane-узла | Плата за control plane (обычно) | — |

**Решение.**
- **Этап A (MVP, до ~150 организаций):** Docker Compose на двух app-ВМ за двумя LB (system-architecture §11.3). Развёртывание — скрипт `deploy.sh`, выводящий узел из LB, обновляющий его и возвращающий (deployment-strategy §4). PostgreSQL, Redis, obs — на отдельных ВМ под Ansible.
- **Этап B (триггеры ниже):** **k3s** (HA, embedded etcd, 3 server-узла 2 vCPU/4 ГБ) на ВМ того же провайдера + Argo CD; managed Kubernetes допустим, если он в РК, поддерживает нужную версию и не ломает переносимость DR (решение при выборе провайдера, OQ-2). PostgreSQL **не** переносится в Kubernetes (system-architecture §11.3) — остаётся на ВМ под Patroni.
- **Отвергнуто:** Docker Swarm (стагнация экосистемы), Nomad (лицензия BSL и малая база специалистов в регионе), «сразу Kubernetes» (операционная нагрузка до появления выгоды, DR-8).

**Триггеры перехода на k3s** (любой): > 3 app-узлов; потребность в независимом масштабировании `worker-heavy`/`worker-messages` (system-architecture §12.2 шаг 1); эфемерные стенды на PR становятся узким местом (> 5 параллельных фич); вторая ячейка (`uz1`/`kg1`) — одинаковая платформа во всех ячейках.

### 6.2. Compose-манифест prod (этап A)

```yaml
# infra/compose/compose.prod.yml (фрагмент; переменные подставляет deploy.sh, секреты — файлы от OpenBao Agent в tmpfs)
x-app: &app
  image: harbor.kz1.internal/tisi/api@${API_DIGEST}
  read_only: true
  tmpfs: ["/tmp:size=256m"]
  security_opt: ["no-new-privileges:true"]
  cap_drop: ["ALL"]
  env_file: [/run/tisi/app.env]               # несекретная конфигурация (cell, URL, флаги)
  secrets: [db_url, redis_url, jwt_keys, kms_master_key, s3_credentials, hmac_pepper]
  logging: { driver: json-file, options: { max-size: "50m", max-file: "5" } }   # собирает otel-agent → Loki
  restart: unless-stopped
services:
  api-1: { <<: *app, environment: { PROCESS_ROLE: api, PORT: 3000 }, ports: ["127.0.0.1:3001:3000"],
           healthcheck: { test: ["CMD", "/nodejs/bin/node", "dist/healthcheck.js", "ready"], interval: 5s, retries: 3, start_period: 20s },
           deploy: { resources: { limits: { cpus: "1.5", memory: 2g } } }, stop_grace_period: 30s }
  api-2: { <<: *app, environment: { PROCESS_ROLE: api, PORT: 3000 }, ports: ["127.0.0.1:3002:3000"],
           deploy: { resources: { limits: { cpus: "1.5", memory: 2g } } }, stop_grace_period: 30s }
  worker: { <<: *app, environment: { PROCESS_ROLE: worker }, deploy: { resources: { limits: { cpus: "1.5", memory: 2g } } }, stop_grace_period: 60s }
  scheduler: { <<: *app, environment: { PROCESS_ROLE: scheduler }, deploy: { resources: { limits: { cpus: "0.25", memory: 512m } } } }
  pgbouncer: { image: harbor.kz1.internal/mirror/pgbouncer:1.24@sha256:<digest>, network_mode: host, read_only: true }
  gotenberg: { image: harbor.kz1.internal/mirror/gotenberg:8@sha256:<digest>, deploy: { resources: { limits: { cpus: "1", memory: 1g } } } }
  clamav:    { image: harbor.kz1.internal/mirror/clamav:1.4@sha256:<digest>, deploy: { resources: { limits: { cpus: "0.5", memory: 2g } } } }
  web:       { image: harbor.kz1.internal/tisi/web@${WEB_DIGEST}, read_only: true, ports: ["127.0.0.1:8080:8080"] }
  booking:   { image: harbor.kz1.internal/tisi/booking@${BOOKING_DIGEST}, read_only: true, ports: ["127.0.0.1:8081:8080"] }
  otel-agent: { image: harbor.kz1.internal/mirror/otelcol-contrib@sha256:<digest>, volumes: ["/var/lib/docker/containers:/var/lib/docker/containers:ro"] }
secrets:
  db_url:         { file: /run/tisi/secrets/db_url }
  redis_url:      { file: /run/tisi/secrets/redis_url }
  jwt_keys:       { file: /run/tisi/secrets/jwt_keys }
  kms_master_key: { file: /run/tisi/secrets/kms_master_key }
  s3_credentials: { file: /run/tisi/secrets/s3_credentials }
  hmac_pepper:    { file: /run/tisi/secrets/hmac_pepper }
```

Все сторонние образы зеркалируются в Harbor и закрепляются по digest; Docker Hub/GHCR в prod напрямую не используются (доступность и цепочка поставки).

### 6.3. Kubernetes (этап B) — ключевые параметры

| Объект | Значение |
|---|---|
| `api` Deployment | `replicas ≥ 3`, HPA CPU 60 % + пользовательская метрика p95 (system-architecture §11.3), `maxSurge: 25 %`, `maxUnavailable: 0`, PDB `minAvailable: 2`, `topologySpreadConstraints` по зонам, `terminationGracePeriodSeconds: 35` (graceful shutdown 25 с, backend §18) |
| `worker-default` / `worker-heavy` / `worker-messages` | Отдельные Deployments с `WORKER_QUEUES`; HPA по глубине очередей (KEDA, Redis-скейлер); `terminationGracePeriodSeconds: 120` |
| `scheduler` | `replicas: 2`, лидерство по Redis-lock; PDB `maxUnavailable: 1` |
| Сеть | NetworkPolicy `default-deny`; egress — через egress-gateway с allowlist (§2.2) |
| Безопасность подов | Pod Security Admission `restricted`; `runAsNonRoot`, `readOnlyRootFilesystem`, `seccompProfile: RuntimeDefault`; проверка подписи образов admission-контроллером (Kyverno `verifyImages` с ключом cosign) |
| Секреты | External Secrets Operator → OpenBao; без Secrets в Git |
| GitOps | Argo CD, приложение на окружение, автосинхронизация `dev`/`staging`, ручная — `prod` |

---

## 7. Управление секретами (SEC-077 – SEC-080)

| Аспект | Решение |
|---|---|
| Хранилище | KMS/Lockbox провайдера в РК, если доступен и проходит требования п. 48 ЕТ (СКЗИ); иначе **OpenBao** (open-source форк Vault) на отдельной ВМ (этап A — 1 узел + ежечасные зашифрованные снапшоты raft в `repo1`/`repo2`; этап B — 3 узла raft). Auto-unseal — через KMS провайдера или Shamir 3-из-5 у владельцев ролей (OQ-3) |
| Доставка в рантайм | **OpenBao Agent** на каждой app-ВМ: AppRole с привязкой к ВМ (secret-id с TTL 24 ч, выдаётся Ansible), рендерит файлы в `tmpfs` `/run/tisi/secrets` (права 0400, владелец — uid контейнера), монтируются как Docker secrets; приложение читает `*_FILE`-переменные. Файлов `.env` с секретами на дисках нет — это уточняет backend §14 («MVP — файл `.env`») в пользу SEC-077 |
| Динамические учётные данные БД | Database secrets engine: роли `tisi_app`/`tisi_worker` получают пароли с TTL 7 дней и двойной учётной записью для бесшовной ротации (SEC-078: ≤ 90 дней); break-glass — роль с TTL ≤ 4 ч (SEC-119) |
| CI | OIDC (GitHub → OpenBao JWT auth), роль на окружение; у PR-джобов доступа нет (SEC-112) |
| IaC-значения | Несекретная конфигурация — `terraform.tfvars`/Ansible `group_vars` в Git; секретные значения для bootstrap — SOPS + age (ключи у двух администраторов), только для начальной инициализации OpenBao |
| Ключи шифрования данных | KEK (мастер-ключ) — в OpenBao Transit или KMS провайдера; DEK организаций — в БД обёрнутыми (DMP-10, SEC-086/088); ротация KEK — ежегодно |
| Подпись образов | Ключ cosign — в OpenBao Transit (`hashivault://cosign-kz1`), неэкспортируемый |
| Ротация | По таблице SEC-078; календарь ротаций — задачи в трекере с напоминаниями; внеплановая — по runbook `RB-SEC-ROTATE` (≤ 4 ч) |
| Обнаружение утечек | gitleaks pre-commit + CI + еженедельно по истории; при находке — ротация независимо от того, был ли push |
| Аудит | Аудит-лог OpenBao → отдельное хранилище журналов ИБ (SEC-094), алерт на чтение секретов `prod` вне CI/агентов |

---

## 8. Наблюдаемость

Канон сигналов и сроков хранения — system-architecture §13.4, backend §13, NFR-050 – NFR-053. Всё размещается в ячейке (ADR-014): логи и трейсы могут содержать идентификаторы и, при ошибке редактирования, ПДн — поэтому вне РК не уходят.

### 8.1. Архитектура

```mermaid
flowchart LR
  subgraph APPVM["app-1 / app-2"]
    API[api] & WK[worker] & SCH[scheduler] -->|OTLP gRPC| AG[otel-agent]
    DL[docker json logs] --> AG
    NE[node-exporter] & PGB[pgbouncer-exporter] --> AG
  end
  subgraph DATAVM["pg / redis"]
    PE[postgres_exporter<br/>pg_stat_statements] & RE[redis_exporter] & PAT[patroni metrics] & BR[pgbackrest exporter]
  end
  AG -->|OTLP, TLS| GW[otel-gateway<br/>tail sampling, PII-фильтр]
  PE & RE & PAT & BR -->|scrape| PR[Prometheus agent]
  GW --> MI[(Mimir / Prometheus<br/>метрики 13 мес.)]
  PR --> MI
  GW --> LO[(Loki<br/>30 дней горячие, 1 год архив в S3 РК)]
  GW --> TE[(Tempo<br/>7 дней)]
  WEB[SPA / booking RUM web-vitals, ошибки] -->|/otel, /sentry через api.tisi.kz| GW
  WEB --> SE[(Sentry self-hosted<br/>90 дней)]
  API & WK --> SE
  MI & LO & TE --> GF[Grafana]
  MI --> AM[Alertmanager] --> TG[Telegram-бот дежурных] & CALL[Голосовой вызов/SMS<br/>провайдер РК] & ST[status.tisi.kz]
  BB["blackbox / k6-синтетика<br/>2 точки в РК вне P1"] --> MI
```

### 8.2. Компоненты и настройки

| Компонент | Назначение | Ключевые настройки |
|---|---|---|
| OTel SDK (api/worker/scheduler, backend §13) | Трейсы, метрики RED, логи pino с `trace_id` | Семплинг head 10 %, на gateway — tail sampling: 100 % ошибок и запросов > 1 с (NFR-051) |
| otel-gateway | Единая точка приёма | Процессор `transform`/`redaction`: удаление атрибутов `http.request.body`, `db.statement` с литералами (только нормализованный запрос), маскирование шаблонов ИИН (`\b\d{12}\b`) и телефонов `+7\d{10}` — страховка к redact pino (NFR-050) |
| Mimir (этап B) / Prometheus (этап A) | Метрики | 13 мес. с даунсемплингом; лимит серий на тенант-метрику; `organization_id` в метках запрещён (CS-11.6) |
| Loki | Логи | Метки: `cell`, `env`, `proc`, `level`, `route`; хранение 30 дней горячее, затем архив в S3 РК 1 год (NFR-053); доступ к логам `prod` — роль `oncall`, запросы логируются |
| Tempo | Трейсы | 7 дней; сквозной `traceparent` HTTP → outbox → job |
| Sentry self-hosted | Ошибки BE/FE | `beforeSend` скраббинг (backend §13), `sendDefaultPii: false`, релизы с source maps (загрузка из CI, не публикуются на CDN); 90 дней |
| Grafana | Дашборды и SLO | SSO, роли viewer/editor; дашборды как код (`infra/observability/dashboards/*.json`, grafonnet) |
| Синтетика | Внешняя доступность | Blackbox exporter + k6-браузерные проверки из **двух точек в РК вне основного провайдера** (Hoster.kz/Kazteleport-ВМ): логин, календарь, онлайн-запись, presign-upload каждые 30–60 с; канарейки изоляции `canary-a/b` каждые 5 мин (multi-tenancy §9.1) |
| Аудит ИБ | Журналы безопасности (pgAudit, бастион, OpenBao, WAF) | Отдельное хранилище с Object Lock, без права удаления у администраторов (SEC-094, SEC-120) |

### 8.3. Обязательные дашборды

1. **SLO ячейки** — доступность и латентность по SLO §9, остаток бюджета ошибок за 30 дней, годовой счётчик простоя для отчёта МЦС (backup-recovery §2.1).
2. **RED API** — по маршрутам (топ-20), коды ответов, `APPOINTMENT_CONFLICT`, `VERSION_CONFLICT`, `RATE_LIMITED`.
3. **БД** — CPU/IO, соединения PgBouncer (ожидание пула), лаг реплик (sync/async/DR), блокировки, bloat, autovacuum, топ запросов `pg_stat_statements`, размер партиций `audit_logs`.
4. **Очереди и outbox** — глубина по очередям (system-architecture §8.4), возраст старейшей задачи, `bullmq_failed_total`, лаг outbox, задержка напоминаний (NFR-013), фискализация в пределах 15 мин.
5. **Интеграции** — ошибки и латентность по провайдерам (WhatsApp, SMS, Telegram, Webkassa, Kaspi), каскады, `skipped_no_consent`.
6. **Бизнес-пульс** — записей/час, оплат/час, подписанных медзаписей/час по сравнению с тем же днём недели (аномалия падения > 50 % в рабочие часы = инцидент).
7. **Фронтенд RUM** — LCP/INP/CLS p75 по устройствам, ошибки JS, доля пользователей на старой версии SPA (deployment-strategy §8).
8. **Бэкапы** — возраст последнего полного/разностного, архив WAL (лаг), результат последнего учения восстановления (backup-recovery §9).
9. **Безопасность** — события SEC-101 (всплески 401/403/404, `42501`, break-glass, сессии поддержки), WAF-блокировки.

---

## 9. SLO и алерты

### 9.1. SLO (из system-architecture §13.1, SEC-134)

| SLO | Цель | Окно | Бюджет ошибок |
|---|---|---|---|
| Доступность API кабинета | ≥ 99,8 % | 30 дней | 0,2 % ≈ 86 мин/30 дней |
| Доступность онлайн-записи | ≥ 99,8 % | 30 дней | то же |
| Латентность API p95 | ≤ 300 мс (p99 ≤ 1 с) | 7 дней | — |
| Календарь p95 | ≤ 400 мс | 7 дней | — |
| Real-time p95 | ≤ 1 с | 7 дней | — |
| Напоминания вовремя | ≥ 99 % в пределах 5 мин | 30 дней | 1 % |
| Фискализация ≤ 15 мин | ≥ 99,5 % | 30 дней | 0,5 % |
| Годовой простой (МЦС) | ≤ 24 ч/год; внутренняя цель ≤ 17,5 ч | 365 дней | Счётчик на дашборде, отчёт ежемесячно |

Примечание: NFR-030 указывает для MVP 99,5 %, но NFR-031 и SEC-134 требуют 99,8 % для статуса МЦС — эксплуатация ориентируется на **99,8 %** с первого дня коммерческой работы.

### 9.2. Политика алертов

- Алерт = требуется действие человека. Всё остальное — дашборды и ежедневная сводка.
- Многооконные burn-rate алерты для SLO доступности (Google SRE workbook): **page** при скорости сжигания 14,4× (окна 1 ч и 5 мин) и 6× (6 ч и 30 мин); **ticket** при 3× (24 ч / 2 ч) и 1× (3 дня / 6 ч).
- Каждый алерт имеет `severity`, `runbook_url`, владельца и тест в `promtool test rules`.

```yaml
# infra/observability/alerts/slo-api.yaml (фрагмент; recording rules опущены)
groups:
  - name: slo-api-availability
    rules:
      - alert: ApiAvailabilityFastBurn
        expr: |
          (sli:api_errors:ratio_rate1h > (14.4 * 0.002)) and (sli:api_errors:ratio_rate5m > (14.4 * 0.002))
        labels: { severity: page, slo: api-availability }
        annotations:
          summary: "API kz1 быстро сжигает бюджет ошибок (≥ 2,9 % ошибок)"
          runbook_url: https://runbooks.tisi.internal/RB-API-5XX
      - alert: ApiAvailabilitySlowBurn
        expr: |
          (sli:api_errors:ratio_rate6h > (6 * 0.002)) and (sli:api_errors:ratio_rate30m > (6 * 0.002))
        labels: { severity: page, slo: api-availability }
  - name: platform
    rules:
      - alert: OutboxLagHigh
        expr: max(outbox_lag_seconds{cell="kz1"}) > 60
        for: 5m
        labels: { severity: page }
        annotations: { runbook_url: https://runbooks.tisi.internal/RB-OUTBOX-LAG }
      - alert: MessagesQueueDelayed                # NFR-052: задержка очереди сообщений > 5 мин
        expr: max by (queue) (bullmq_oldest_waiting_job_age_seconds{queue=~"messages-.*"}) > 300
        for: 5m
        labels: { severity: page }
      - alert: FiscalReceiptsPending
        expr: max(fiscal_receipts_pending_oldest_seconds) > 900
        for: 5m
        labels: { severity: page }
      - alert: PgReplicationLagHigh                # NFR-052: отставание реплики > 30 с
        expr: max by (instance) (pg_replication_lag_seconds) > 30
        for: 2m
        labels: { severity: page }
      - alert: BackupStale
        expr: time() - pgbackrest_backup_last_completion_timestamp{type=~"full|diff"} > 26 * 3600
        labels: { severity: page }
      - alert: ProjectionMismatch                 # NFR-037
        expr: increase(projections_mismatch_total[1h]) > 0
        labels: { severity: page }
      - alert: RlsViolationDetected               # SEC-101: 42501 невозможен в корректном коде
        expr: increase(pg_rls_violation_total[5m]) > 0
        labels: { severity: page, team: security }
      - alert: TenantCanaryLeak
        expr: canary_cross_tenant_success_total > 0
        labels: { severity: page, team: security }
```

### 9.3. Каталог алертов (минимум к запуску)

| Алерт | Порог | Severity | Источник требования |
|---|---|---|---|
| Burn-rate доступности API/онлайн-записи | 14,4× / 6× | page | SEC-134, NFR-052 |
| Error rate > 1 % за 5 мин | — | page | NFR-052 |
| p95 API > цели 10 мин | 300 мс | ticket (page, если > 1 с) | NFR-052 |
| Синтетика: недоступность из 2 точек РК | 2 из 2 точек, 2 мин | page | backup-recovery §2.1 |
| Лаг outbox > 60 с | 5 мин | page | system-architecture §8.3 |
| Очередь сообщений с задержкой > 5 мин | 5 мин | page | NFR-052 |
| Фискальный чек не отправлен > 15 мин | — | page | system-architecture §13.1 |
| `bullmq_failed_total` для `fiscal`/`payments`/`regulatory` | > 0 за 15 мин | page | system-architecture §8.1 |
| Лаг реплики > 30 с / Patroni без лидера | — | page | NFR-052 |
| Бэкап старше 26 ч / архив WAL > 5 мин | — | page | SEC-132, NFR-033 |
| Расхождение проекций | > 0 | page (S1) | NFR-037 |
| `42501` RLS, канарейка изоляции, break-glass | > 0 | page (security) | SEC-101, SEC-119 |
| Диск > 80 % / прогноз заполнения < 7 дней | — | ticket / page (< 24 ч) | §12 |
| Сертификат TLS истекает < 14 дней | — | ticket | SEC-078 |
| Падение бизнес-пульса > 50 % в рабочие часы | 15 мин | page | system-architecture §13.4 |

---

## 10. Дежурство и управление инцидентами

### 10.1. Дежурство (on-call)

| Параметр | Этап A (до коммерческого запуска) | С коммерческого запуска |
|---|---|---|
| Покрытие | Рабочее время + best effort | **24/7** (system-architecture §13.4) |
| Ротация | — | Неделя, первичный + вторичный; минимум 4 инженера в ротации (BE/DevOps), CTO — эскалация |
| Каналы | Telegram-бот | Telegram-бот + голосовой вызов (провайдер телефонии РК) для `page`; повтор через 5 мин, эскалация на вторичного через 15 мин |
| Время реакции | — | P1 — 15 мин, P2 — 1 ч, P3 — следующий рабочий день |
| Компенсация | — | Фиксированная доплата за неделю дежурства + отгул после ночного P1 (политика HR — OQ-7) |
| Инструменты дежурного | Доступ к Grafana/Loki/Sentry, бастион (SSH-сертификат по запросу, ≤ 8 ч), runbooks, шаблоны коммуникаций; **нет** постоянного доступа к данным (SEC-116) | |

### 10.2. Уровни инцидентов

Шкала согласована с SEC-122 (инциденты ИБ) и testing-strategy §12.1 (дефекты):

| Уровень | Критерий | Примеры | Кто вовлекается | Коммуникация клиникам |
|---|---|---|---|---|
| **P1** | Недоступность/деградация основных сценариев для многих клиник > 15 мин; потеря/порча данных; подтверждённая или вероятная утечка ПДн; компрометация prod | API 5xx > 5 %, отказ БД без автопереключения, межарендная утечка | IC (дежурный → CTO), тех. лидер, ответственный за ПДн, коммуникации, юрист (если ПДн) | Статус-страница ≤ 15 мин, баннер в продукте, обновления каждые 30 мин; при ПДн — SEC-124 (≤ 12 ч после квалификации) |
| **P2** | Деградация части функций или части клиник без обходного пути; уязвимость High | Напоминания задерживаются > 30 мин, фискализация стоит, онлайн-запись одной группы клиник | Дежурный + владелец модуля | Статус-страница, уведомление затронутым |
| **P3** | Функция с обходным путём; аномалия без влияния | Рост ошибок одного провайдера SMS, ночной джоб упал | Дежурный в рабочее время | При необходимости |
| **P4** | Наблюдение/улучшение | Ложный алерт | Бэклог | — |

### 10.3. Процесс

```mermaid
flowchart LR
  A[Алерт / обращение / синтетика] --> T{"Триаж ≤ 15 мин<br/>уровень P1–P4"}
  T -->|P1/P2| IC["Назначен IC,<br/>канал #inc-YYYYMMDD-N"]
  IC --> C["Сдерживание:<br/>откат релиза, флаг off,<br/>переключение, rate-limit"]
  C --> Q{"Есть признаки<br/>нарушения ПДн?"}
  Q -->|да| SEC["Процесс SEC-122–126:<br/>квалификация ≤ 4 ч (P1 — 1 ч),<br/>доказательства, уведомления"]
  Q -->|нет| R
  SEC --> R["Устранение и восстановление"]
  R --> V["Проверка SLO, сверка данных<br/>(проекции, outbox, чеки)"]
  V --> PM["Постмортем ≤ 5 рабочих дней<br/>(без поиска виновных, SEC-127)"]
  PM --> ACT["Задачи с владельцами и сроками"]
```

Правила:

1. **Сначала восстановить, потом расследовать**: откат образа (≤ 10 мин) или выключение флага — первое действие при инциденте после релиза (deployment-strategy §9), если это не уничтожает доказательства инцидента ИБ (SEC-126: снимки до изменений).
2. Журнал инцидента ведётся с первой минуты: время UTC и Asia/Almaty, действия, решения (нужно для SEC-123 и отчёта о простое МЦС).
3. Каждый P1/P2 учитывается в годовом счётчике простоя (backup-recovery §2.1 «что считается простоем»).
4. Постмортем публикуется внутри компании; клиникам при P1 — краткий отчёт (что произошло, влияние, меры) ≤ 10 рабочих дней (по аналогии с SEC-124).
5. Учения: tabletop 2 раза в год (SEC-127), DR-1 ежеквартально (backup-recovery §8), break-glass ежеквартально (SEC-119), «game day» по chaos-сценариям testing-strategy §13 — ежеквартально.

---

## 11. Оценка стоимости инфраструктуры

### 11.1. Единичные цены (допущения)

| Ресурс | Цена [оценка], ₸/мес | Основание |
|---|---|---|
| vCPU (100 % доли) | 5 500 | Ориентир по рынку облаков РК/СНГ; требует КП (OQ-1) |
| 1 ГБ RAM | 1 500 | то же |
| NVMe/SSD, 1 ГБ | 60 | то же |
| Сетевой HDD, 1 ГБ | 25 | то же |
| S3 Standard / Cold / Ice, 1 ГБ | 16,67 / 8,91 / 4,45 | Yandex Cloud KZ, с НДС [подтверждено: raw-legal §5.4] |
| Исходящий трафик, 1 ГБ | 12,69 | то же |
| Балансировщик (на 1 LB) | 15 000 | [оценка] |
| Публичный IP | 2 000 | [оценка] |
| Малая ВМ вне основного провайдера (синтетика) | 8 000 | Hoster.kz от 3 100 ₸ + запас [raw-legal §5.4] |

Формула ВМ: `vCPU × 5 500 + RAM_ГБ × 1 500 + диск`. Примеры: 4 vCPU/8 ГБ + 100 ГБ SSD ≈ 40 000 ₸; 8 vCPU/32 ГБ + 500 ГБ NVMe ≈ 122 000 ₸; 16 vCPU/64 ГБ + 2 ТБ NVMe ≈ 304 000 ₸.

### 11.2. По этапам (все суммы — [оценка], ₸/мес; USD по 457)

| Статья | Разработка (мес. 1–5) | MVP, мес. 6 (≈ 100 орг., §1.4 system-architecture) | Год 1 (≈ 600 орг.) | Год 3 (≈ 3 000 орг.) |
|---|---|---|---|---|
| app-узлы | — | 2 × 40 000 = 80 000 | 3 × 74 000 (8 vCPU/16 ГБ) = 222 000 | api 6 × 74 000 + worker 4 × 74 000 = 740 000 |
| PostgreSQL primary + sync standby | — | 2 × 122 000 = 244 000 | 2 × 304 000 = 608 000 | 2 × 608 000 (32 vCPU/128 ГБ/4 ТБ) = 1 216 000 |
| PostgreSQL DR (P2) | — | 122 000 | 304 000 | 608 000 |
| Реплики чтения (шаг 2, §12) | — | — | — (по триггеру) | 2 × 304 000 = 608 000 |
| Redis (2 узла + sentinel) | — | 2 × 17 000 = 34 000 | 2 × 34 000 = 68 000 | 4 × 34 000 = 136 000 (queues/cache раздельно) |
| Наблюдаемость (obs + Sentry) | 30 000 (lite) | 71 000 + 58 000 = 129 000 | 142 000 + 58 000 = 200 000 | 3 × 142 000 = 426 000 |
| Бастион, секреты, Harbor | 20 000 | 14 000 + 17 000 + (Harbor на obs) = 31 000 | 14 000 + 3 × 17 000 + 40 000 = 105 000 | 150 000 |
| LB/WAF, IP, VPN, DNS | 5 000 | 30 000 + 10 000 + 10 000 = 50 000 | 60 000 | 120 000 |
| app-dr | — | 6 000 (холодный, только диск) | 74 000 (тёплый) | 150 000 |
| S3 файлы (Standard / Cold) | 2 000 | 0,3 ТБ → 5 000 | 4 ТБ → 66 700 | 50 ТБ: 1/3 Standard + 2/3 Cold → 575 000 |
| S3 реплика файлов в DR + бэкапы (Cold) | — | ≈ 15 000 | 7 ТБ × 8,91 ≈ 62 000 | реплика 50 ТБ Ice ≈ 222 000 + бэкапы 20 ТБ Cold ≈ 178 000 = 400 000 |
| Трафик | — | 2 500 | 12 700 | 127 000 |
| Синтетика из 2 точек РК | — | 16 000 | 16 000 | 16 000 |
| **Итого `prod`** | — | **≈ 731 500** | **≈ 1 718 400** | **≈ 5 122 000** |
| `staging` (+ `staging-perf` по требованию) | 150 000 | 200 000 | 300 000 | 600 000 |
| `dev`/`preview` (+ эфемерные стенды) | 80 000 | 80 000 | 150 000 | 300 000 |
| CI-раннеры в РК | 68 000 (1 × 8 vCPU/16 ГБ) | 136 000 | 136 000 | 250 000 |
| SaaS-инструменты (GitHub Team, домены, e-mail-релей в РК) | 20 000 | 25 000 | 40 000 | 150 000 |
| **Итого, ₸/мес** | **≈ 375 000** | **≈ 1 172 500** | **≈ 2 344 400** | **≈ 6 422 000** |
| **Итого, $/мес** | **≈ 820** | **≈ 2 566** | **≈ 5 130** | **≈ 14 053** |
| На филиал, ₸/мес (120 / 800 / 4 500 филиалов) | — | ≈ 9 770 | ≈ 2 930 | ≈ 1 430 |

Комментарии:

- На MVP стоимость на филиал высока (≈ 65 % тарифа Start) из-за обязательного резервирования ради бюджета простоя МЦС — это осознанная плата за D-015/SEC-134; к году 1 доля падает до ≈ 10 % средней выручки на филиал.
- Расчёт S3 года 3: 16 667 ГБ × 16,67 + 33 333 ГБ × 8,91 ≈ 575 000 ₸; в system-architecture §12.3 для того же сценария указано ≈ 445 000 ₸ — расхождение вынесено в OQ-8.
- Не включены: лицензии FullCalendar Premium, провайдеры сообщений (перевыставляются клиникам по D-011), пентест (SEC-109), ФОТ дежурств, стоимость испытаний МЦС.
- Экономия: резервирование ВМ на 1 год (обычно −20…−30 % у провайдеров), выключение `staging-perf` вне тестов, lifecycle S3 (Cold с года 2).

---

## 12. Планирование ёмкости

Путь масштабирования и триггеры — system-architecture §12 (шаги 0–5). Здесь — **процесс**.

### 12.1. Ритм

| Когда | Что | Кто |
|---|---|---|
| Еженедельно | Обзор дашбордов насыщения (CPU, RAM, IO, пулы, очереди, диски), прогноз заполнения дисков | Дежурный |
| Ежемесячно | Отчёт ёмкости: фактический рост (организации, записи/день, файлы ГБ/день, строки `audit_logs`/день) против допущений system-architecture §1.4; прогноз на 6 мес. линейной и экспоненциальной моделью; сравнение с триггерами §12.2 | DevOps lead |
| Ежеквартально | k6 `stress` и `scale-out` (testing-strategy §7.1) для подтверждения запаса; пересмотр бюджета и резервирования | DevOps + CTO |
| При продажах крупной сети | Оценка «эквивалента» в организациях (по числу записей/день и файлов) и проверка триггера выделенной ячейки (multi-tenancy §6.5) | CTO |

### 12.2. Пороги запаса (headroom)

| Ресурс | Целевой максимум в пике | Действие при превышении 2 недели подряд |
|---|---|---|
| CPU app | 60 % | +реплика `api`/`worker` (шаг 1) |
| CPU PostgreSQL primary | 50 % | Вертикально (шаг 0) или реплики чтения (шаг 2) |
| RAM PostgreSQL: горячий набор / (`shared_buffers` + page cache) | ≤ 80 % | Увеличить RAM |
| Ожидание пула PgBouncer p95 | ≤ 5 мс | Пересчёт `default_pool_size` (backend §7.6), проверка длинных транзакций |
| Диски БД | ≤ 70 % | Расширение диска (онлайн) / архив партиций (шаг 3) |
| Redis память | ≤ 60 % `maxmemory` (`noeviction`!) | Увеличить; разделить queues/cache (шаг 4) |
| Глубина `messages-*` в 08:00–10:00 | Рассасывается ≤ 5 мин | Concurrency/номера WhatsApp (system-architecture §12.3) |
| S3 рост | Прогноз бюджета ± 20 % | Lifecycle, пересмотр квот тарифов (D-011) |
| Сеть Алматы ↔ Астана | ≤ 50 % канала | Расширение канала (лаг DR-реплики влияет на RPO) |

### 12.3. Модель прогноза

`нагрузка(t) = Σ_организаций (записи/день × коэффициент запросов на запись)`. Коэффициенты калибруются по проду ежемесячно: на MVP предполагается ≈ 60 API-запросов на одну запись на приём (календарь, карточка, медзапись, оплата, напоминания), пик = 3× среднего часа. Пример: год 1 — 32 000 записей/день × 60 / (10 рабочих часов × 3 600) × 3 ≈ 160 RPS среднее пиковое против 400 RPS в допущениях §1.4 — запас ≈ 2,5×; перепроверяется по факту пилотов.

---

## 13. Runbooks (минимальный набор к коммерческому запуску)

| ID | Сценарий | Связь |
|---|---|---|
| RB-DEPLOY | Обычный релиз, канарейка, полный выпуск | deployment-strategy §3–§5 |
| RB-ROLLBACK | Откат образа, выключение флага, откат миграции expand | deployment-strategy §9 |
| RB-API-5XX | Рост 5xx: диагностика по дашбордам, частые причины, действия | §9 |
| RB-DB-FAILOVER | Ручное переключение Patroni, проверка PgBouncer, лаг | backup-recovery §7.1 |
| DR-1 | Потеря ЦОД Алматы: promote `pg-dr`, запуск `app-dr`, DNS | system-architecture §13.2, backup-recovery |
| RB-PITR | Полное и точечное восстановление | backup-recovery §7.2–§7.3 |
| RB-OUTBOX-LAG | Лаг outbox: relay, лидерство, блокировки | backend §10.2 |
| RB-QUEUE-STUCK | Застрявшие/упавшие задачи, ручной повтор, «ядовитые» задачи | system-architecture §8 |
| RB-FISCAL | ОФД недоступен, массовый повтор чеков, сверка | integrations |
| RB-PROVIDER-DOWN | Отказ WhatsApp/SMS/Telegram/Kaspi, ручной режим | NFR-035 |
| RB-DISK-FULL | Заполнение диска БД/obs | §12.2 |
| RB-SEC-ROTATE | Внеплановая ротация секретов | SEC-078 |
| RB-BREAK-GLASS | Экстренный доступ | SEC-119 |
| RB-PII-INCIDENT | Вероятная утечка ПДн: квалификация, доказательства, уведомления | SEC-122 – SEC-126 |
| RB-TENANT-NOISY | «Шумный сосед»: ограничения, вынос | multi-tenancy §6 |

Runbooks хранятся в `docs/runbooks/` (ру), каждый — с разделами «Симптомы», «Проверка», «Действия», «Откат», «Эскалация», «Ссылки на дашборды»; проверяются на учениях (каждый runbook — минимум раз в 6 мес.).

---

## 14. Открытые вопросы

1. **Выбор провайдеров (OQ-1, system-architecture OQ-1, SEC OQ-5).** Нужны КП от Yandex Cloud KZ, PS Cloud, Kazteleport, QazCloud: цены ВМ/дисков, наличие нескольких зон/залов, KMS/секрет-менеджера в РК, Object Lock compliance, Managed Kubernetes, SLA, возможность испытаний ИБ МЦС на инфраструктуре. Все цены §11 — до получения КП.
2. **Managed Kubernetes vs k3s на этапе B** — зависит от п. 1 и от того, у какого провайдера будет DR (переносимость).
3. **Auto-unseal OpenBao и KMS/СКЗИ.** Если у провайдера нет KMS в РК, допустим ли Shamir-unseal с ручным вводом при рестарте (влияет на RTO) или нужен HSM/сертифицированное СКЗИ (п. 48 ЕТ) — вопрос юристу и архитектору безопасности.
4. **Размещение кода и CI.** Допустимы ли GitHub (код без данных) и GitHub-hosted раннеры (синтетика) с точки зрения требований к поставщику МЦС «ПО и оборудование в РК» (D-015)? Если нет — GitLab CE self-hosted в РК (+1 ВМ ≈ 74 000 ₸/мес, +администрирование).
5. **Что считается простоем для МЦС** (SEC OQ-3, SEC-134): входят ли согласованные окна; от ответа зависит, тратим ли бюджет на окна мажорного обновления PostgreSQL.
6. **Требования к ОС и сертифицированным средствам защиты** для испытаний МЦС (возможно, нужны сертифицированные в РК СЗИ/антивирус на хостах) — ждём ДСМ-80 ред. № 79.
7. **Политика дежурств** (компенсация, отгулы, минимальный состав ротации 4 человека) — с HR и CTO до коммерческого запуска.
8. **Расхождение в оценке S3 года 3**: system-architecture §12.3 ≈ 445 000 ₸/мес против ≈ 575 000 ₸ в §11.2 при тех же допущениях (1/3 Standard + 2/3 Cold); вероятно, там учтён класс Ice для части объёма — согласовать формулу и обновить один из документов.
9. **Провайдер голосовых вызовов** для эскалации дежурных в РК (Mobizon/иной) и резервный канал при недоступности Telegram.
10. **Синтетика «вне основного провайдера»** — Hoster.kz не подтвердил ЦОД в РК; синтетика ПДн не содержит, но для отчёта о простое МЦС точки измерения должны быть в РК — выбрать площадку.
