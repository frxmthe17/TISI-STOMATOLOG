import { http, HttpResponse } from 'msw'
import {
  ALL_TEETH, CONDITION_BY_CODE, LOWER_PERMANENT, TOOTH_CONDITIONS, UPPER_PERMANENT, dentitionForAge, isPrimary, isUpper, rootsFor, surfacesFor,
  type ChartConditionRef, type DentalChartEvent, type DentalChartEventsRequest, type RootCode, type Surface, type ToothState,
} from '@tisi/contracts'
import { addDiagnoses, removeDiagnosisByEvent, seedSignedRecords } from './records'
import { hasFiles } from './files'
import { getDb, newId } from '../db'
import { API, guard, latency, problem } from '../http'

/**
 * Зубная формула в моке (api/03 §2). Журнал событий хранится отдельно от основной мок-базы:
 * `tisi:mock-chart` = { [patientId]: DentalChartEvent[] }. Формула — проекция журнала (D-007).
 */
const KEY = 'tisi:mock-chart'
let store: Record<string, DentalChartEvent[]> | null = null
const load = () => (store ??= JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, DentalChartEvent[]>)
const save = () => localStorage.setItem(KEY, JSON.stringify(store))
const UNDO_SECONDS = 10

function hash(s: string) { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0 }
function rng(seed: number) { return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }

/** Детерминированная «история рта» для пациента: прошлые пломбы, кариес, коронки, удалённые, импланты, план. */
function seedFor(patientId: string): DentalChartEvent[] {
  const r = rng(hash(patientId)), db = getDb()
  const p = db.patients.find((x) => x.id === patientId)
  const doc = db.employees.find((e) => e.id === p?.primary_doctor_id) ?? db.employees[0]!
  const by = { id: doc.id, name: `${doc.last_name} ${doc.first_name[0]}.`, role: 'doctor' }
  const age = p?.birth_date ? new Date().getFullYear() - Number(p.birth_date.slice(0, 4)) : 35
  const out: DentalChartEvent[] = []
  const used = new Set<number>()
  const posterior = [...UPPER_PERMANENT, ...LOWER_PERMANENT].filter((t) => t % 10 >= 4 && t % 10 <= 7)
  const take = (list: readonly number[]) => { const free = list.filter((t) => !used.has(t)); const t = free[Math.floor(r() * free.length)]!; used.add(t); return t }
  const when = (daysAgo: number) => new Date(Date.now() - daysAgo * 86400000).toISOString()
  const ev = (tooth: number, code: string, state: DentalChartEvent['state'], surfaces: Surface[] | null, root: RootCode | null, daysAgo: number, type: DentalChartEvent['event_type'] = 'import'): DentalChartEvent => {
    const e: DentalChartEvent = {
      id: newId(), batch_id: 'seed', tooth, surfaces, root, dentition: 'permanent', condition_code: code, condition_title: CONDITION_BY_CODE[code]!.title.ru,
      state, event_type: type, observed_at: when(daysAgo), created_at: when(daysAgo), appointment_id: null, diagnosis_code: null, supersedes_event_id: null,
      note: null, created_by: by, needs_confirmation: false, voided: false, voided_by_event_id: null, void_reason: null,
    }
    out.push(e); return e
  }
  const surf = (t: number): Surface[] => { const s = surfacesFor(t); const opts: Surface[][] = [[s[2]!], [s[0]!, s[2]!], [s[2]!, s[1]!], [s[0]!, s[2]!, s[1]!]]; return opts[Math.floor(r() * opts.length)]! }
  if (age < 13) {
    // Ребёнок: молочные моляры с пломбами/кариесом, часть постоянных ещё не прорезалась.
    const prim = [54, 55, 64, 65, 74, 75, 84, 85]
    for (let i = 0; i < 2; i++) { const t = take(prim); ev(t, 'filling', 'completed', [surfacesFor(t)[2]!], null, 300 + Math.floor(r() * 300)) }
    const c1 = take(prim); const cc = ev(c1, 'caries', 'existing', [surfacesFor(c1)[2]!, surfacesFor(c1)[0]!], null, 14, 'diagnosis'); cc.diagnosis_code = 'K02.1'
    ev(c1, 'filling', 'planned', cc.surfaces, null, 13, 'plan')
    if (age < 11) for (const t of [15, 25, 35, 45, 13, 23, 33, 43]) { used.add(t); ev(t, 'unerupted', 'existing', null, null, 400) }
    for (const t of [17, 27, 37, 47, 18, 28, 38, 48]) { used.add(t); ev(t, 'unerupted', 'existing', null, null, 400) }
    if (age >= 7) { const t = take([51, 61, 71, 81]); ev(t, 'extracted', 'existing', null, null, 200) }
    return out.sort((a, b) => a.observed_at.localeCompare(b.observed_at))
  }
  // Мост у части взрослых: удалён 46 (или 36), опоры 45 и 47.
  if (age > 40 && r() < 0.3) {
    const [a, p, b] = r() < 0.5 ? [45, 46, 47] : [35, 36, 37]
    used.add(a); used.add(p); used.add(b)
    ev(p, 'extracted', 'existing', null, null, 1400)
    const cid = newId()
    for (const [tooth, role] of [[a, 'abutment'], [p, 'pontic'], [b, 'abutment']] as const) {
      const e = ev(tooth, role === 'abutment' ? 'bridge_abutment' : 'bridge_pontic', 'completed', null, null, 1300); e.construction_id = cid; e.construction_role = role
    }
  }
  const n = Math.min(12, Math.round(age / 8 + r() * 4))
  for (let i = 0; i < n; i++) { const t = take(posterior); ev(t, 'filling', r() < 0.6 ? 'existing' : 'completed', surf(t), null, 200 + Math.floor(r() * 900)) }
  if (age > 25 && r() < 0.5) for (const t of [18, 28, 38, 48]) if (r() < 0.5) { used.add(t); ev(t, r() < 0.7 ? 'extracted' : 'missing_congenital', 'existing', null, null, 1500) }
  if (age > 30 && r() < 0.55) { const t = take(posterior); ev(t, 'root_canal_filled', 'completed', null, null, 700); ev(t, 'crown', 'completed', null, null, 680) }
  if (age > 35 && r() < 0.35) { const t = take([36, 46, 26, 16]); ev(t, 'extracted', 'existing', null, null, 1200); ev(t, 'implant', 'completed', null, null, 400); ev(t, 'implant_crown', 'completed', null, null, 300) }
  const cariesN = 1 + Math.floor(r() * 3)
  for (let i = 0; i < cariesN; i++) {
    const t = take(posterior), s = surf(t)
    const c = ev(t, 'caries', 'existing', s, null, 10 + Math.floor(r() * 60), 'diagnosis'); c.diagnosis_code = 'K02.1'
    if (r() < 0.6) { const pl = ev(t, 'filling', 'planned', s, null, 9, 'plan'); void pl }
  }
  if (r() < 0.25) { const t = take(posterior); ev(t, 'periodontitis_apical', 'existing', null, rootsFor(t)[0] ?? null, 20, 'diagnosis') }
  if (r() < 0.3) { const t = take([11, 21, 12, 22]); ev(t, 'veneer', 'planned', null, null, 5, 'plan') }
  return out.sort((a, b) => a.observed_at.localeCompare(b.observed_at))
}

function eventsOf(patientId: string): DentalChartEvent[] {
  const s = load()
  if (!s[patientId]) { s[patientId] = seedFor(patientId); save(); seedSignedRecords(patientId, s[patientId]!) }
  return s[patientId]!
}

const ref = (e: DentalChartEvent): ChartConditionRef => ({ code: e.condition_code, state: e.state, event_id: e.id, observed_at: e.observed_at, needs_confirmation: e.needs_confirmation })

/** Проекция журнала на момент `at` (api/03 §2.1): без аннулированных, замещённых и `resolved`. */
export function project(events: DentalChartEvent[], at: string | null, patientId = ''): ToothState[] {
  const live = events.filter((e) => e.event_type !== 'correction' && !e.voided && (!at || e.observed_at <= at))
  const superseded = new Set(live.filter((e) => e.supersedes_event_id).map((e) => e.supersedes_event_id!))
  const active = live.filter((e) => !superseded.has(e.id) && e.state !== 'resolved')
  return ALL_TEETH.map((tooth) => {
    const mine = active.filter((e) => e.tooth === tooth)
    const ce = [...mine].reverse().find((e) => e.construction_id)
    const done = mine.filter((e) => e.state !== 'planned')
    const missing = done.some((e) => CONDITION_BY_CODE[e.condition_code]?.category === 'missing')
    const surface_conditions: ToothState['surface_conditions'] = {}
    const root_conditions: ToothState['root_conditions'] = {}
    for (const e of done) {
      const c = CONDITION_BY_CODE[e.condition_code]
      if (c?.applies_to === 'surface') for (const s of e.surfaces ?? []) (surface_conditions[s] ??= []).push(ref(e))
      if (c?.applies_to === 'root') (root_conditions[e.root ?? 'all'] ??= []).push(ref(e))
    }
    const construction = ce ? {
      id: ce.construction_id!, type: 'bridge' as const, role: ce.construction_role ?? 'abutment', state: ce.state,
      teeth: [...new Set(active.filter((x) => x.construction_id === ce.construction_id).map((x) => x.tooth))],
    } : null
    return {
      tooth, dentition: isPrimary(tooth) ? 'primary' : 'permanent', is_present: !missing, construction,
      whole_conditions: done.filter((e) => CONDITION_BY_CODE[e.condition_code]?.applies_to === 'tooth').map(ref),
      surface_conditions, root_conditions,
      planned: mine.filter((e) => e.state === 'planned').map((e) => ({ code: e.condition_code, surfaces: e.surfaces, root: e.root, event_id: e.id })),
      has_files: patientId ? hasFiles(patientId, tooth) : false,
      needs_confirmation: mine.some((e) => e.needs_confirmation),
      last_event_at: mine.at(-1)?.observed_at ?? null,
    }
  })
}

function patientOr404(id: string) { return getDb().patients.find((p) => p.id === id) }
const ALLOWED_ON_MISSING = new Set(['implant', 'implant_crown', 'watch', 'unerupted', 'extracted', 'missing_congenital', 'bridge_pontic'])

export const dentalHandlers = [
  http.get(`${API}/tooth-conditions`, async ({ request }) => {
    const g = guard(request); if (g instanceof Response) return g
    return HttpResponse.json({ catalog_version: '2026.12.pilot', data: TOOTH_CONDITIONS })
  }),

  http.get(`${API}/patients/:id/dental-chart`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'dental.chart.read'); if (g instanceof Response) return g
    const p = patientOr404(String(params.id)); if (!p) return problem(404, 'NOT_FOUND', 'Пациент не найден')
    const at = new URL(request.url).searchParams.get('at')
    if (at && at > new Date().toISOString()) return problem(422, 'VALIDATION_ERROR', 'Дата в будущем', { errors: [{ field: 'at', code: 'at_in_future', message: 'Дата в будущем' }] })
    const events = eventsOf(p.id)
    const teeth = project(events, at, p.id)
    const age = p.birth_date ? new Date().getFullYear() - Number(p.birth_date.slice(0, 4)) : null
    return HttpResponse.json({
      patient_id: p.id, at, dentition_view: dentitionForAge(age), age_years: age, chart_version: events.at(-1)?.id ?? 'empty', teeth,
      summary: { present: teeth.filter((t) => t.is_present && !isPrimary(t.tooth)).length, missing: teeth.filter((t) => !t.is_present && !isPrimary(t.tooth)).length, planned_items: teeth.reduce((s, t) => s + t.planned.length, 0), needs_confirmation: 0 },
    })
  }),

  http.get(`${API}/patients/:id/dental-chart/events`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'dental.chart.read'); if (g instanceof Response) return g
    const teethQ = new URL(request.url).searchParams.get('tooth')
    const filter = teethQ ? new Set(teethQ.split(',').map(Number)) : null
    const data = eventsOf(String(params.id)).filter((e) => !filter || filter.has(e.tooth)).sort((a, b) => b.observed_at.localeCompare(a.observed_at) || b.created_at.localeCompare(a.created_at))
    return HttpResponse.json({ data, page: { next_cursor: null, has_more: false, limit: data.length } })
  }),

  http.post(`${API}/patients/:id/dental-chart/events`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'dental.chart.write'); if (g instanceof Response) return g
    const p = patientOr404(String(params.id)); if (!p) return problem(404, 'NOT_FOUND', 'Пациент не найден')
    const body = (await request.json()) as DentalChartEventsRequest
    if (!body.events?.length || body.events.length > 200) return problem(422, 'VALIDATION_ERROR', 'Пустой или слишком большой пакет', { errors: [{ field: 'events', code: 'batch_too_large', message: '1–200 событий' }] })
    const events = eventsOf(p.id)
    const current = new Map(project(events, null, p.id).map((t) => [t.tooth, t]))
    const errors: { field: string; code: string; message: string }[] = []
    body.events.forEach((e, i) => {
      const c = CONDITION_BY_CODE[e.condition_code]
      if (!current.has(e.tooth)) errors.push({ field: `events[${i}].tooth`, code: 'invalid_tooth', message: 'Неверный номер зуба' })
      else if (!c) errors.push({ field: `events[${i}].condition_code`, code: 'unknown_condition', message: 'Неизвестное состояние' })
      else if (c.applies_to === 'surface' && (!e.surfaces?.length || e.surfaces.some((s) => !surfacesFor(e.tooth).includes(s)))) errors.push({ field: `events[${i}].surfaces`, code: e.surfaces?.length ? 'surface_not_applicable' : 'condition_scope_mismatch', message: 'Поверхности не подходят зубу' })
      else if (c.applies_to !== 'surface' && e.surfaces?.length) errors.push({ field: `events[${i}].surfaces`, code: 'condition_scope_mismatch', message: 'Для этого состояния поверхности не указываются' })
      else if (e.root && !rootsFor(e.tooth).includes(e.root)) errors.push({ field: `events[${i}].root`, code: 'invalid_root', message: 'У зуба нет такого корня' })
    })
    if (errors.length) return problem(422, 'VALIDATION_ERROR', 'Проверьте отметки', { errors })
    // Мост (DENT-007): ≥ 2 опор, ≥ 1 промежуточной, одна челюсть, без разрывов по дуге.
    let constructionId: string | null = null
    if (body.construction) {
      const teeth = body.construction.teeth
      const roles = body.events.filter((e) => e.construction_role)
      const order = [...UPPER_PERMANENT, ...LOWER_PERMANENT] as number[]
      const idx = teeth.map((t) => order.indexOf(t)).sort((a, b) => a - b)
      const reason = roles.filter((e) => e.construction_role === 'abutment').length < 2 ? 'abutments' : !roles.some((e) => e.construction_role === 'pontic') ? 'no_pontic'
        : new Set(teeth.map(isUpper)).size > 1 ? 'different_jaws' : idx.some((v, i) => i > 0 && v !== idx[i - 1]! + 1) ? 'gap' : null
      if (reason) return problem(422, 'BUSINESS_RULE_VIOLATION', 'Мост собран неверно', { details: { rule: 'CONSTRUCTION_INVALID', reason } })
      constructionId = newId()
    }
    const blocked = body.events.find((e) => e.state !== 'resolved' && !current.get(e.tooth)!.is_present && !ALLOWED_ON_MISSING.has(e.condition_code))
    if (blocked) return problem(422, 'BUSINESS_RULE_VIOLATION', `Зуб ${blocked.tooth} отсутствует: на нём можно отметить только имплант, коронку на импланте или наблюдение`, { details: { rule: 'TOOTH_NOT_PRESENT', tooth: blocked.tooth } })

    const batch_id = newId(), now = new Date().toISOString()
    const member = getDb().employees.find((e) => e.id === g.user.employee_id)
    const created = body.events.map((e) => {
      const row: DentalChartEvent = {
        id: newId(), batch_id, tooth: e.tooth, surfaces: e.surfaces ?? null, root: e.root ?? null, dentition: isPrimary(e.tooth) ? 'primary' : 'permanent',
        construction_id: e.construction_role ? constructionId : null, construction_role: e.construction_role ?? null, diagnosis_kind: e.diagnosis_kind ?? (e.diagnosis_code ? 'preliminary' : null),
        condition_code: e.condition_code, condition_title: CONDITION_BY_CODE[e.condition_code]!.title.ru, state: e.state, event_type: e.event_type,
        observed_at: body.observed_at ?? now, created_at: now, appointment_id: body.appointment_id ?? null, diagnosis_code: e.diagnosis_code ?? null,
        supersedes_event_id: e.supersedes_event_id ?? null, note: e.note ?? null,
        created_by: { id: g.user.id, name: member ? `${member.last_name} ${member.first_name[0]}.` : `${g.user.last_name} ${g.user.first_name[0]}.`, role: g.user.roles.includes('doctor') ? 'doctor' : g.user.roles[0]! },
        needs_confirmation: false, voided: false, voided_by_event_id: null, void_reason: null,
      }
      events.push(row)
      return { client_event_id: e.client_event_id, id: row, cid: e.client_event_id }
    })
    // Диагноз с формулы → строка диагноза в черновике медзаписи визита (DENT-004).
    const diagnoses_created = addDiagnoses(p.id, g.user, created.map((c) => c.id).filter((e) => e.diagnosis_code && e.state !== 'resolved'))
    for (const d of diagnoses_created) { const ev = created.find((c) => c.id.id === d.event_id)!.id; ev.medical_record_id = d.medical_record_id }
    save()
    const touched = new Set(body.events.map((e) => e.tooth))
    return HttpResponse.json({
      batch_id, events: created.map((c) => ({ client_event_id: c.cid, id: c.id.id })), teeth: project(events, null, p.id).filter((t) => touched.has(t.tooth)),
      undo_until: new Date(Date.now() + UNDO_SECONDS * 1000).toISOString(), chart_version: created.at(-1)!.id.id,
      construction_id: constructionId, diagnoses_created: diagnoses_created.map(({ event_id: _e, ...d }) => d),
    }, { status: 201 })
  }),

  http.post(`${API}/dental-chart/events/:id/void`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'dental.chart.correct'); if (g instanceof Response) return g
    const body = (await request.json()) as { reason_code: string; reason_text?: string }
    if (body.reason_code === 'other' && (body.reason_text ?? '').trim().length < 5) return problem(422, 'VALIDATION_ERROR', 'Опишите причину', { errors: [{ field: 'reason_text', code: 'required', message: 'Не менее 5 символов' }] })
    for (const [pid, list] of Object.entries(load())) {
      const e = list.find((x) => x.id === params.id)
      if (!e) continue
      if (e.voided) return problem(409, 'STATE_CONFLICT', 'Отметка уже аннулирована', { details: { rule: 'EVENT_ALREADY_VOIDED' } })
      const corr: DentalChartEvent = { ...e, id: newId(), batch_id: newId(), event_type: 'correction', created_at: new Date().toISOString(), observed_at: new Date().toISOString(), voided: false, void_reason: body.reason_text || body.reason_code, created_by: { id: g.user.id, name: `${g.user.last_name} ${g.user.first_name[0]}.`, role: g.user.roles[0]! } }
      e.voided = true; e.voided_by_event_id = corr.id; e.void_reason = body.reason_text || body.reason_code
      // Мост аннулируется целиком (scope=construction), диагноз уходит из черновика медзаписи.
      if (e.construction_id) for (const dep of list.filter((x) => x.construction_id === e.construction_id && x.id !== e.id && !x.voided)) { dep.voided = true; dep.voided_by_event_id = corr.id; dep.void_reason = e.void_reason }
      removeDiagnosisByEvent(pid, e.id)
      // Автоматическое «вылечено» из того же пакета (реставрация закрыла патологию) теряет основание — аннулируем вместе.
      for (const dep of list.filter((x) => x.batch_id === e.batch_id && x.id !== e.id && x.state === 'resolved' && !x.voided)) { dep.voided = true; dep.voided_by_event_id = corr.id; dep.void_reason = e.void_reason }
      list.push(corr); save()
      return HttpResponse.json({ correction_event_ids: [corr.id], voided_event_ids: [e.id], teeth: project(eventsOf(pid), null, pid).filter((t) => t.tooth === e.tooth), plan_items_cancelled: [] })
    }
    return problem(404, 'NOT_FOUND', 'Отметка не найдена')
  }),

  http.post(`${API}/dental-chart/events/batches/:batchId/undo`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'dental.chart.write'); if (g instanceof Response) return g
    for (const [pid, list] of Object.entries(load())) {
      const batch = list.filter((x) => x.batch_id === params.batchId && x.event_type !== 'correction')
      if (!batch.length) continue
      if (Date.now() - Date.parse(batch[0]!.created_at) > (UNDO_SECONDS + 5) * 1000) return problem(422, 'UNDO_WINDOW_EXPIRED', 'Время на отмену истекло — аннулируйте отметку с причиной')
      for (const e of batch) { e.voided = true; e.void_reason = 'Отменено автором'; removeDiagnosisByEvent(pid, e.id) }
      save()
      const touched = new Set(batch.map((e) => e.tooth))
      return HttpResponse.json({ voided_event_ids: batch.map((e) => e.id), teeth: project(eventsOf(pid), null, pid).filter((t) => touched.has(t.tooth)) })
    }
    return problem(404, 'NOT_FOUND', 'Пакет не найден')
  }),
]
