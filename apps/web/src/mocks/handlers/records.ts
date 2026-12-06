import { http, HttpResponse } from 'msw'
import { ICD10_DENTAL, type DentalChartEvent, type MedicalRecordListItem } from '@tisi/contracts'
import { getDb, newId, type MockUser } from '../db'
import { API, guard, latency } from '../http'

/** Медзаписи (мок): только то, что нужно формуле — черновик визита с диагнозами (DENT-004). */
const KEY = 'tisi:mock-records'
type Store = Record<string, MedicalRecordListItem[]>
let store: Store | null = null
const load = (): Store => (store ??= JSON.parse(localStorage.getItem(KEY) ?? '{}') as Store)
const save = () => localStorage.setItem(KEY, JSON.stringify(load()))
// Локальная дата браузера (в бэкенде — часовой пояс филиала).
const today = () => new Date().toLocaleDateString('sv-SE')

function patientRef(pid: string) {
  const p = getDb().patients.find((x) => x.id === pid)
  return { id: pid, full_name: p ? [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ') : '—' }
}
function doctorRef(user: MockUser) {
  const e = getDb().employees.find((x) => x.id === user.employee_id)
  return { id: user.id, name: e ? `${e.last_name} ${e.first_name[0]}.` : `${user.last_name} ${user.first_name[0]}.` }
}

export function seedSignedRecords(pid: string, events: DentalChartEvent[]) {
  const s = load()
  if (s[pid]) return
  const diag = events.filter((e) => e.diagnosis_code && !e.voided)
  const past = events.filter((e) => e.event_type !== 'import' || e.state === 'completed').at(-1)
  s[pid] = past ? [{
    id: newId(), patient: patientRef(pid), doctor: { id: past.created_by.id, name: past.created_by.name }, appointment_id: null, record_type: 'visit',
    visit_date: past.observed_at.slice(0, 10), status: 'signed', locked: true, signed_at: past.observed_at, attachments_count: 0, version: 1,
    diagnoses: diag.filter((e) => e.observed_at <= past.observed_at).map((e) => ({ id: newId(), tooth: e.tooth, surfaces: e.surfaces, icd10_code: e.diagnosis_code!, text: ICD10_DENTAL[e.diagnosis_code!] ?? e.diagnosis_code!, kind: 'final', dental_chart_event_id: e.id })),
  }] : []
  save()
}

/** Добавляет диагнозы в черновик сегодняшней записи врача (создаёт черновик при необходимости). */
export function addDiagnoses(pid: string, user: MockUser, events: DentalChartEvent[]) {
  if (!events.length) return []
  const s = load(); const list = (s[pid] ??= [])
  const doctor = doctorRef(user)
  let rec = list.find((r) => r.status === 'draft' && r.visit_date === today() && r.doctor.id === doctor.id)
  if (!rec) {
    rec = { id: newId(), patient: patientRef(pid), doctor, appointment_id: events[0]!.appointment_id, record_type: 'visit', visit_date: today(), status: 'draft', locked: false, signed_at: null, diagnoses: [], attachments_count: 0, version: 1 }
    list.unshift(rec)
  }
  const out = events.map((e) => {
    const d = { id: newId(), tooth: e.tooth, surfaces: e.surfaces, icd10_code: e.diagnosis_code!, text: ICD10_DENTAL[e.diagnosis_code!] ?? e.diagnosis_code!, kind: e.diagnosis_kind ?? 'preliminary', dental_chart_event_id: e.id }
    rec!.diagnoses.push(d)
    return { id: d.id, medical_record_id: rec!.id, icd10_code: d.icd10_code, tooth: e.tooth, event_id: e.id }
  })
  rec.version++
  save()
  return out
}

/** Аннулирование отметки убирает её диагноз только из черновика; подписанная запись не меняется (исправление — через amend). */
export function removeDiagnosisByEvent(pid: string, eventId: string) {
  const rec = load()[pid]?.find((r) => r.status === 'draft' && r.diagnoses.some((d) => d.dental_chart_event_id === eventId))
  if (!rec) return
  rec.diagnoses = rec.diagnoses.filter((d) => d.dental_chart_event_id !== eventId); rec.version++
  save()
}

export function resetRecords() { store = null; localStorage.removeItem(KEY) }

export const recordHandlers = [
  http.get(`${API}/medical-records`, async ({ request }) => {
    await latency()
    const g = guard(request, 'medical.record.read'); if (g instanceof Response) return g
    const pid = new URL(request.url).searchParams.get('patient_id') ?? ''
    const data = [...(load()[pid] ?? [])].sort((a, b) => b.visit_date.localeCompare(a.visit_date))
    return HttpResponse.json({ data, next_cursor: null })
  }),
  http.post(`${API}/medical-records/:id/sign`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'medical.record.sign'); if (g instanceof Response) return g
    const rec = Object.values(load()).flat().find((r) => r.id === params.id)
    if (!rec) return HttpResponse.json(null, { status: 404 })
    rec.status = 'signed'; rec.locked = true; rec.signed_at = new Date().toISOString(); rec.version++
    for (const d of rec.diagnoses) d.kind = 'final'
    save()
    return HttpResponse.json(rec)
  }),
]
