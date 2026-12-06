import { z } from 'zod'
import { CANCEL_REASON_CODES, PREFERRED_CHANNELS, SEX_VALUES } from './statuses'

/** Проверка ИИН РК: 12 цифр и контрольный разряд (две схемы весов). */
export function isValidIin(iin: string): boolean {
  if (!/^\d{12}$/.test(iin)) return false
  const d = iin.split('').map(Number)
  const w1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
  const w2 = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2]
  let c = w1.reduce((s, w, i) => s + w * d[i]!, 0) % 11
  if (c === 10) {
    c = w2.reduce((s, w, i) => s + w * d[i]!, 0) % 11
    if (c === 10) return false
  }
  return c === d[11]
}

const e164 = /^\+[1-9]\d{7,14}$/

/** Форма создания/редактирования пациента (PAT-001, PAT-002). Сообщения — i18n-ключи validation.*. */
export const patientFormSchema = z.object({
  last_name: z.string().trim().min(1, 'required').max(100),
  first_name: z.string().trim().min(1, 'required').max(100),
  middle_name: z.string().trim().max(100).nullable().optional(),
  birth_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'invalid_date').nullable().optional(),
  sex: z.enum(SEX_VALUES).nullable().optional(),
  iin: z.string().refine(isValidIin, 'invalid_iin').nullable().optional(),
  phone: z.string().regex(e164, 'invalid_phone').nullable().optional(),
  email: z.string().email('invalid_email').nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  preferred_channel: z.enum(PREFERRED_CHANNELS).nullable().optional(),
  primary_doctor_id: z.string().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
})
export type PatientForm = z.infer<typeof patientFormSchema>

/** Создание записи (CAL-002). */
export const appointmentCreateSchema = z.object({
  branch_id: z.string().uuid(),
  patient_id: z.string().uuid(),
  doctor_id: z.string().uuid(),
  chair_id: z.string().uuid().nullable().optional(),
  start: z.string(),
  end: z.string(),
  service_ids: z.array(z.string().uuid()).default([]),
  comment: z.string().max(1000).nullable().optional(),
})
export type AppointmentCreate = z.infer<typeof appointmentCreateSchema>

export const appointmentCancelSchema = z.object({
  reason_code: z.enum(CANCEL_REASON_CODES),
  comment: z.string().max(1000).nullable().optional(),
})

export const loginSchema = z.object({
  email: z.string().trim().email('invalid_email'),
  password: z.string().min(1, 'required'),
})
