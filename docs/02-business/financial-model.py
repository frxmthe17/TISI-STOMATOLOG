#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Финансовая модель Tisi на 36 месяцев (3 сценария).

Запуск:   python3 -I financial-model.py            -> печатает markdown-таблицы
          python3 -I financial-model.py --quiet    -> только CSV
Результат: financial-model.csv рядом со скриптом (помесячно, все сценарии).

Только стандартная библиотека. Все деньги в KZT, без НДС.
Месяц 1 = январь 2027. Источники допущений — docs/02-business/financial-model.md, раздел 2.
Все допущения, не помеченные источником, — ОЦЕНКИ команды, проверяются на пилотах.
"""
import csv
import math
import os
import sys

# ---------------------------------------------------------------------------
# 1. Глобальные допущения
# ---------------------------------------------------------------------------
FX = 457.0              # KZT за 1 USD (raw-market.md: 456,93 на конец ноября 2026)
MONTHS = 36
START_YEAR = 2027       # месяц 1 = январь 2027

TIERS = ["start", "standard", "professional", "enterprise"]
TIER_RU = {"start": "Start", "standard": "Standard",
           "professional": "Professional", "enterprise": "Enterprise"}

# D-011: цена за филиал в месяц, без НДС
PRICE = {"start": 14900, "standard": 29900, "professional": 49900, "enterprise": 44900}
EXTRA_DOC_PRICE = {"start": 0, "standard": 3900, "professional": 3500, "enterprise": 0}
# Оценки структуры клиента по тарифу
BRANCHES_PER_ORG = {"start": 1.0, "standard": 1.05, "professional": 1.4, "enterprise": 4.5}
EXTRA_DOCS_PER_BRANCH = {"start": 0.0, "standard": 0.4, "professional": 0.3, "enterprise": 0.0}
STORAGE_ADDON_SHARE = {"start": 0.0, "standard": 0.03, "professional": 0.08, "enterprise": 0.15}
STORAGE_ADDON_PRICE = 2900          # D-011: +50 ГБ
ANNUAL_DISCOUNT = 0.20              # D-011

# Сообщения (raw-market.md 7.3, 7.4)
WA_UTILITY_KZT = 0.018 * FX         # $0,018 utility -> ~8,23 ₸
SMS_KZT = 16.6                      # Mobizon, Kcell/Tele2 сервисные, с НДС
WA_SHARE = 0.80                     # доля сообщений через WhatsApp (оценка)
MSG_COST = WA_SHARE * WA_UTILITY_KZT + (1 - WA_SHARE) * SMS_KZT
MSG_MARKUP = 0.30                   # D-011: себестоимость +30 %
MSG_PER_BRANCH = {"start": 500, "standard": 1000, "professional": 1800, "enterprise": 1500}

PAYMENT_FEE = 0.010                 # смесь Kaspi QR 0,95 % / счёт 0 % / карты ~2 % (оценка)

# Инфраструктура (оценка, ДЦ в РК)
HOST_PER_BRANCH = 500               # ₸/филиал/мес: вычисления, хранилище S3, бэкапы
def host_base(m):
    return 300_000 if m <= 5 else (650_000 if m <= 18 else 1_000_000)

# Персонал: нагрузка работодателя (2026: ОПВР 3,5 %, СО 5 % с потолком, ООСМС 3 %, СН 6 %)
ONCOST_ASTANA_HUB = 0.125           # без ООСМС (льгота участника Astana Hub)
ONCOST_GENERAL = 0.155
ASTANA_HUB_UNTIL = 24               # льготы действуют до 01.01.2029 (ст. 848 НК) = конец мес. 24
CIT_RATE = 0.20                     # КПН общий режим с мес. 25 (оценка: льгота не продлена)
WAGE_INDEX_STEP = 0.10              # индексация зарплат в мес. 13 и 25

SUPPORT_SALARY = 320_000
ONBOARD_SALARY = 420_000
CSM_SALARY = 650_000
REP_SALARY = 400_000
HEAD_SALES_SALARY = 850_000
MKT_SALARY = 500_000
CEO_SALARY = 800_000
BRANCHES_PER_SUPPORT = 150
NEW_PER_ONBOARDER = 15
ENT_PER_CSM = 15
TOOLS_PER_FTE = 30_000              # лицензии, ноутбуки в лизинг, SaaS-инструменты

# Команда разработки: (роль, оклад gross ₸/мес, FTE, месяц выхода)
DEV_CORE = [
    ("CTO / тех. лид", 1_400_000, 1.0, 1),
    ("Backend senior (NestJS)", 1_100_000, 1.0, 1),
    ("Backend middle", 750_000, 1.0, 1),
    ("Frontend senior (Vue)", 1_000_000, 1.0, 1),
    ("Frontend middle", 700_000, 1.0, 1),
    ("QA", 550_000, 1.0, 1),
    ("DevOps", 1_000_000, 0.5, 1),
    ("UX/UI-дизайнер", 650_000, 1.0, 1),
    ("PM / BA", 800_000, 1.0, 1),
    ("Аналитик REG (мед. информатика)", 650_000, 1.0, 1),
]

# ---------------------------------------------------------------------------
# 2. Сценарии
# ---------------------------------------------------------------------------
SCEN = {
    "pessimistic": dict(
        name="Пессимистичный",
        reg_month=21, pre_reg_mult=0.30, pre_reg_churn_add=0.010,
        pilots=4,
        rep_starts=[6, 13, 22], rep_prod=3.0,
        head_sales=19,
        media=(400_000, 800_000, 1_000_000), cac_media=140_000,
        partners_max=4, partner_rate=0.4,
        ref_rate=0.005,
        churn={"start": 0.050, "standard": 0.032, "professional": 0.022, "enterprise": 0.015},
        mix_y1=[0.55, 0.35, 0.10, 0.00], mix_later=[0.52, 0.34, 0.11, 0.03],
        annual_share=0.15, msg_share=0.50,
        price_steps={13: 0.05, 25: 0.05},
        dev_hires=[("Backend middle", 750_000, 1.0, 10), ("QA", 550_000, 1.0, 16),
                   ("DevOps", 1_000_000, 0.5, 19), ("Frontend middle", 700_000, 1.0, 22)],
        mkt_hires=[6],
        content=150_000, events=[9, 21, 33],
        office=(350_000, 500_000, 700_000),
        reg_extra=[(14, 3_000_000)],
    ),
    "realistic": dict(
        name="Реалистичный",
        reg_month=13, pre_reg_mult=0.40, pre_reg_churn_add=0.005,
        pilots=6,
        rep_starts=[6, 9, 13, 17, 22], rep_prod=4.5,
        head_sales=13,
        media=(500_000, 1_000_000, 1_500_000), cac_media=100_000,
        partners_max=8, partner_rate=0.5,
        ref_rate=0.008,
        churn={"start": 0.035, "standard": 0.023, "professional": 0.016, "enterprise": 0.010},
        mix_y1=[0.50, 0.38, 0.12, 0.00], mix_later=[0.45, 0.37, 0.14, 0.04],
        annual_share=0.25, msg_share=0.60,
        price_steps={13: 0.10, 25: 0.10},
        dev_hires=[("Backend middle", 750_000, 1.0, 7), ("Frontend middle", 700_000, 1.0, 10),
                   ("QA", 550_000, 1.0, 13), ("DevOps", 1_000_000, 0.5, 13),
                   ("Backend senior", 1_100_000, 1.0, 16), ("Mobile/Frontend", 850_000, 1.0, 19),
                   ("Backend middle", 750_000, 1.0, 25), ("Data/BI-инженер", 900_000, 1.0, 28)],
        mkt_hires=[4, 16],
        content=250_000, events=[9, 15, 21, 27, 33],
        office=(350_000, 700_000, 1_000_000),
        reg_extra=[],
    ),
    "optimistic": dict(
        name="Оптимистичный",
        reg_month=10, pre_reg_mult=0.50, pre_reg_churn_add=0.003,
        pilots=8,
        rep_starts=[6, 8, 11, 14, 17, 21, 26], rep_prod=6.0,
        head_sales=10,
        media=(800_000, 1_600_000, 2_400_000), cac_media=75_000,
        partners_max=12, partner_rate=0.6,
        ref_rate=0.012,
        churn={"start": 0.028, "standard": 0.018, "professional": 0.012, "enterprise": 0.008},
        mix_y1=[0.45, 0.40, 0.15, 0.00], mix_later=[0.40, 0.39, 0.16, 0.05],
        annual_share=0.30, msg_share=0.65,
        price_steps={13: 0.10, 25: 0.10},
        dev_hires=[("Backend middle", 750_000, 1.0, 7), ("Frontend middle", 700_000, 1.0, 8),
                   ("QA", 550_000, 1.0, 11), ("DevOps", 1_000_000, 0.5, 11),
                   ("Backend senior", 1_100_000, 1.0, 13), ("Mobile/Frontend", 850_000, 1.0, 15),
                   ("Backend middle", 750_000, 1.0, 19), ("Data/BI-инженер", 900_000, 1.0, 22),
                   ("Frontend middle", 700_000, 1.0, 25), ("QA", 550_000, 1.0, 28)],
        mkt_hires=[4, 12],
        content=400_000, events=[9, 15, 21, 27, 33],
        office=(350_000, 800_000, 1_200_000),
        reg_extra=[],
    ),
}
ORDER = ["pessimistic", "realistic", "optimistic"]


def by_year(m, triple):
    return triple[0] if m <= 12 else (triple[1] if m <= 24 else triple[2])


def media_budget(s, m):
    if m < 6:
        return 0.0
    return by_year(m, s["media"])


def active_partners(s, m):
    if m < 9:
        return 0.0
    return min(s["partners_max"], math.floor((m - 9) / 2) + 1)


def price_index(s, m):
    idx = 1.0
    for step_m, pct in sorted(s["price_steps"].items()):
        if m >= step_m:
            idx *= 1 + pct
    return idx


def wage_index(m):
    return (1 + WAGE_INDEX_STEP) ** ((1 if m >= 13 else 0) + (1 if m >= 25 else 0))


def oncost(m):
    return 1 + (ONCOST_ASTANA_HUB if m <= ASTANA_HUB_UNTIL else ONCOST_GENERAL)


def sub_arpa(tier, s, m):
    """MRR подписки на одну организацию тарифа (с учётом годовых скидок и доп. хранилища)."""
    idx = price_index(s, m)
    per_branch = PRICE[tier] + EXTRA_DOCS_PER_BRANCH[tier] * EXTRA_DOC_PRICE[tier]
    base = BRANCHES_PER_ORG[tier] * per_branch * (1 - s["annual_share"] * ANNUAL_DISCOUNT)
    addon = STORAGE_ADDON_SHARE[tier] * STORAGE_ADDON_PRICE
    return (base + addon) * idx


def msg_cost_per_org(tier, s):
    return BRANCHES_PER_ORG[tier] * MSG_PER_BRANCH[tier] * s["msg_share"] * MSG_COST


# ---------------------------------------------------------------------------
# 3. Расчёт
# ---------------------------------------------------------------------------
def run(key):
    s = SCEN[key]
    orgs = {t: 0.0 for t in TIERS}
    cum_cash = 0.0
    rows = []
    for m in range(1, MONTHS + 1):
        pre_reg = m < s["reg_month"]
        reg_mult = s["pre_reg_mult"] if pre_reg else 1.0
        mix = s["mix_y1"] if m <= 12 else s["mix_later"]
        orgs_start = dict(orgs)
        total_start = sum(orgs_start.values())

        # --- новые клиенты по каналам ---
        n_pilot = s["pilots"] if m == 6 else 0.0
        reps = [st for st in s["rep_starts"] if st <= m]
        n_direct = 0.0
        if m >= 6:
            for st in reps:
                ramp = min((m - st + 1) / 3.0, 1.0)
                n_direct += s["rep_prod"] * ramp * reg_mult
        mb = media_budget(s, m)
        n_paid = mb / s["cac_media"] * reg_mult
        n_partner = active_partners(s, m) * s["partner_rate"] * reg_mult
        n_ref = total_start * s["ref_rate"] if m >= 7 else 0.0
        n_new = n_pilot + n_direct + n_paid + n_partner + n_ref

        # --- отток ---
        churned = 0.0
        new_by_tier = {}
        for i, t in enumerate(TIERS):
            c = s["churn"][t] + (s["pre_reg_churn_add"] if pre_reg else 0.0)
            lost = orgs_start[t] * c
            churned += lost
            new_by_tier[t] = n_new * mix[i]
            orgs[t] = orgs_start[t] - lost + new_by_tier[t]
        total_orgs = sum(orgs.values())
        branches = sum(orgs[t] * BRANCHES_PER_ORG[t] for t in TIERS)

        # --- выручка ---
        mrr_sub = sum(orgs[t] * sub_arpa(t, s, m) for t in TIERS)
        msg_cost = sum(orgs[t] * msg_cost_per_org(t, s) for t in TIERS)
        msg_rev = msg_cost * (1 + MSG_MARKUP)
        revenue = mrr_sub + msg_rev
        arpa_new = (sum(new_by_tier[t] * sub_arpa(t, s, m) for t in TIERS) / n_new) if n_new else 0.0

        oc = oncost(m)
        wi = wage_index(m)

        # --- себестоимость ---
        servers = host_base(m) + branches * HOST_PER_BRANCH
        pay_fees = revenue * PAYMENT_FEE
        n_support = max(1, math.ceil(branches / BRANCHES_PER_SUPPORT - 1e-9)) if m >= 6 else 0
        n_onb = max(1, math.ceil(n_new / NEW_PER_ONBOARDER - 1e-9)) if m >= 6 else 0
        n_csm = math.ceil(orgs["enterprise"] / ENT_PER_CSM - 1e-9) if orgs["enterprise"] > 0.05 else 0
        support = (n_support * SUPPORT_SALARY + n_onb * ONBOARD_SALARY + n_csm * CSM_SALARY) * wi * oc

        # --- разработка (вкл. REG) ---
        dev_team = [(r, sal, fte, st) for (r, sal, fte, st) in DEV_CORE + s["dev_hires"] if st <= m]
        dev_fte = sum(f for (_, _, f, _) in dev_team)
        development = sum(sal * fte for (_, sal, fte, _) in dev_team) * wi * oc
        reg_cost = 300_000 if m <= s["reg_month"] + 3 else 0.0       # внешний консультант REG
        if m == 6:
            reg_cost += 2_500_000                                       # юр. анализ ДСМ-80, документация
        if m == s["reg_month"] - 2:
            reg_cost += 4_000_000                                       # испытания, интеграция с нацсистемами
        for (rm, amt) in s["reg_extra"]:
            if m == rm:
                reg_cost += amt
        pentest = 2_000_000 if m in (5, 17, 29) else 0.0
        development_total = development + reg_cost + pentest

        # --- продажи ---
        n_reps = len(reps) if m >= 6 else 0
        head = 1 if m >= s["head_sales"] else 0
        sales_salaries = (n_reps * REP_SALARY + head * HEAD_SALES_SALARY) * wi * oc
        commissions = n_direct * arpa_new * 1.0                         # 1 x первый MRR сделки
        sales = sales_salaries + commissions

        # --- маркетинг ---
        n_mkt = len([h for h in s["mkt_hires"] if h <= m])
        content = (s["content"] * (2 if m >= 13 else 1)) if m >= 4 else 0.0
        events = 2_000_000 if m in s["events"] else 0.0
        partner_comm = n_partner * arpa_new * 2.4                       # 20 % выручки 1-го года
        referral = n_ref * arpa_new * 1.5                               # месяц рефереру + 50 % новичку
        pilot_disc = n_pilot * arpa_new * 0.5 * 6                       # пилоты: -50 % на 6 мес.
        marketing = (mb + content + events + partner_comm + referral + pilot_disc
                     + n_mkt * MKT_SALARY * wi * oc)

        # --- G&A ---
        fte_total = 1 + dev_fte + n_reps + head + n_mkt + n_support + n_onb + n_csm
        ga = (CEO_SALARY * wi * oc + 150_000 + 150_000 + by_year(m, s["office"])
              + TOOLS_PER_FTE * fte_total)

        cogs = servers + msg_cost + pay_fees + support
        gross = revenue - cogs
        opex = development_total + sales + marketing + ga
        total_cost = cogs + opex
        ebitda = revenue - total_cost
        tax = CIT_RATE * max(0.0, ebitda) if m > ASTANA_HUB_UNTIL else 0.0
        net_cf = ebitda - tax
        cum_cash += net_cf

        rows.append(dict(
            scenario=key, month=m,
            calendar=f"{START_YEAR + (m - 1) // 12}-{(m - 1) % 12 + 1:02d}",
            reg_included=int(not pre_reg),
            new_pilot=n_pilot, new_direct=n_direct, new_paid=n_paid,
            new_partner=n_partner, new_referral=n_ref, new_total=n_new,
            churned=churned, orgs_start=total_start, orgs_end=total_orgs,
            orgs_start_t=orgs_start["start"], orgs_standard=orgs["standard"],
            orgs_professional=orgs["professional"], orgs_enterprise=orgs["enterprise"],
            orgs_start_tier=orgs["start"],
            branches=branches,
            mrr_subscription=mrr_sub, msg_revenue=msg_rev, revenue=revenue,
            arpa=(revenue / total_orgs) if total_orgs else 0.0,
            arpa_sub=(mrr_sub / total_orgs) if total_orgs else 0.0,
            arpa_new=arpa_new,
            servers=servers, msg_cost=msg_cost, payment_fees=pay_fees, support=support,
            cogs=cogs, gross_profit=gross,
            development=development_total, reg_costs=reg_cost, sales=sales, marketing=marketing,
            media=mb, ga=ga, opex=opex, total_cost=total_cost,
            ebitda=ebitda, tax=tax, net_cash_flow=net_cf, cum_cash=cum_cash,
            fte=fte_total, reps=n_reps, support_fte=n_support, onboarding_fte=n_onb,
        ))
    return rows


# ---------------------------------------------------------------------------
# 4. Агрегаты и метрики
# ---------------------------------------------------------------------------
def agg(rows, months):
    sel = [r for r in rows if r["month"] in months]
    last = sel[-1]
    sumk = lambda k: sum(r[k] for r in sel)
    new = sumk("new_total")
    sm = sumk("sales") + sumk("marketing")
    rev = sumk("revenue")
    gm = (sumk("gross_profit") / rev) if rev else 0.0
    churn_rates = [r["churned"] / r["orgs_start"] for r in sel if r["orgs_start"] > 0.5]
    churn = sum(churn_rates) / len(churn_rates) if churn_rates else 0.0
    arpa = last["arpa"]
    cac = (sm / new) if new > 0.5 else None
    ltv = (arpa * gm / churn) if churn > 0 and gm > 0 else None
    return dict(
        new=new, churned=sumk("churned"), orgs=last["orgs_end"], branches=last["branches"],
        arpa=arpa, mrr=last["revenue"], arr=last["revenue"] * 12, revenue=rev,
        msg_rev=sumk("msg_revenue"),
        gm=gm, cac=cac, ltv=ltv, ltv_cac=(ltv / cac) if (ltv and cac) else None, churn=churn,
        servers=sumk("servers"), msg_cost=sumk("msg_cost"), payment_fees=sumk("payment_fees"),
        support=sumk("support"), development=sumk("development"), reg=sumk("reg_costs"),
        sales=sumk("sales"), marketing=sumk("marketing"), ga=sumk("ga"),
        total_cost=sumk("total_cost"), ebitda=sumk("ebitda"), tax=sumk("tax"),
        cum_cash=last["cum_cash"], fte=last["fte"],
    )


def breakeven(rows):
    """Первый месяц, начиная с которого EBITDA >= 0 во всех последующих месяцах модели."""
    for i, r in enumerate(rows):
        if all(x["ebitda"] >= 0 for x in rows[i:]):
            return r["month"]
    return None


def funding(rows):
    mn = min(r["cum_cash"] for r in rows)
    m_at = min(rows, key=lambda r: r["cum_cash"])["month"]
    need = max(0.0, -mn)
    rec = math.ceil(need * 1.25 / 10_000_000) * 10_000_000     # +25 % резерв, округл. до 10 млн
    return need, m_at, rec


# ---------------------------------------------------------------------------
# 5. Печать
# ---------------------------------------------------------------------------
def n0(x):
    return f"{x:,.0f}".replace(",", " ")


def mln(x, d=1):
    return f"{x / 1e6:,.{d}f}".replace(",", " ").replace(".", ",")


def k(x):
    return "—" if x is None else n0(x / 1000)


def r1(x):
    return "—" if x is None else f"{x:.1f}".replace(".", ",")


def pct(x, d=1):
    return f"{x * 100:.{d}f}".replace(".", ",") + " %"


def usd_m(x):
    return f"{x / FX / 1e6:.2f}".replace(".", ",")


def print_quarters(key, rows):
    s = SCEN[key]
    print(f"\n#### {s['name']} сценарий — квартальные показатели (клиенты и выручка)\n")
    print("| Кв. | Период | Новые | Ушли | Клиник (конец) | Филиалов | ARPA, ₸ | MRR, млн ₸ | ARR, млн ₸ "
          "| Выручка кв., млн ₸ | Вал. маржа | CAC, тыс. ₸ | LTV, тыс. ₸ | LTV/CAC | Churn, %/мес |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    for q in range(12):
        ms = range(q * 3 + 1, q * 3 + 4)
        a = agg(rows, ms)
        y = START_YEAR + q // 4
        print(f"| Q{q + 1} | {y} Q{q % 4 + 1} | {n0(a['new'])} | {n0(a['churned'])} | {n0(a['orgs'])} "
              f"| {n0(a['branches'])} | {n0(a['arpa'])} | {mln(a['mrr'], 2)} | {mln(a['arr'])} "
              f"| {mln(a['revenue'])} | {pct(a['gm'], 0) if a['revenue'] else '—'} | {k(a['cac'])} "
              f"| {k(a['ltv'])} | {r1(a['ltv_cac'])} | {pct(a['churn']) if a['churn'] else '—'} |")
    print(f"\n#### {s['name']} сценарий — квартальные расходы, EBITDA и денежный поток (млн ₸)\n")
    print("| Кв. | Серверы | Сообщения (себест.) | Платёжные комиссии | Поддержка и внедрение "
          "| Разработка (вкл. REG) | Продажи | Маркетинг | G&A | Итого расходы | Выручка | EBITDA "
          "| Налог (КПН) | Кумулятивный кэш |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    for q in range(12):
        a = agg(rows, range(q * 3 + 1, q * 3 + 4))
        print(f"| Q{q + 1} | {mln(a['servers'])} | {mln(a['msg_cost'])} | {mln(a['payment_fees'])} "
              f"| {mln(a['support'])} | {mln(a['development'])} | {mln(a['sales'])} | {mln(a['marketing'])} "
              f"| {mln(a['ga'])} | {mln(a['total_cost'])} | {mln(a['revenue'])} | {mln(a['ebitda'])} "
              f"| {mln(a['tax'])} | {mln(a['cum_cash'])} |")


def print_years(all_rows):
    print("\n### Годовая сводка по сценариям\n")
    print("| Сценарий | Год | Клиник (конец) | Филиалов | MRR конец, млн ₸ | ARR конец, млн ₸ (млн $) "
          "| Выручка, млн ₸ | Вал. маржа | Расходы, млн ₸ | EBITDA, млн ₸ | Кэш на конец, млн ₸ | FTE |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|")
    for key in ORDER:
        rows = all_rows[key]
        for y in range(3):
            a = agg(rows, range(y * 12 + 1, y * 12 + 13))
            print(f"| {SCEN[key]['name']} | {START_YEAR + y} | {n0(a['orgs'])} | {n0(a['branches'])} "
                  f"| {mln(a['mrr'], 2)} | {mln(a['arr'])} ({usd_m(a['arr'])}) | {mln(a['revenue'])} "
                  f"| {pct(a['gm'], 0)} | {mln(a['total_cost'])} | {mln(a['ebitda'])} | {mln(a['cum_cash'])} "
                  f"| {r1(a['fte'])} |")


def print_summary(all_rows):
    print("\n### Ключевые итоги\n")
    print("| Сценарий | Включение в перечень МЦС (мес.) | Безубыточность по EBITDA (мес., календарь) "
          "| Дно кэша (мес.) | Потребность в финансировании, млн ₸ (млн $) "
          "| Рекомендуемый раунд (+25 %), млн ₸ (млн $) | Клиник на мес. 36 | ARR мес. 36, млн ₸ |")
    print("|---|---|---|---|---|---|---|---|")
    for key in ORDER:
        rows = all_rows[key]
        be = breakeven(rows)
        need, m_at, rec = funding(rows)
        be_s = (f"{be} ({rows[be - 1]['calendar']})" if be else "не достигается за 36 мес.")
        print(f"| {SCEN[key]['name']} | {SCEN[key]['reg_month']} ({rows[SCEN[key]['reg_month'] - 1]['calendar']}) "
              f"| {be_s} | {m_at} | {mln(need)} ({usd_m(need)}) | {mln(rec, 0)} ({usd_m(rec)}) "
              f"| {n0(rows[-1]['orgs_end'])} | {mln(rows[-1]['revenue'] * 12)} |")


def print_channels(all_rows):
    print("\n### Новые клиники по каналам (сумма за год)\n")
    print("| Сценарий | Год | Пилоты | Прямые продажи | Платная реклама | Партнёры | Рефералы | Всего | Ушло |")
    print("|---|---|---|---|---|---|---|---|---|")
    for key in ORDER:
        rows = all_rows[key]
        for y in range(3):
            sel = [r for r in rows if y * 12 < r["month"] <= y * 12 + 12]
            sm = lambda c: sum(r[c] for r in sel)
            print(f"| {SCEN[key]['name']} | {START_YEAR + y} | {n0(sm('new_pilot'))} | {n0(sm('new_direct'))} "
                  f"| {n0(sm('new_paid'))} | {n0(sm('new_partner'))} | {n0(sm('new_referral'))} "
                  f"| {n0(sm('new_total'))} | {n0(sm('churned'))} |")


def print_unit_economics():
    """Юнит-экономика на одну организацию по тарифу, реалистичный сценарий, цены 2027 (индекс 1,0)."""
    s = SCEN["realistic"]
    print("\n### Юнит-экономика по тарифам (реалистичный сценарий, цены мес. 6–12, установившийся режим)\n")
    print("| Тариф | Филиалов на клиента | MRR подписки, ₸ | Маржа на сообщениях, ₸ | Перем. себестоимость, ₸ "
          "| Вклад, ₸/мес | Маржа вклада | Churn, %/мес | Срок жизни, мес | LTV, тыс. ₸ | CAC, тыс. ₸ "
          "| LTV/CAC | Окупаемость CAC, мес |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|---|")
    cac_assumed = {"start": 110_000, "standard": 160_000, "professional": 250_000, "enterprise": 900_000}
    for t in TIERS:
        sub = sub_arpa(t, s, 6)
        mc = msg_cost_per_org(t, s)
        mmargin = mc * MSG_MARKUP
        br = BRANCHES_PER_ORG[t]
        support_cost = br * SUPPORT_SALARY * (1 + ONCOST_ASTANA_HUB) / BRANCHES_PER_SUPPORT
        if t == "enterprise":
            support_cost += CSM_SALARY * (1 + ONCOST_ASTANA_HUB) / ENT_PER_CSM
        var = br * HOST_PER_BRANCH + (sub + mc + mmargin) * PAYMENT_FEE + support_cost
        contrib = sub + mmargin - var
        cm = contrib / (sub + mmargin)
        churn = s["churn"][t]
        life = 1 / churn
        ltv = contrib * life
        cac = cac_assumed[t]
        print(f"| {TIER_RU[t]} | {r1(br)} | {n0(sub)} | {n0(mmargin)} | {n0(var)} | {n0(contrib)} | {pct(cm, 0)} "
              f"| {pct(churn)} | {n0(life)} | {k(ltv)} | {k(cac)} | {r1(ltv / cac)} | {r1(cac / contrib)} |")


def write_csv(all_rows, path):
    keys = list(all_rows[ORDER[0]][0].keys())
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=keys)
        w.writeheader()
        for key in ORDER:
            for r in all_rows[key]:
                w.writerow({kk: (round(v, 2) if isinstance(v, float) else v) for kk, v in r.items()})


def main():
    all_rows = {key: run(key) for key in ORDER}
    here = os.path.dirname(os.path.abspath(__file__))
    write_csv(all_rows, os.path.join(here, "financial-model.csv"))
    if "--quiet" in sys.argv:
        return
    print(f"Курс: 1 USD = {FX:.0f} ₸. Себестоимость сообщения (смесь {WA_SHARE:.0%} WhatsApp utility "
          f"{WA_UTILITY_KZT:.2f} ₸ + SMS {SMS_KZT} ₸) = {MSG_COST:.2f} ₸; цена пакета = {MSG_COST * (1 + MSG_MARKUP):.2f} ₸")
    print_summary(all_rows)
    print_years(all_rows)
    print_channels(all_rows)
    print_unit_economics()
    for key in ORDER:
        print_quarters(key, all_rows[key])


if __name__ == "__main__":
    main()
