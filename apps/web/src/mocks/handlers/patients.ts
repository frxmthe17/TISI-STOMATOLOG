import { http, HttpResponse } from 'msw'
import { isValidIin, type PatientCreateRequest } from '@tisi/contracts'
import { getDb, newId, persist, type PatientRow } from '../db'
import { API, guard, latency, paginate, problem } from '../http'
import { toPatient, toPatientListItem } from '../mappers'

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е')
const digits = (s: string) => s.replace(/\D/g, '')

function matches(p: PatientRow, q: string): boolean {
  const d = digits(q)
  if (d.length === 12 && p.iin === d) return true
  if (d.length >= 4 && p.phone_primary && digits(p.phone_primary).includes(d.replace(/^8/, '7'))) return true
  if (d.length >= 1 && d.length <= 6 && p.card_number === d) return true
  const words = norm(q).split(/\s+/).filter(Boolean)
  const name = norm(`${p.last_name} ${p.first_name} ${p.middle_name ?? ''}`)
  return words.length > 0 && words.every((w) => name.split(' ').some((part) => part.startsWith(w)))
}

/** Упрощённый скоринг дублей (PAT-014): телефон, ФИО, дата рождения. */
function duplicateCandidates(body: PatientCreateRequest) {
  return getDb().patients
    .filter((p) => !p.archived_at)
    .map((p) => {
      const reasons: string[] = []
      let score = 0
      if (body.phone && p.phone_primary === body.phone) { score += 50; reasons.push('phone') }
      if (norm(p.last_name) === norm(body.last_name) && norm(p.first_name) === norm(body.first_name)) { score += 30; reasons.push('name_exact') }
      if (body.birth_date && p.birth_date === body.birth_date) { score += 20; reasons.push('birth_date') }
      return { p, score, reasons }
    })
    .filter((x) => x.score >= 50)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map(({ p, score, reasons }) => ({
      patient_id: p.id, display_name: `${p.last_name} ${p.first_name[0]}.${p.middle_name ? ` ${p.middle_name[0]}.` : ''}`, birth_date: p.birth_date,
      phone_masked: p.phone_primary ? `${p.phone_primary.slice(0, 5)} *** ** ${p.phone_primary.slice(-2)}` : null,
      score, level: score >= 80 ? ('likely' as const) : ('possible' as const), reasons,
    }))
}

function validate(body: Partial<PatientCreateRequest>) {
  const errors: { field: string; code: string; message: string }[] = []
  if (!body.last_name?.trim()) errors.push({ field: 'last_name', code: 'required', message: 'Укажите фамилию' })
  if (!body.first_name?.trim()) errors.push({ field: 'first_name', code: 'required', message: 'Укажите имя' })
  if (body.phone && !/^\+[1-9]\d{7,14}$/.test(body.phone)) errors.push({ field: 'phone', code: 'invalid_phone', message: 'Неверный номер' })
  if (body.birth_date && (Date.parse(body.birth_date) > Date.now() || body.birth_date < '1900-01-01')) errors.push({ field: 'birth_date', code: 'invalid_date', message: 'Неверная дата' })
  return errors
}

export const patientHandlers = [
  http.get(`${API}/patients`, async ({ request }) => {
    await latency()
    const g = guard(request, 'patients.patient.read'); if (g instanceof Response) return g
    const url = new URL(request.url)
    const q = url.searchParams.get('q')?.trim()
    const doctorId = url.searchParams.get('primary_doctor_id')
    const hasDebt = url.searchParams.get('has_debt') === 'true'
    const withArchived = url.searchParams.get('archived') === 'true'
    let list = getDb().patients.filter((p) => (withArchived ? !!p.archived_at : !p.archived_at))
    // Врач со scope own видит только своих пациентов (user-roles ⁵).
    if (g.perms['patients.patient.read'] === 'own') {
      const empId = g.user.employee_id
      const seen = new Set(getDb().appointments.filter((a) => a.doctor_id === empId).map((a) => a.patient_id))
      list = list.filter((p) => p.primary_doctor_id === empId || seen.has(p.id))
    }
    if (q) list = list.filter((p) => matches(p, q))
    if (doctorId) list = list.filter((p) => p.primary_doctor_id === doctorId)
    if (hasDebt) list = list.filter((p) => Number(p.balance) > 0)
    list = [...list].sort((a, b) => a.last_name.localeCompare(b.last_name, 'ru') || a.first_name.localeCompare(b.first_name, 'ru'))
    const withBalance = !!g.perms['finance.invoice.read']
    const page = paginate(list, url)
    return HttpResponse.json({ ...page, data: page.data.map((p) => toPatientListItem(p, withBalance)) })
  }),

  http.get(`${API}/patients/:id`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'patients.patient.read'); if (g instanceof Response) return g
    const p = getDb().patients.find((x) => x.id === params.id)
    if (!p) return problem(404, 'NOT_FOUND', 'Пациент не найден')
    return HttpResponse.json(toPatient(p, !!g.perms['finance.invoice.read']))
  }),

  http.post(`${API}/patients/duplicates/check`, async ({ request }) => {
    await latency()
    const g = guard(request, 'patients.patient.create'); if (g instanceof Response) return g
    const body = (await request.json()) as PatientCreateRequest
    return HttpResponse.json({ candidates: duplicateCandidates(body) })
  }),

  http.post(`${API}/patients`, async ({ request }) => {
    await latency()
    const g = guard(request, 'patients.patient.create'); if (g instanceof Response) return g
    const body = (await request.json()) as PatientCreateRequest
    const errors = validate(body)
    if (errors.length) return problem(422, 'VALIDATION_ERROR', 'Проверьте поля', { errors })
    const db = getDb()
    if (body.iin) {
      if (!isValidIin(body.iin)) return problem(422, 'VALIDATION_ERROR', 'Неверный ИИН', { errors: [{ field: 'iin', code: 'IIN_INVALID', message: 'ИИН не прошёл проверку контрольной суммы' }] })
      const dup = db.patients.find((p) => p.iin === body.iin && !p.archived_at)
      if (dup) return problem(409, 'PATIENT_IIN_DUPLICATE', 'Пациент с таким ИИН уже есть', { details: { patient_id: dup.id } })
    }
    if (!body.confirm_not_duplicate) {
      const candidates = duplicateCandidates(body)
      if (candidates.length) return problem(422, 'BUSINESS_RULE_VIOLATION', 'Похоже, такой пациент уже есть', { details: { rule: 'DUPLICATE_SUSPECTED', candidates } })
    }
    const now = new Date().toISOString()
    const maxCard = Math.max(1000, ...db.patients.map((p) => Number(p.card_number) || 0))
    const row: PatientRow = {
      id: newId(), card_number: String(maxCard + 1), last_name: body.last_name.trim(), first_name: body.first_name.trim(), middle_name: body.middle_name?.trim() || null,
      birth_date: body.birth_date ?? null, sex: body.sex ?? null, iin: body.iin ?? null, phone_primary: body.phone ?? null, email: body.email ?? null, address: body.address ?? null,
      preferred_locale: body.preferred_locale ?? 'ru', preferred_channel: body.preferred_channel ?? 'whatsapp', primary_doctor_id: body.primary_doctor_id ?? null,
      home_branch_id: db.branches[0]!.id, alerts: [], notes: body.notes ?? null, balance: '0.00', created_at: now, updated_at: now, archived_at: null, version: 1,
    }
    db.patients.push(row); persist()
    return HttpResponse.json(toPatient(row, !!g.perms['finance.invoice.read']), { status: 201 })
  }),

  http.patch(`${API}/patients/:id`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'patients.patient.update'); if (g instanceof Response) return g
    const db = getDb()
    const p = db.patients.find((x) => x.id === params.id)
    if (!p) return problem(404, 'NOT_FOUND', 'Пациент не найден')
    const ifMatch = request.headers.get('If-Match')
    if (ifMatch && Number(ifMatch.replace(/"/g, '')) !== p.version) {
      return problem(409, 'VERSION_CONFLICT', 'Карточку уже изменили', { details: { current: toPatient(p, !!g.perms['finance.invoice.read']) } })
    }
    const body = (await request.json()) as Partial<PatientCreateRequest>
    const errors = validate({ last_name: p.last_name, first_name: p.first_name, ...body })
    if (errors.length) return problem(422, 'VALIDATION_ERROR', 'Проверьте поля', { errors })
    const { phone, ...rest } = body
    Object.assign(p, rest, phone !== undefined ? { phone_primary: phone } : {}, { version: p.version + 1, updated_at: new Date().toISOString() })
    persist()
    return HttpResponse.json(toPatient(p, !!g.perms['finance.invoice.read']))
  }),

]
