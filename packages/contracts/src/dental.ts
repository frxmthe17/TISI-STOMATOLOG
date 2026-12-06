/**
 * Зубная формула (PRD 03-clinical §1, api/03 §2). Нумерация FDI, событийная модель (D-007):
 * журнал `dental_chart_events` неизменяем, формула — проекция активных событий.
 */
export type Surface = 'M' | 'D' | 'O' | 'I' | 'B' | 'L' | 'P' | 'V' | 'C'
export type RootCode = 'MB' | 'DB' | 'P' | 'M' | 'D' | 'B'
export type ChartState = 'existing' | 'planned' | 'completed' | 'resolved'
export type ChartEventType = 'observation' | 'diagnosis' | 'procedure' | 'plan' | 'import' | 'correction'
export type ConditionCategory = 'pathology' | 'restoration' | 'prosthetic' | 'endo' | 'surgical' | 'missing' | 'other'
export type ConditionScope = 'surface' | 'tooth' | 'root'

export interface ToothCondition {
  code: string
  title: { ru: string; kk?: string; en?: string }
  category: ConditionCategory
  applies_to: ConditionScope
  pattern: 'solid' | 'hatched' | 'cross' | 'outline'
  sort: number
  icd10_suggestions?: string[]
  hidden?: boolean
}

/** Каталог состояний Пилота-0 (подмножество `platform.tooth_conditions`, PRD 03 §1.4.3). Мосты/шины — после пилота. */
export const TOOTH_CONDITIONS: ToothCondition[] = [
  { code: 'caries', title: { ru: 'Кариес' }, category: 'pathology', applies_to: 'surface', pattern: 'solid', sort: 10, icd10_suggestions: ['K02.0', 'K02.1'] },
  { code: 'caries_secondary', title: { ru: 'Вторичный кариес' }, category: 'pathology', applies_to: 'surface', pattern: 'solid', sort: 11, icd10_suggestions: ['K02.1'] },
  { code: 'wedge_defect', title: { ru: 'Клиновидный дефект' }, category: 'pathology', applies_to: 'surface', pattern: 'solid', sort: 12, icd10_suggestions: ['K03.1'] },
  { code: 'pulpitis', title: { ru: 'Пульпит' }, category: 'pathology', applies_to: 'tooth', pattern: 'solid', sort: 13, icd10_suggestions: ['K04.0'] },
  { code: 'periodontitis_apical', title: { ru: 'Апикальный периодонтит' }, category: 'pathology', applies_to: 'root', pattern: 'solid', sort: 14, icd10_suggestions: ['K04.5'] },
  { code: 'fracture', title: { ru: 'Скол / перелом' }, category: 'pathology', applies_to: 'tooth', pattern: 'solid', sort: 15, icd10_suggestions: ['S02.5'] },
  { code: 'root_only', title: { ru: 'Корень' }, category: 'pathology', applies_to: 'tooth', pattern: 'solid', sort: 16 },
  { code: 'needs_extraction', title: { ru: 'Показано удаление' }, category: 'pathology', applies_to: 'tooth', pattern: 'cross', sort: 17 },
  { code: 'filling', title: { ru: 'Пломба' }, category: 'restoration', applies_to: 'surface', pattern: 'solid', sort: 20 },
  { code: 'filling_temporary', title: { ru: 'Временная пломба' }, category: 'restoration', applies_to: 'surface', pattern: 'hatched', sort: 21 },
  { code: 'inlay', title: { ru: 'Вкладка' }, category: 'restoration', applies_to: 'surface', pattern: 'solid', sort: 22 },
  { code: 'sealant', title: { ru: 'Герметизация фиссур' }, category: 'restoration', applies_to: 'surface', pattern: 'solid', sort: 23 },
  { code: 'veneer', title: { ru: 'Винир' }, category: 'restoration', applies_to: 'tooth', pattern: 'solid', sort: 24 },
  { code: 'crown', title: { ru: 'Коронка' }, category: 'prosthetic', applies_to: 'tooth', pattern: 'solid', sort: 30 },
  { code: 'implant_crown', title: { ru: 'Коронка на импланте' }, category: 'prosthetic', applies_to: 'tooth', pattern: 'solid', sort: 31 },
  { code: 'bridge_abutment', title: { ru: 'Мост: опора' }, category: 'prosthetic', applies_to: 'tooth', pattern: 'solid', sort: 32, hidden: true },
  { code: 'bridge_pontic', title: { ru: 'Мост: промежуточная часть' }, category: 'prosthetic', applies_to: 'tooth', pattern: 'solid', sort: 33, hidden: true },
  { code: 'root_canal_filled', title: { ru: 'Канал запломбирован' }, category: 'endo', applies_to: 'root', pattern: 'solid', sort: 40 },
  { code: 'root_canal_poor', title: { ru: 'Канал запломбирован неудовлетворительно' }, category: 'endo', applies_to: 'root', pattern: 'hatched', sort: 41 },
  { code: 'post', title: { ru: 'Штифт' }, category: 'endo', applies_to: 'tooth', pattern: 'solid', sort: 42 },
  { code: 'implant', title: { ru: 'Имплант' }, category: 'surgical', applies_to: 'tooth', pattern: 'solid', sort: 50 },
  { code: 'extracted', title: { ru: 'Удалён' }, category: 'missing', applies_to: 'tooth', pattern: 'cross', sort: 60 },
  { code: 'missing_congenital', title: { ru: 'Отсутствует (адентия)' }, category: 'missing', applies_to: 'tooth', pattern: 'outline', sort: 61 },
  { code: 'unerupted', title: { ru: 'Не прорезался' }, category: 'other', applies_to: 'tooth', pattern: 'outline', sort: 70 },
  { code: 'watch', title: { ru: 'Наблюдение' }, category: 'other', applies_to: 'tooth', pattern: 'solid', sort: 71 },
]
export const CONDITION_BY_CODE: Record<string, ToothCondition> = Object.fromEntries(TOOTH_CONDITIONS.map((c) => [c.code, c]))
export const CATEGORY_ORDER: ConditionCategory[] = ['pathology', 'restoration', 'prosthetic', 'endo', 'surgical', 'missing', 'other']

// ---------- FDI ----------
export const UPPER_PERMANENT = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28] as const
export const LOWER_PERMANENT = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38] as const
/** Молочные (DENT-BR-01): 51–55, 61–65, 71–75, 81–85. */
export const UPPER_PRIMARY = [55, 54, 53, 52, 51, 61, 62, 63, 64, 65] as const
export const LOWER_PRIMARY = [85, 84, 83, 82, 81, 71, 72, 73, 74, 75] as const
export const ALL_TEETH: number[] = [...UPPER_PERMANENT, ...LOWER_PERMANENT, ...UPPER_PRIMARY, ...LOWER_PRIMARY]
export const isPrimary = (t: number) => Math.floor(t / 10) >= 5
export type DentitionView = 'permanent' | 'primary' | 'mixed'
/** Вид по умолчанию по возрасту (PRD 03 §1.4.1): < 6 — молочные, 6–12 — смешанный, ≥ 13 или неизвестен — постоянные. */
export const dentitionForAge = (age: number | null): DentitionView => (age === null || age >= 13 ? 'permanent' : age < 6 ? 'primary' : 'mixed')
export const isUpper = (t: number) => [1, 2, 5, 6].includes(Math.floor(t / 10))
export const isFront = (t: number) => t % 10 <= 3
/** DENT-BR-03: допустимые поверхности. */
export function surfacesFor(t: number): Surface[] {
  const inner: Surface = isUpper(t) ? 'P' : 'L'
  return isFront(t) ? ['M', 'D', 'I', 'V', inner, 'C'] : ['M', 'D', 'O', 'B', inner, 'C']
}
/** DENT-BR-04: корни многокорневых зубов; пусто — один корень. */
export function rootsFor(t: number): RootCode[] {
  const k = t % 10, q = Math.floor(t / 10)
  if (q >= 5) return k >= 4 ? (q === 5 || q === 6 ? ['MB', 'DB', 'P'] : ['M', 'D']) : []
  if (k >= 6 && (q === 1 || q === 2)) return ['MB', 'DB', 'P']
  if (k >= 6 && (q === 3 || q === 4)) return ['M', 'D']
  if (k === 4 && (q === 1 || q === 2)) return ['B', 'P']
  return []
}
const TYPE_NAMES = ['', 'Центральный резец', 'Боковой резец', 'Клык', 'Первый премоляр', 'Второй премоляр', 'Первый моляр', 'Второй моляр', 'Третий моляр (зуб мудрости)']
const PRIMARY_NAMES = ['', 'Центральный резец', 'Боковой резец', 'Клык', 'Первый моляр', 'Второй моляр']
const QUAD_NAMES = ['', 'верхний правый', 'верхний левый', 'нижний левый', 'нижний правый']
export function toothName(t: number): string {
  const q = Math.floor(t / 10)
  if (q >= 5) return `${PRIMARY_NAMES[t % 10] ?? ''} молочный ${QUAD_NAMES[q - 4] ?? ''}`.trim()
  return `${TYPE_NAMES[t % 10] ?? ''} ${QUAD_NAMES[q] ?? ''}`.trim()
}
/** МКБ-10 (стоматология, подмножество справочника `diagnosis_codes`). */
export const ICD10_DENTAL: Record<string, string> = {
  'K02.0': 'Кариес эмали', 'K02.1': 'Кариес дентина', 'K02.2': 'Кариес цемента', 'K02.3': 'Приостановившийся кариес',
  'K03.1': 'Сошлифовывание (абразивный износ) зубов', 'K04.0': 'Пульпит', 'K04.1': 'Некроз пульпы', 'K04.4': 'Острый апикальный периодонтит',
  'K04.5': 'Хронический апикальный периодонтит', 'K08.1': 'Потеря зубов вследствие несчастного случая, удаления или локальной периодонтальной болезни', 'S02.5': 'Перелом зуба',
}

// ---------- API ----------
export interface ChartConditionRef { code: string; state: ChartState; event_id: string; observed_at: string; needs_confirmation: boolean }
export interface ToothState {
  tooth: number
  dentition: 'permanent' | 'primary'
  is_present: boolean
  whole_conditions: ChartConditionRef[]
  surface_conditions: Partial<Record<Surface, ChartConditionRef[]>>
  root_conditions: Partial<Record<RootCode | 'all', ChartConditionRef[]>>
  planned: { code: string; surfaces: Surface[] | null; root: RootCode | null; event_id: string }[]
  /** Мост/шина: роль зуба в конструкции (DENT-007). */
  construction: { id: string; type: 'bridge'; role: 'abutment' | 'pontic'; state: ChartState; teeth: number[] } | null
  has_files: boolean
  needs_confirmation: boolean
  last_event_at: string | null
}
export interface DentalChartResponse {
  patient_id: string
  at: string | null
  dentition_view: 'permanent' | 'primary' | 'mixed'
  age_years: number | null
  chart_version: string
  teeth: ToothState[]
  summary: { present: number; missing: number; planned_items: number; needs_confirmation: number }
}
export interface DentalChartEvent {
  id: string; batch_id: string
  tooth: number; surfaces: Surface[] | null; root: RootCode | null; dentition: 'permanent' | 'primary'
  condition_code: string; condition_title: string
  state: ChartState; event_type: ChartEventType
  observed_at: string; created_at: string
  appointment_id: string | null
  diagnosis_code: string | null
  diagnosis_kind?: 'preliminary' | 'final' | null
  medical_record_id?: string | null
  construction_id?: string | null
  construction_role?: 'abutment' | 'pontic' | null
  supersedes_event_id: string | null
  note: string | null
  created_by: { id: string; name: string; role: string }
  needs_confirmation: boolean
  voided: boolean; voided_by_event_id: string | null; void_reason: string | null
}
export interface DentalChartEventInput {
  client_event_id: string
  tooth: number
  surfaces?: Surface[] | null
  root?: RootCode | null
  condition_code: string
  state: ChartState
  event_type: Exclude<ChartEventType, 'correction'>
  supersedes_event_id?: string | null
  diagnosis_code?: string | null
  diagnosis_kind?: 'preliminary' | 'final' | null
  construction_role?: 'abutment' | 'pontic' | null
  note?: string | null
}
export interface DentalChartEventsRequest {
  appointment_id?: string | null; medical_record_id?: string | null; observed_at?: string | null
  construction?: { type: 'bridge'; teeth: number[] } | null
  events: DentalChartEventInput[]
}
export interface DentalChartEventsResponse {
  batch_id: string
  events: { client_event_id: string; id: string }[]
  teeth: ToothState[]
  undo_until: string
  chart_version: string
  construction_id?: string | null
  diagnoses_created?: { id: string; medical_record_id: string; icd10_code: string; tooth: number }[]
}
export type VoidReasonCode = 'wrong_tooth' | 'wrong_surface' | 'wrong_condition' | 'wrong_patient' | 'duplicate' | 'other'
export const VOID_REASON_CODES: VoidReasonCode[] = ['wrong_tooth', 'wrong_surface', 'wrong_condition', 'wrong_patient', 'duplicate', 'other']

// ---------- Медзаписи (минимум для Пилота-0: черновик визита с диагнозами, api/03 §3.1) ----------
export interface MedicalRecordDiagnosis { id: string; tooth: number | null; surfaces: Surface[] | null; icd10_code: string; text: string; kind: 'preliminary' | 'final'; dental_chart_event_id: string | null }
export interface MedicalRecordListItem {
  id: string; patient: { id: string; full_name: string }; doctor: { id: string; name: string }
  appointment_id: string | null; record_type: 'visit'; visit_date: string
  status: 'draft' | 'signed' | 'amended' | 'entered_in_error'; locked: boolean; signed_at: string | null
  diagnoses: MedicalRecordDiagnosis[]; attachments_count: number; version: number
}

// ---------- Файлы (api/03 §9) ----------
export type FileKind = 'photo' | 'xray' | 'ct' | 'document' | 'other'
export type FileCategory = 'periapical' | 'bitewing' | 'opg' | 'intraoral_photo' | 'ct' | 'document' | 'other'
export interface UploadUrlRequest { original_name: string; mime_type: string; size_bytes: number; kind: FileKind; patient_id: string; tooth?: number | null; category?: FileCategory; caption?: string | null }
export interface UploadUrlResponse { file_id: string; upload_url: string; fields: Record<string, string>; expires_at: string }
export interface PatientFileItem {
  file_id: string; category: FileCategory; kind: FileKind; mime_type: string; original_name: string; size_bytes: number
  taken_at: string; tooth: number | null; caption: string | null; status: 'uploading' | 'ready'; created_by: { name: string }
}
