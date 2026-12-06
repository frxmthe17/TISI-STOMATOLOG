import type { Appointment, CalendarAppointment, Patient, PatientListItem } from '@tisi/contracts'
import Big from 'big.js'
import { getDb, type AppointmentRow, type PatientRow } from './db'

export function age(birth: string | null): number | null {
  if (!birth) return null
  const b = new Date(birth + 'T00:00:00'); const now = new Date()
  let a = now.getFullYear() - b.getFullYear()
  if (now.getMonth() < b.getMonth() || (now.getMonth() === b.getMonth() && now.getDate() < b.getDate())) a--
  return a
}
const fio = (p: { last_name: string; first_name: string; middle_name: string | null }) => [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ')
const shortFio = (p: { last_name: string; first_name: string; middle_name: string | null }) => `${p.last_name} ${p.first_name[0]}.${p.middle_name ? ` ${p.middle_name[0]}.` : ''}`

export function doctorRef(id: string | null) {
  const e = id ? getDb().employees.find((x) => x.id === id) : null
  return e ? { id: e.id, display_name: shortFio(e), color: e.color } : null
}

function visitDates(patientId: string) {
  const now = Date.now()
  let last: string | null = null, next: string | null = null
  for (const a of getDb().appointments) {
    if (a.patient_id !== patientId) continue
    const t = Date.parse(a.start)
    if (a.status === 'completed' && t < now && (!last || t > Date.parse(last))) last = a.start
    if (['scheduled', 'confirmed'].includes(a.status) && t > now && (!next || t < Date.parse(next))) next = a.start
  }
  return { last, next }
}

const maskIin = (iin: string | null) => (iin ? `${iin.slice(0, 6)}******` : null)

export function toPatient(p: PatientRow, withBalance: boolean): Patient {
  const d = visitDates(p.id)
  return {
    id: p.id, version: p.version, card_number: p.card_number,
    last_name: p.last_name, first_name: p.first_name, middle_name: p.middle_name,
    birth_date: p.birth_date, age: age(p.birth_date), sex: p.sex,
    iin_masked: maskIin(p.iin), has_iin: !!p.iin,
    phone_primary: p.phone_primary, email: p.email, address: p.address,
    preferred_locale: p.preferred_locale, preferred_channel: p.preferred_channel,
    primary_doctor: doctorRef(p.primary_doctor_id), home_branch_id: p.home_branch_id, photo_url: null,
    has_medical_alerts: p.alerts.length > 0, alerts: p.alerts, notes: p.notes, tags: [],
    ...(withBalance ? { balance: { amount: p.balance, currency: 'KZT' as const } } : {}),
    last_visit_at: d.last, next_appointment_at: d.next,
    archived_at: p.archived_at, merged_into_patient_id: null, created_at: p.created_at, updated_at: p.updated_at,
  }
}

export function toPatientListItem(p: PatientRow, withBalance: boolean): PatientListItem {
  const d = visitDates(p.id)
  return {
    id: p.id, card_number: p.card_number, display_name: fio(p), age: age(p.birth_date), phone_primary: p.phone_primary,
    last_visit_at: d.last, next_appointment_at: d.next, primary_doctor: doctorRef(p.primary_doctor_id),
    ...(withBalance ? { balance: { amount: p.balance, currency: 'KZT' as const } } : {}),
    tags: [], has_medical_alerts: p.alerts.length > 0, archived_at: p.archived_at,
  }
}

/** FIN-BR-04: положительный баланс — долг. */
function hasDebt(p: PatientRow) { return new Big(p.balance).gt(0) }

export function toAppointment(a: AppointmentRow): Appointment {
  const db = getDb()
  const p = a.patient_id ? db.patients.find((x) => x.id === a.patient_id) : null
  const chair = a.chair_id ? db.chairs.find((c) => c.id === a.chair_id) : null
  const tz = db.branches.find((b) => b.id === a.branch_id)?.timezone ?? 'Asia/Almaty'
  return {
    id: a.id, version: a.version, branch_id: a.branch_id, timezone: tz, type: a.type, status: a.status, start: a.start, end: a.end,
    patient: p ? { id: p.id, display_name: shortFio(p), card_number: p.card_number, phone_primary: p.phone_primary, age: age(p.birth_date), has_medical_alerts: p.alerts.length > 0, has_debt: hasDebt(p) } : null,
    masked: false, doctor: doctorRef(a.doctor_id), assistant_id: a.assistant_id, chair: chair ? { id: chair.id, name: chair.name } : null,
    services: a.services.map((s, i) => ({ id: s.id, service_id: s.service_id, name_localized: db.services.find((x) => x.id === s.service_id)?.name ?? '—', tooth_numbers: [], quantity: s.quantity, planned_price: s.planned_price, currency: 'KZT', sort: i + 1 })),
    source: a.source, title: a.title, comment: a.comment, color: a.color, cancel_reason_code: a.cancel_reason_code, cancel_comment: a.cancel_comment,
    confirmed_at: a.confirmed_at, arrived_at: a.arrived_at, started_at: a.started_at, completed_at: a.completed_at,
    created_at: a.created_at, updated_at: a.updated_at,
  }
}

export function toCalendarAppointment(a: AppointmentRow): CalendarAppointment {
  const db = getDb()
  const p = a.patient_id ? db.patients.find((x) => x.id === a.patient_id) : null
  const names = a.services.map((s) => db.services.find((x) => x.id === s.service_id)?.name ?? '—')
  const isNew = p ? !db.appointments.some((x) => x.patient_id === p.id && x.status === 'completed' && x.start < a.start) : false
  return {
    id: a.id, version: a.version, type: a.type, status: a.status, start: a.start, end: a.end, doctor_id: a.doctor_id, chair_id: a.chair_id,
    patient: p ? { id: p.id, short_name: `${p.last_name} ${p.first_name[0]}.`, age: age(p.birth_date), has_medical_alerts: p.alerts.length > 0, has_debt: hasDebt(p), is_new: isNew } : null,
    masked: false, services_short: names.slice(0, 2), services_more: Math.max(0, names.length - 2), source: a.source, color: a.color, title: a.title,
  }
}
