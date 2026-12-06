import { http, HttpResponse } from 'msw'
import { INACTIVE_APPOINTMENT_STATUSES, type AppointmentCreateRequest, type AppointmentStatus, type CancelReasonCode, type CalendarResponse } from '@tisi/contracts'
import { getDb, newId, persist, type AppointmentRow } from '../db'
import { API, guard, latency, paginate, problem } from '../http'
import { toAppointment, toCalendarAppointment } from '../mappers'

/** Допустимые переходы (PRD 02 §1, диаграмма статусов). */
const TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  scheduled: ['confirmed', 'arrived', 'cancelled', 'no_show', 'rescheduled'],
  confirmed: ['scheduled', 'arrived', 'cancelled', 'no_show', 'rescheduled'],
  arrived: ['in_progress', 'cancelled', 'no_show'],
  in_progress: ['completed'],
  no_show: ['scheduled'],
  completed: [], cancelled: [], rescheduled: [],
}

const isActive = (a: AppointmentRow) => !(INACTIVE_APPOINTMENT_STATUSES as readonly string[]).includes(a.status)
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) => a.start < b.end && b.start < a.end

/** Имитация EXCLUDE-ограничений (database-design §8.1): врач, кресло, пациент. */
function findConflicts(candidate: { id?: string; doctor_id: string | null; chair_id: string | null; patient_id: string | null; start: string; end: string }) {
  return getDb().appointments
    .filter((a) => a.id !== candidate.id && isActive(a) && overlaps(a, candidate))
    .flatMap((a) => {
      const res: { appointment_id: string; resource: 'doctor' | 'chair' | 'patient'; period: [string, string] }[] = []
      if (candidate.doctor_id && a.doctor_id === candidate.doctor_id) res.push({ appointment_id: a.id, resource: 'doctor', period: [a.start, a.end] })
      if (candidate.chair_id && a.chair_id === candidate.chair_id) res.push({ appointment_id: a.id, resource: 'chair', period: [a.start, a.end] })
      if (candidate.patient_id && a.patient_id === candidate.patient_id && a.type === 'visit') res.push({ appointment_id: a.id, resource: 'patient', period: [a.start, a.end] })
      return res
    })
}

function dayBounds(dateFrom: string, dateTo: string) {
  // Мок считает даты в локальной зоне браузера (для пилота — Asia/Almaty).
  const from = new Date(`${dateFrom}T00:00:00`)
  const to = new Date(`${dateTo}T00:00:00`); to.setDate(to.getDate() + 1)
  return { from: from.toISOString(), to: to.toISOString() }
}

function scopeFilter(list: AppointmentRow[], scope: string | undefined, employeeId: string | null) {
  return scope === 'own' ? list.filter((a) => a.doctor_id === employeeId) : list
}

export const appointmentHandlers = [
  http.get(`${API}/appointments/calendar`, async ({ request }) => {
    await latency()
    const g = guard(request, 'appointments.appointment.read'); if (g instanceof Response) return g
    const url = new URL(request.url)
    const db = getDb()
    const branchId = url.searchParams.get('branch_id') ?? db.branches[0]!.id
    const branch = db.branches.find((b) => b.id === branchId)
    if (!branch) return problem(404, 'NOT_FOUND', 'Филиал не найден')
    const dateFrom = url.searchParams.get('date_from'), dateTo = url.searchParams.get('date_to') ?? dateFrom
    if (!dateFrom || !dateTo) return problem(422, 'VALIDATION_ERROR', 'Укажите период', { errors: [{ field: 'date_from', code: 'required', message: 'Обязательно' }] })
    const { from, to } = dayBounds(dateFrom, dateTo)
    const resource = url.searchParams.get('resource') ?? 'doctors'
    const includeCancelled = url.searchParams.get('include_cancelled') === 'true'
    const doctors = db.employees.filter((e) => e.is_doctor && !e.archived_at && e.branch_ids.includes(branchId))
    const res: CalendarResponse = {
      branch: { id: branch.id, timezone: branch.timezone, working_hours: branch.working_hours },
      range: { date_from: dateFrom, date_to: dateTo },
      resources: resource === 'chairs'
        ? db.chairs.filter((c) => c.branch_id === branchId).map((c) => ({ type: 'chair', id: c.id, display_name: c.name, color: c.color }))
        : doctors.map((d) => ({ type: 'doctor', id: d.id, display_name: `${d.last_name} ${d.first_name[0]}. ${d.middle_name ? d.middle_name[0] + '.' : ''}`.trim(), color: d.color, default_chair_id: d.default_chair_id })),
      appointments: db.appointments
        .filter((a) => a.branch_id === branchId && a.start < to && a.end > from)
        .filter((a) => includeCancelled || !['cancelled', 'rescheduled'].includes(a.status))
        .map(toCalendarAppointment),
      generated_at: new Date().toISOString(),
    }
    return HttpResponse.json(res)
  }),

  http.get(`${API}/appointments`, async ({ request }) => {
    await latency()
    const g = guard(request, 'appointments.appointment.read'); if (g instanceof Response) return g
    const url = new URL(request.url)
    let list = getDb().appointments.filter((a) => a.type === 'visit')
    const patientId = url.searchParams.get('patient_id')
    const doctorId = url.searchParams.get('doctor_id')
    const statuses = url.searchParams.get('status')?.split(',')
    const dateFrom = url.searchParams.get('date_from'), dateTo = url.searchParams.get('date_to')
    if (patientId) list = list.filter((a) => a.patient_id === patientId)
    if (doctorId) list = list.filter((a) => a.doctor_id === doctorId)
    if (statuses) list = list.filter((a) => statuses.includes(a.status))
    if (dateFrom) { const { from, to } = dayBounds(dateFrom, dateTo ?? dateFrom); list = list.filter((a) => a.start >= from && a.start < to) }
    if (!patientId) list = scopeFilter(list, g.perms['appointments.appointment.read'] === 'own' ? 'own' : undefined, g.user.employee_id)
    const desc = url.searchParams.get('sort') === '-start'
    list = [...list].sort((a, b) => (desc ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)))
    const page = paginate(list, url)
    return HttpResponse.json({ ...page, data: page.data.map(toAppointment) })
  }),

  http.get(`${API}/appointments/:id`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'appointments.appointment.read'); if (g instanceof Response) return g
    const a = getDb().appointments.find((x) => x.id === params.id)
    return a ? HttpResponse.json(toAppointment(a)) : problem(404, 'NOT_FOUND', 'Запись не найдена')
  }),

  http.post(`${API}/appointments`, async ({ request }) => {
    await latency()
    const g = guard(request, 'appointments.appointment.create'); if (g instanceof Response) return g
    const body = (await request.json()) as AppointmentCreateRequest
    const db = getDb()
    const errors: { field: string; code: string; message: string }[] = []
    if (!db.patients.some((p) => p.id === body.patient_id)) errors.push({ field: 'patient_id', code: 'not_found', message: 'Пациент не найден' })
    if (!db.employees.some((e) => e.id === body.doctor_id && e.is_doctor)) errors.push({ field: 'doctor_id', code: 'not_a_doctor', message: 'Выберите врача' })
    const dur = (Date.parse(body.end) - Date.parse(body.start)) / 60000
    if (!(dur >= 5 && dur <= 720)) errors.push({ field: 'end', code: 'invalid_duration', message: 'Длительность от 5 минут до 12 часов' })
    if (errors.length) return problem(422, 'VALIDATION_ERROR', 'Проверьте поля', { errors })
    if (g.perms['appointments.appointment.create'] === 'own' && body.doctor_id !== g.user.employee_id) {
      return problem(403, 'FORBIDDEN', 'Можно записывать только к себе', { details: { required_permission: 'appointments.appointment.create' } })
    }
    const conflicts = findConflicts({ doctor_id: body.doctor_id, chair_id: body.chair_id ?? null, patient_id: body.patient_id, start: body.start, end: body.end })
    if (conflicts.length) return problem(409, 'APPOINTMENT_CONFLICT', 'Время уже занято', { details: { conflicts } })
    const now = new Date().toISOString()
    const row: AppointmentRow = {
      id: newId(), branch_id: body.branch_id, type: 'visit', status: 'scheduled', source: g.user.roles.includes('admin') ? 'admin' : 'doctor',
      patient_id: body.patient_id, doctor_id: body.doctor_id, assistant_id: null, chair_id: body.chair_id ?? null, start: body.start, end: body.end,
      title: null, comment: body.comment ?? null, color: null, cancel_reason_code: null, cancel_comment: null,
      confirmed_at: null, arrived_at: null, started_at: null, completed_at: null,
      services: (body.services ?? []).map((s) => ({ id: newId(), service_id: s.service_id, quantity: s.quantity, planned_price: db.services.find((x) => x.id === s.service_id)?.price ?? '0.00' })),
      created_at: now, updated_at: now, version: 1,
    }
    db.appointments.push(row); persist()
    return HttpResponse.json(toAppointment(row), { status: 201 })
  }),

  http.post(`${API}/appointments/:id/status`, async ({ request, params }) => {
    await latency()
    const body = (await request.json()) as { status: AppointmentStatus; version?: number }
    const g = guard(request, body.status === 'no_show' ? 'appointments.appointment.cancel' : 'appointments.appointment.status'); if (g instanceof Response) return g
    const a = getDb().appointments.find((x) => x.id === params.id)
    if (!a) return problem(404, 'NOT_FOUND', 'Запись не найдена')
    if (body.version !== undefined && body.version !== a.version) return problem(409, 'VERSION_CONFLICT', 'Запись уже изменили', { details: { current: toAppointment(a) } })
    if (!TRANSITIONS[a.status].includes(body.status)) {
      return problem(409, 'STATE_CONFLICT', 'Такой переход статуса недопустим', { details: { from: a.status, to: body.status, allowed: TRANSITIONS[a.status] } })
    }
    const now = new Date().toISOString()
    if (body.status === 'confirmed') a.confirmed_at = now
    if (body.status === 'scheduled') a.confirmed_at = null
    if (body.status === 'arrived') a.arrived_at = now
    if (body.status === 'in_progress') a.started_at = now
    if (body.status === 'completed') a.completed_at = now
    a.status = body.status; a.version++; a.updated_at = now
    persist()
    return HttpResponse.json(toAppointment(a))
  }),

  http.post(`${API}/appointments/:id/cancel`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'appointments.appointment.cancel'); if (g instanceof Response) return g
    const body = (await request.json()) as { reason_code: CancelReasonCode; comment?: string | null; version?: number }
    const a = getDb().appointments.find((x) => x.id === params.id)
    if (!a) return problem(404, 'NOT_FOUND', 'Запись не найдена')
    if (!TRANSITIONS[a.status].includes('cancelled')) return problem(409, 'STATE_CONFLICT', 'Эту запись нельзя отменить', { details: { from: a.status, to: 'cancelled', allowed: TRANSITIONS[a.status] } })
    if (!body.reason_code) return problem(422, 'VALIDATION_ERROR', 'Укажите причину', { errors: [{ field: 'reason_code', code: 'required', message: 'Укажите причину' }] })
    a.status = 'cancelled'; a.cancel_reason_code = body.reason_code; a.cancel_comment = body.comment ?? null; a.version++; a.updated_at = new Date().toISOString()
    persist()
    return HttpResponse.json(toAppointment(a))
  }),

  http.post(`${API}/appointments/:id/move`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'appointments.appointment.update'); if (g instanceof Response) return g
    const body = (await request.json()) as { start: string; end: string; doctor_id?: string; chair_id?: string | null; version: number }
    const a = getDb().appointments.find((x) => x.id === params.id)
    if (!a) return problem(404, 'NOT_FOUND', 'Запись не найдена')
    if (body.version !== a.version) return problem(409, 'VERSION_CONFLICT', 'Запись уже изменили', { details: { current: toAppointment(a) } })
    if (!['scheduled', 'confirmed'].includes(a.status)) return problem(409, 'STATE_CONFLICT', 'Перенести можно только запланированную запись', { details: { from: a.status } })
    const next = { id: a.id, doctor_id: body.doctor_id ?? a.doctor_id, chair_id: body.chair_id !== undefined ? body.chair_id : a.chair_id, patient_id: a.patient_id, start: body.start, end: body.end }
    const conflicts = findConflicts(next)
    if (conflicts.length) return problem(409, 'APPOINTMENT_CONFLICT', 'Время уже занято', { details: { conflicts } })
    Object.assign(a, { start: next.start, end: next.end, doctor_id: next.doctor_id, chair_id: next.chair_id, version: a.version + 1, updated_at: new Date().toISOString() })
    persist()
    return HttpResponse.json(toAppointment(a))
  }),
]
