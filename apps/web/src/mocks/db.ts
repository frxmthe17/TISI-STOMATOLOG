/**
 * Мок-база для разработки фронтенда без бэкенда (решение заказчика 07.12.2026).
 * Данные генерируются детерминированно (seed) и сохраняются в localStorage,
 * чтобы созданные в интерфейсе пациенты и записи переживали перезагрузку.
 * Сброс: localStorage.removeItem('tisi:mockdb') или кнопка в меню пользователя (dev).
 */
import type { AppointmentSource, AppointmentStatus, AppointmentType, CancelReasonCode, Chair, Employee, PatientAlert, PreferredChannel, Sex } from '@tisi/contracts'

/** Строка `patients` (database-design §6.1) в упрощённом виде мока. */
export interface PatientRow {
  id: string; card_number: string; last_name: string; first_name: string; middle_name: string | null
  birth_date: string | null; sex: Sex | null; iin: string | null
  phone_primary: string | null; email: string | null; address: string | null
  preferred_locale: string | null; preferred_channel: PreferredChannel | null
  primary_doctor_id: string | null; home_branch_id: string | null
  alerts: PatientAlert[]; notes: string | null; balance: string
  created_at: string; updated_at: string; archived_at: string | null; version: number
}

/** Строка `appointments` (database-design §8.1) + строки `appointment_services`. */
export interface AppointmentRow {
  id: string; branch_id: string; type: AppointmentType; status: AppointmentStatus; source: AppointmentSource
  patient_id: string | null; doctor_id: string | null; assistant_id: string | null; chair_id: string | null
  start: string; end: string; title: string | null; comment: string | null; color: string | null
  cancel_reason_code: CancelReasonCode | null; cancel_comment: string | null
  confirmed_at: string | null; arrived_at: string | null; started_at: string | null; completed_at: string | null
  services: { id: string; service_id: string; quantity: number; planned_price: string }[]
  created_at: string; updated_at: string; version: number
}

export interface MockUser { id: string; email: string; password: string; first_name: string; last_name: string; roles: ('owner' | 'admin' | 'doctor')[]; employee_id: string | null }
export interface MockService { id: string; code: string; name: string; category: string; price: string; duration_min: number }
export interface MockBranch { id: string; name: string; timezone: string; address: string; working_hours: Record<string, [string, string][]> }

export interface MockDb {
  version: number
  organization: { id: string; name: string; slug: string }
  branches: MockBranch[]
  chairs: Chair[]
  employees: Employee[]
  users: MockUser[]
  services: MockService[]
  patients: PatientRow[]
  appointments: AppointmentRow[]
}

const DB_VERSION = 1
const STORAGE_KEY = 'tisi:mockdb'

// ---------- детерминированный генератор ----------
function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rnd = mulberry32(20261207)
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)]!
const int = (min: number, max: number) => Math.floor(rnd() * (max - min + 1)) + min
let idCounter = 0
/** UUID-подобный, стабильный между перезапусками. */
export function mockId(prefix = '0193'): string {
  idCounter++
  const hex = (idCounter * 2654435761 >>> 0).toString(16).padStart(8, '0')
  return `${prefix}f0c2-${hex.slice(0, 4)}-7${hex.slice(4, 7)}-8${idCounter.toString(16).padStart(3, '0')}-${hex}${idCounter.toString(16).padStart(4, '0')}`
}
export function newId(): string { return crypto.randomUUID() }

const nowIso = () => new Date().toISOString()

// ---------- справочные данные ----------
const MALE_LAST = ['Ахметов', 'Нурланов', 'Сериков', 'Иванов', 'Ким', 'Жумабаев', 'Касымов', 'Петров', 'Абдрахманов', 'Есенов', 'Тулегенов', 'Смирнов', 'Байжанов', 'Омаров', 'Мухамедов']
const FEMALE_LAST = ['Ахметова', 'Нурланова', 'Серикова', 'Иванова', 'Ким', 'Жумабаева', 'Касымова', 'Петрова', 'Абдрахманова', 'Есенова', 'Садыкова', 'Смирнова', 'Байжанова', 'Омарова', 'Ли']
const MALE_FIRST = ['Ерлан', 'Нурлан', 'Арман', 'Данияр', 'Алексей', 'Тимур', 'Асхат', 'Дмитрий', 'Бауыржан', 'Айдос', 'Руслан', 'Максим', 'Ержан', 'Санжар']
const FEMALE_FIRST = ['Айгерим', 'Динара', 'Асель', 'Мадина', 'Анна', 'Жанна', 'Айжан', 'Екатерина', 'Гульнара', 'Сабина', 'Алия', 'Ольга', 'Дана', 'Камила']
const MALE_MIDDLE = ['Серикович', 'Нурланович', 'Ерланович', 'Александрович', 'Маратович', null, null]
const FEMALE_MIDDLE = ['Сериковна', 'Нурлановна', 'Ерлановна', 'Александровна', 'Маратовна', null, null]

const SERVICES: Omit<MockService, 'id'>[] = [
  { code: 'C01', name: 'Консультация стоматолога', category: 'Диагностика', price: '5000.00', duration_min: 30 },
  { code: 'C02', name: 'Повторная консультация', category: 'Диагностика', price: '0.00', duration_min: 15 },
  { code: 'D01', name: 'Прицельный снимок (RVG)', category: 'Диагностика', price: '3000.00', duration_min: 10 },
  { code: 'D02', name: 'Ортопантомограмма', category: 'Диагностика', price: '8000.00', duration_min: 15 },
  { code: 'H01', name: 'Профессиональная гигиена (ультразвук + Air Flow)', category: 'Гигиена', price: '25000.00', duration_min: 60 },
  { code: 'H02', name: 'Фторирование', category: 'Гигиена', price: '7000.00', duration_min: 20 },
  { code: 'T01', name: 'Лечение кариеса (пломба светового отверждения)', category: 'Терапия', price: '22000.00', duration_min: 60 },
  { code: 'T02', name: 'Лечение пульпита, 1 канал', category: 'Терапия', price: '35000.00', duration_min: 90 },
  { code: 'T03', name: 'Лечение пульпита, 3 канала', category: 'Терапия', price: '65000.00', duration_min: 120 },
  { code: 'T04', name: 'Анестезия инфильтрационная', category: 'Терапия', price: '3500.00', duration_min: 5 },
  { code: 'S01', name: 'Удаление зуба простое', category: 'Хирургия', price: '15000.00', duration_min: 30 },
  { code: 'S02', name: 'Удаление зуба мудрости сложное', category: 'Хирургия', price: '45000.00', duration_min: 60 },
  { code: 'S03', name: 'Имплантация (без коронки)', category: 'Хирургия', price: '280000.00', duration_min: 90 },
  { code: 'P01', name: 'Коронка металлокерамическая', category: 'Ортопедия', price: '75000.00', duration_min: 60 },
  { code: 'P02', name: 'Коронка из диоксида циркония', category: 'Ортопедия', price: '140000.00', duration_min: 60 },
  { code: 'P03', name: 'Виниры керамические (1 ед.)', category: 'Ортопедия', price: '160000.00', duration_min: 90 },
  { code: 'O01', name: 'Консультация ортодонта', category: 'Ортодонтия', price: '7000.00', duration_min: 30 },
  { code: 'O02', name: 'Коррекция брекет-системы', category: 'Ортодонтия', price: '15000.00', duration_min: 30 },
  { code: 'K01', name: 'Лечение молочного зуба', category: 'Детская', price: '15000.00', duration_min: 45 },
]

const ALERTS: Omit<PatientAlert, 'id'>[] = [
  { type: 'allergy', title: 'Аллергия на лидокаин', severity: 'critical', note: 'Анафилаксия в 2023 г. Использовать артикаин.' },
  { type: 'allergy', title: 'Аллергия на пенициллин', severity: 'high', note: null },
  { type: 'condition', title: 'Сахарный диабет 2 типа', severity: 'medium', note: 'Принимает метформин' },
  { type: 'medication', title: 'Антикоагулянты (варфарин)', severity: 'high', note: 'Контроль МНО перед удалением' },
  { type: 'condition', title: 'Беременность, 2 триместр', severity: 'high', note: null },
  { type: 'warning', title: 'Боится стоматологов', severity: 'low', note: 'Нужно больше времени на объяснения' },
]

/** Фиктивный, но валидный по контрольной сумме ИИН (только для демо). */
function fakeIin(birth: string, male: boolean): string {
  const [y, m, d] = birth.split('-')
  const century = Number(y) >= 2000 ? (male ? 5 : 6) : (male ? 3 : 4)
  for (let tries = 0; tries < 50; tries++) {
    const base = `${y!.slice(2)}${m}${d}${century}${String(int(0, 9999)).padStart(4, '0')}`
    const digits = base.split('').map(Number)
    const w1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], w2 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2]
    let c = w1.reduce((s, w, i) => s + w * digits[i]!, 0) % 11
    if (c === 10) { c = w2.reduce((s, w, i) => s + w * digits[i]!, 0) % 11; if (c === 10) continue }
    return base + c
  }
  return ''
}

// ---------- генерация ----------
function seed(): MockDb {
  idCounter = 0
  const orgId = mockId()
  const branches: MockBranch[] = [
    { id: mockId(), name: 'Центр', timezone: 'Asia/Almaty', address: 'г. Алматы, пр. Абая, 52', working_hours: { mon: [['09:00', '20:00']], tue: [['09:00', '20:00']], wed: [['09:00', '20:00']], thu: [['09:00', '20:00']], fri: [['09:00', '20:00']], sat: [['10:00', '16:00']], sun: [] } },
  ]
  const b = branches[0]!.id
  const chairs: Chair[] = ['Кресло 1', 'Кресло 2', 'Кресло 3'].map((name, i) => ({ id: mockId(), branch_id: b, room_id: null, name, is_bookable: true, color: ['#3FA79D', '#4C93D9', '#C1AEF5'][i]! }))

  const emp = (first: string, last: string, middle: string | null, position: string, isDoctor: boolean, color: string, chair: string | null): Employee => ({
    id: mockId(), first_name: first, last_name: last, middle_name: middle, position, is_doctor: isDoctor, color,
    default_chair_id: chair, default_appointment_minutes: 30, branch_ids: [b], archived_at: null, version: 1,
  })
  const employees: Employee[] = [
    emp('Айгерим', 'Садыкова', 'Маратовна', 'Главный врач, стоматолог-терапевт', true, '#12736C', chairs[0]!.id),
    emp('Ерлан', 'Тулегенов', 'Серикович', 'Стоматолог-хирург, имплантолог', true, '#1D63C9', chairs[1]!.id),
    emp('Мадина', 'Омарова', 'Ерлановна', 'Стоматолог-ортопед', true, '#6B46C1', chairs[2]!.id),
    emp('Динара', 'Ким', null, 'Администратор', false, '#B97A00', null),
    emp('Асель', 'Нурланова', null, 'Ассистент стоматолога', false, '#1E7B3E', null),
  ]
  const users: MockUser[] = [
    { id: mockId(), email: 'owner@demo.kz', password: 'demo', first_name: 'Айгерим', last_name: 'Садыкова', roles: ['owner', 'doctor'], employee_id: employees[0]!.id },
    { id: mockId(), email: 'admin@demo.kz', password: 'demo', first_name: 'Динара', last_name: 'Ким', roles: ['admin'], employee_id: employees[3]!.id },
    { id: mockId(), email: 'doctor@demo.kz', password: 'demo', first_name: 'Ерлан', last_name: 'Тулегенов', roles: ['doctor'], employee_id: employees[1]!.id },
  ]
  const services: MockService[] = SERVICES.map((s) => ({ ...s, id: mockId() }))
  const doctors = employees.filter((e) => e.is_doctor)

  const created = new Date('2025-03-01T09:00:00Z').toISOString()
  const patients: PatientRow[] = []
  for (let i = 0; i < 140; i++) {
    const male = rnd() < 0.45
    const year = rnd() < 0.12 ? int(2012, 2020) : int(1955, 2004)
    const birth = `${year}-${String(int(1, 12)).padStart(2, '0')}-${String(int(1, 28)).padStart(2, '0')}`
    const iin = rnd() < 0.8 ? fakeIin(birth, male) : ''
    const alerts: PatientAlert[] = rnd() < 0.15 ? [{ ...pick(ALERTS), id: mockId() }] : []
    const balanceRoll = rnd()
    patients.push({
      id: mockId(), card_number: String(1001 + i),
      last_name: male ? pick(MALE_LAST) : pick(FEMALE_LAST),
      first_name: male ? pick(MALE_FIRST) : pick(FEMALE_FIRST),
      middle_name: male ? pick(MALE_MIDDLE) : pick(FEMALE_MIDDLE),
      birth_date: birth, sex: male ? 'male' : 'female', iin: iin || null,
      phone_primary: `+77${pick(['01', '02', '05', '07', '08', '47', '71', '75', '77'])}${String(int(1000000, 9999999))}`,
      email: rnd() < 0.3 ? `patient${1001 + i}@mail.kz` : null, address: null,
      preferred_locale: rnd() < 0.25 ? 'kk' : 'ru', preferred_channel: pick(['whatsapp', 'whatsapp', 'whatsapp', 'sms', 'telegram'] as const),
      primary_doctor_id: pick(doctors).id, home_branch_id: b,
      alerts, notes: null,
      // FIN-BR-04: «+» — долг пациента перед клиникой, «−» — депозит (аванс).
      balance: balanceRoll < 0.12 ? `${int(5, 80) * 1000}.00` : balanceRoll < 0.18 ? `-${int(5, 50) * 1000}.00` : '0.00',
      created_at: created, updated_at: created, archived_at: null, version: 1,
    })
  }

  // Записи: от −14 до +14 дней, рабочие часы 09–20 (сб 10–16), шаг 15 мин, без пересечений по врачу/креслу.
  const appointments: AppointmentRow[] = []
  const today = new Date(); today.setHours(0, 0, 0, 0)
  for (let dayOff = -14; dayOff <= 14; dayOff++) {
    const day = new Date(today); day.setDate(day.getDate() + dayOff)
    const dow = day.getDay()
    if (dow === 0) continue
    const [openH, closeH] = dow === 6 ? [10, 16] : [9, 20]
    doctors.forEach((doc, di) => {
      let cursor = openH * 60 + int(0, 3) * 15
      while (cursor < closeH * 60 - 30) {
        if (rnd() < 0.3) { cursor += 30; continue }
        const svc = pick(services.filter((s) => s.duration_min >= 30))
        const dur = Math.min(svc.duration_min, closeH * 60 - cursor)
        const start = new Date(day); start.setMinutes(cursor)
        const end = new Date(day); end.setMinutes(cursor + dur)
        const p = pick(patients)
        let status: AppointmentStatus
        if (dayOff < 0) status = pick(['completed', 'completed', 'completed', 'completed', 'no_show', 'cancelled'] as const)
        else if (dayOff === 0) {
          const nowMin = new Date().getHours() * 60 + new Date().getMinutes()
          status = cursor + dur < nowMin ? 'completed' : cursor <= nowMin ? 'in_progress' : pick(['confirmed', 'confirmed', 'scheduled', 'arrived'] as const)
          if (status === 'arrived' && cursor - nowMin > 30) status = 'confirmed'
        } else status = pick(['scheduled', 'scheduled', 'confirmed'] as const)
        const ts = new Date(start.getTime() - 3 * 86400000).toISOString()
        appointments.push({
          id: mockId(), branch_id: b, type: 'visit', status, source: pick(['admin', 'admin', 'admin', 'online_booking', 'doctor'] as const),
          patient_id: p.id, doctor_id: doc.id, assistant_id: null, chair_id: chairs[di]!.id,
          start: start.toISOString(), end: end.toISOString(), title: null, comment: rnd() < 0.15 ? 'Просил позвонить за час' : null, color: null,
          cancel_reason_code: status === 'cancelled' ? 'patient_request' : null, cancel_comment: null,
          confirmed_at: status === 'scheduled' ? null : ts, arrived_at: null, started_at: null, completed_at: null,
          services: [{ id: mockId(), service_id: svc.id, quantity: 1, planned_price: svc.price }],
          created_at: ts, updated_at: ts, version: 1,
        })
        cursor += dur + pick([0, 0, 15, 30])
      }
    })
  }
  return { version: DB_VERSION, organization: { id: orgId, name: 'Стоматология «Демо»', slug: 'demo' }, branches, chairs, employees, users, services, patients, appointments }
}

// ---------- хранение ----------
let db: MockDb | null = null

export function getDb(): MockDb {
  if (db) return db
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as MockDb
      if (parsed.version === DB_VERSION) { db = parsed; return db }
    }
  } catch { /* пересоздаём */ }
  db = seed()
  persist()
  return db
}

export function persist(): void {
  if (db) localStorage.setItem(STORAGE_KEY, JSON.stringify(db))
}

export function resetDb(): void {
  localStorage.removeItem(STORAGE_KEY)
  localStorage.removeItem('tisi:mock-chart')
  localStorage.removeItem('tisi:mock-records')
  localStorage.removeItem('tisi:mock-files')
  indexedDB.deleteDatabase('tisi-mock-files')
  db = null
  getDb()
}

export { nowIso }
