# Бэклог проверки согласованности (собирается по отчётам авторов, 07.12.2026)

> ОТЛОЖЕНО по решению пользователя 07.12.2026: финансы (financial-model, business-plan, бюджеты), запуск (go-to-market, коммерческий запуск, продажи), сотрудники (найм). DevOps тоже отложен. Пункты по этим темам не трогать до отдельной команды.

Источники: technical-specification §15 (TS-01…18), team-structure §12.

## Соло-режим (D-016)
- [ ] roadmap.md, mvp-scope.md — сроки и 5 пилотов под команду → пересчитать по development-estimation / implementation-roadmap.
- [ОТЛОЖЕНО] financial-model (.md/.py/.csv), business-plan — ФОТ 9,5→17,5 FTE; добавить сценарий «соло», сдвиг запуска и МЦС.
- [ ] coding-standards (CODEOWNERS, 2 одобрения, SEC-111), devops (SEC-112, ротация дежурств ≥4), testing-strategy §18 (роли QA/архитектор ИБ) — компенсирующие меры из team-structure §12. (devops — после разрешения пользователя, сейчас отложен)
- [ ] D-003 Kubernetes на B, D-013/D-015 МЦС и простой ≤24 ч — уже отмечено в D-016, проверить зависимые документы.

## Этапы и приоритеты
- [ ] WRITER-BRIEF: A мес.1–5, B 6–9 vs README/roadmap/prd.md: A1 1–4, A2 5–6, B 7–9.
- [ОТЛОЖЕНО — финансы] D-011 тарифы vs этапы: Start — онлайн-запись (PRD Should·A2); Standard — автоматизации, расш. отчёты, Kaspi (B); Professional — кастомные роли (C).
- [ ] PRD vs mvp-scope: DASH-003 (A vs B); CRM-001/002 (A1 vs A2); REG, SUB, FIN-023 (A1 vs A2); Telegram-бот и email (mvp A1 vs PRD A2).
- [ ] DENT-020 пародонтограмма: PRD B vs roadmap E35 C.
- [ ] Фискализация: PRD Should·A2 vs mvp-scope §1 условие продаж.
- [ ] Критерии выхода из пилота: mvp-scope 3 из 5 / testing-strategy 5–8 и ≥80% / team-structure 2–3.
- [ ] kk 100% в каждом релизе (testing-strategy, DoD) vs mvp-scope A1 только ежедневные экраны.

## Структура и ID
- [ ] D-004 нет apps/platform-admin, apps/directory, packages/test-utils, packages/integrations.
- [ ] api-specification §1.7: SUPPORT_SESSION_RESTRICTED + коды api/03 §11, api/04 §9; §1.10 лимит SET-013.
- [ ] REG: нет требований с ID и каталога API; INT-001…100 пуст.
- [ ] mvp-scope метки IMP, FISC, TASK вне D-009.
- [ ] Ссылки на deployment-strategy.md (README, coding-standards, testing-strategy) — файл отложен вместе с DevOps.

## Из development-estimation (07.12.2026)
- [ ] PRD: ID упоминаются без определения (BR 18 упоминаний / 8 определено, EMP 30/28, INT 11/9) — найти и исправить ссылки.
- [ ] product-modules.md, roadmap.md — оценки трудоёмкости устарели, сослаться на development-estimation.md.
- [ ] Решение пользователя: «Пилот-0» вместо полного A1 (§11.1) → переписать mvp-scope и roadmap.

## Из navigation-map §16 (07.12.2026)
- [ ] frontend-architecture §5.3: пути и имена маршрутов, RouteMeta (layout/title), guard «upgrade»/«subscription-suspended» → привести к screen-map / navigation-map §8.
- [ ] screen-map: уникальные имена records.new / plans.new; добавить экраны SCR-1509…1515, SCR-1409, SCR-810.
- [ ] user-roles §4: склад у бухгалтера; SCR-1201 право = объединение reports.*; SCR-507 → medical.record.sign.
- [ ] ux-ui-concept: число пунктов меню администратора (6–7 / 7 / 8) → 8.
- [ ] frontend-architecture: модуль labs, отдельный чанк tasks (этап A).
- [ ] platform.features: fiscalization, bi_export, sso, eds_signature.

## Из design-system §15–16 (07.12.2026)
- [x] (решено 07.12: Tailwind 4, браузеры подняты, D-003) NFR-065 / frontend-architecture: поддержка браузеров vs Tailwind 4 (Safari 16.4+, Chrome 111+, Firefox 128+) — решить DS-OQ-1.
- [ ] ux-ui-concept §4.6 (3 уровня) vs patient_alerts.severity (4) — подтвердить соответствие DS-OQ-4.
- [ ] frontend-architecture §2.2/§14.2 vs §4: где AsyncState/EmptyState/PhoneInput/MoneyInput, шрифты, иллюстрации → @tisi/ui (DS-OQ-5).
- [ ] database-design: tooth_conditions.pattern + 'dotted'; branches.color; appointments.color только из палитры.
- [ ] RouteMeta.layout: kiosk, print.

## Из product-vision/strategy/blueprint/modules (07.12.2026)
- [ ] (передано автору mvp-scope) FIN-010 смена кассы vs FIN-026…028 A2; past_due vs TEN-008/SUB-007; procedures.performed.write у администратора; соло-понижения Must A.
- [ ] product-vision §8 «предзаполненный прайс» vs SVC-007 (каталог без цен).
- [ ] blueprint §6 старое условие сигнала неподписанных записей → MED-013 (>24 ч).
- [ ] PRD пробелы: фильтр «давно не был»; машины состояний оплаты pending и этапа плана; отмена recall; имена событий appointment.started, procedure.voided.

## Из user-journeys / user-stories v2.0 (07.12.2026)
- [ ] prd.md: добавить часть prd/06-enterprise-regulatory.md в индекс и пересчитать (после завершения автора prd/06).
- [ ] user-stories §3.30–3.32 перепроверить после завершения prd/06.
- [ ] user-stories §6: 28 кандидатов в PRD (FIN исправление оплаты в смене, самоодобрение при одном пользователе, закрытие периода, нерезидент без ИИН; PAT нерезидент; SET импорт согласий; CRM автозадача при неявке и др.).
- [ ] Противоречия: NOTIF-008 (B) vs FIN-021 (A); MED-008 ключ черновика в памяти vs «не терять при разряде»; ИИН в чеке за ребёнка; recall service vs marketing; права owner+doctor на медзаписи; storekeeper без историй в A; D-011 бесплатный перенос vs D-016.

## Из interface-specification Р.3 (07.12.2026) — 17 противоречий, полный список в самом документе
- [ ] Коды фич: fiscal vs fiscalization; tasks (API, D-011) vs нет в screen-map; reports_advanced.
- [ ] Категории снимков: xray/cbct vs opg/periapical/cbct vs xray/ct.
- [ ] Права: SCR-1201 storekeeper; SCR-1203; SCR-1209; org.settings.security нет в user-roles.
- [ ] medical_records.autosign_at (схема) vs autolock (PRD/API).
- [ ] notifications.type: 8 в схеме vs больше в API.
- [ ] Поля API без колонок в database-design (reminders_enabled, series_id, dentition_view, checkout_id, construction_id…).
- [ ] Отмена счёта: paid_total=0 vs net paid=0. Reauth: 10 мин 401 REAUTH_REQUIRED vs 15 мин 403 STEP_UP_REQUIRED.
- [ ] Настройки онлайн-записи: /settings/organization vs /booking-settings. api/01 нумерация пропускает №128–142.
- [ ] 8 экранов без API (перио, кампании, клинический отчёт, коннекторы, онлайн-анкета, BI, API-ключи, SSO). Нет единого endpoint поиска для палитры.

## Из mvp-scope / roadmap v2.0 (07.12.2026)
- [ ] Внести изменения этапов в PRD по mvp-scope §11.1 (48 требований: AUTH-001, TEN-003…007/012, SUB-001…014, DASH-003→B, CRM-001/002→A2, REP-*, FIN-021/023/031/032, INT-101/105, DENT-020→C, NFR-070) + правки вне PRD по §11.2.
- [ ] database-design: MS-1, MS-2 (автосмена-день: признак автозакрытия, пустой пересчёт).
- [ ] Сверить диапазоны этапа C в mvp-scope §4.3 после завершения prd/06.
- [ ] Старт 04.01.2027 в roadmap не утверждён пользователем.

## Бизнес-план §3.1 «ИИ-функции» (07.12.2026)

- [ОТЛОЖЕНО — финансы] financial-model.md / pricing-strategy.md не содержат опций «ИИ-аналитик клиники» и «ИИ-ассистент врача», флага `ai_analyst` и себестоимости ИИ.
- Предложение перенести MED-028, MED-029, REP-025 с этапа C на «сразу после Пилота-0» — требует записи в decision-log, правки prd/06, roadmap.md, development-estimation.md.
- Новые функции ВР-3…ВР-6, ВЛ-1, ВЛ-2, ВЛ-4…ВЛ-6 не имеют требований в PRD — завести ID по D-009.
- business-plan.md §3 (таблица этапов A1/A2 «мес. 1–4») и §8 «Команда» написаны под команду — противоречат D-016/D-017.
