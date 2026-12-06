import type { PermissionCode, PermissionScope } from './permissions'
import type { AppointmentSource, AppointmentStatus, AppointmentType, CancelReasonCode, OrganizationStatus, PatientAlertSeverity, PatientAlertType, PreferredChannel, Sex, SubscriptionStatus } from './statuses'

/** Деньги — строка с двумя знаками (api-specification §1.5). */
export type Money = string
export type Uuid = string
export type IsoDateTime = string
export type IsoDate = string

export interface ListResponse<T> {
  data: T[]
  page: { next_cursor: string | null; has_more: boolean; limit: number }
  meta?: { total?: number }
}

export interface AuthUser {
  id: Uuid; email: string; first_name: string; last_name: string; middle_name: string | null
  phone: string | null; locale: 'ru' | 'kk' | 'en'; avatar_url: string | null; mfa_enabled: boolean
}

export interface BranchSummary { id: Uuid; name: string; timezone: string }

/** GET /api/v1/auth/me (api/01 §2.13). */
export interface AuthMeResponse {
  user: AuthUser
  session: { id: Uuid; amr: string[]; reauth_valid_until: IsoDateTime | null }
  organization: { id: Uuid; name: string; slug: string; status: OrganizationStatus; default_locale: string; default_timezone: string; currency: 'KZT'; logo_url: string | null }
  membership: {
    id: Uuid
    roles: { id: Uuid; code: string; name: string }[]
    branch_scope: 'all' | Uuid[]
    employee_id: Uuid | null
    ui_preferences: { start_screen?: string; theme?: 'system' | 'light' | 'dark'; density?: 'comfortable' | 'compact' }
  }
  permissions: Partial<Record<PermissionCode, PermissionScope>>
  branches: BranchSummary[]
  subscription: { plan_code: string; status: SubscriptionStatus; trial_ends_at: IsoDateTime | null; current_period_end: IsoDateTime | null; features: string[]; limits: Record<string, unknown> }
  support_session_active: boolean
  memberships: { id: Uuid; organization_id: Uuid; organization_name: string; status: string }[]
}

/** POST /api/v1/auth/login (api/01 §2.4). */
export interface LoginResponse {
  access_token: string; token_type: 'Bearer'; expires_in: number
  user: Pick<AuthUser, 'id' | 'email' | 'first_name' | 'last_name' | 'locale' | 'mfa_enabled'>
  active_organization_id: Uuid
  memberships: { id: Uuid; organization: { id: Uuid; name: string; status: OrganizationStatus }; roles: string[]; status: string }[]
  start_screen: string
}

export interface Employee {
  id: Uuid; first_name: string; last_name: string; middle_name: string | null
  position: string | null; is_doctor: boolean; color: string | null; default_chair_id: Uuid | null
  default_appointment_minutes: number; branch_ids: Uuid[]; archived_at: IsoDateTime | null; version: number
}

export interface Chair { id: Uuid; branch_id: Uuid; room_id: Uuid | null; name: string; is_bookable: boolean; color: string | null }

export interface PatientAlert { id: Uuid; type: PatientAlertType; title: string; severity: PatientAlertSeverity; note: string | null }

export interface MoneyAmount { amount: Money; currency: 'KZT' }
export interface PersonRef { id: Uuid; display_name: string }

/** Элемент списка GET /patients (api/02 §5.1). balance — только при finance.invoice.read. */
export interface PatientListItem {
  id: Uuid; card_number: string; display_name: string; age: number | null; phone_primary: string | null
  last_visit_at: IsoDateTime | null; next_appointment_at: IsoDateTime | null
  primary_doctor: PersonRef | null; balance?: MoneyAmount; tags: { id: Uuid; name: string }[]
  has_medical_alerts: boolean; archived_at: IsoDateTime | null
}

/** Полный объект GET /patients/{id} (api/02 §0.2) + alerts (GET /patients/{id}/alerts, в моке встроены). */
export interface Patient {
  id: Uuid; version: number; card_number: string
  last_name: string; first_name: string; middle_name: string | null
  birth_date: IsoDate | null; age: number | null; sex: Sex | null
  iin_masked: string | null; has_iin: boolean
  phone_primary: string | null; email: string | null; address: string | null
  preferred_locale: string | null; preferred_channel: PreferredChannel | null
  primary_doctor: PersonRef | null; home_branch_id: Uuid | null; photo_url: string | null
  has_medical_alerts: boolean; alerts: PatientAlert[]; notes: string | null
  tags: { id: Uuid; name: string; color: string | null }[]
  balance?: MoneyAmount
  last_visit_at: IsoDateTime | null; next_appointment_at: IsoDateTime | null
  archived_at: IsoDateTime | null; merged_into_patient_id: Uuid | null
  created_at: IsoDateTime; updated_at: IsoDateTime
}

/** Тело POST /patients (api/02 §5.2). */
export interface PatientCreateRequest {
  last_name: string; first_name: string; middle_name?: string | null
  phone?: string | null; birth_date?: IsoDate | null; sex?: Sex | null; iin?: string | null
  email?: string | null; address?: string | null; primary_doctor_id?: Uuid | null
  preferred_locale?: string | null; preferred_channel?: PreferredChannel | null; notes?: string | null
  confirm_not_duplicate?: boolean; duplicate_override_reason?: string | null
}

export interface DuplicateCandidate { patient_id: Uuid; display_name: string; birth_date: IsoDate | null; phone_masked: string | null; score: number; level: 'likely' | 'possible'; reasons: string[] }

export interface AppointmentServiceLine { id: Uuid; service_id: Uuid; name_localized: string; tooth_numbers: number[]; quantity: number; planned_price: Money; currency: 'KZT'; sort: number }

/** Полный объект записи (api/02 §0.1). */
export interface Appointment {
  id: Uuid; version: number; branch_id: Uuid; timezone: string
  type: AppointmentType; status: AppointmentStatus; start: IsoDateTime; end: IsoDateTime
  patient: { id: Uuid; display_name: string; card_number: string; phone_primary: string | null; age: number | null; has_medical_alerts: boolean; has_debt: boolean } | null
  masked: boolean
  doctor: { id: Uuid; display_name: string; color: string | null } | null
  assistant_id: Uuid | null
  chair: { id: Uuid; name: string } | null
  services: AppointmentServiceLine[]
  source: AppointmentSource; title: string | null; comment: string | null; color: string | null
  cancel_reason_code: CancelReasonCode | null; cancel_comment: string | null
  confirmed_at: IsoDateTime | null; arrived_at: IsoDateTime | null; started_at: IsoDateTime | null; completed_at: IsoDateTime | null
  created_at: IsoDateTime; updated_at: IsoDateTime
}

/** Блок записи в сетке GET /appointments/calendar (api/02 §2.1). */
export interface CalendarAppointment {
  id: Uuid; version: number; type: AppointmentType; status: AppointmentStatus; start: IsoDateTime; end: IsoDateTime
  doctor_id: Uuid | null; chair_id: Uuid | null
  patient: { id: Uuid; short_name: string; age: number | null; has_medical_alerts: boolean; has_debt: boolean; is_new: boolean } | null
  masked: boolean; services_short: string[]; services_more: number; source: AppointmentSource; color: string | null; title: string | null
}

export interface CalendarResource { type: 'doctor' | 'chair'; id: Uuid; display_name: string; color: string | null; default_chair_id?: Uuid | null }

export interface CalendarResponse {
  branch: { id: Uuid; timezone: string; working_hours: Record<string, [string, string][]> }
  range: { date_from: IsoDate; date_to: IsoDate }
  resources: CalendarResource[]
  appointments: CalendarAppointment[]
  generated_at: IsoDateTime
}

/** Тело POST /appointments (CAL-002). */
export interface AppointmentCreateRequest {
  type: 'visit'; branch_id: Uuid; patient_id: Uuid; doctor_id: Uuid; chair_id?: Uuid | null
  start: IsoDateTime; end: IsoDateTime; services?: { service_id: Uuid; quantity: number }[]; comment?: string | null
}

export interface ServiceItem { id: Uuid; code: string; name: string; category: string; price: Money; duration_min: number }
