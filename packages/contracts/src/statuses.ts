// Значения статусов — строго из docs/05-architecture/database-design.md.
export const ORGANIZATION_STATUSES = ['trial', 'active', 'past_due', 'suspended', 'cancelled', 'deleted'] as const
export const SUBSCRIPTION_STATUSES = ['trialing', 'active', 'past_due', 'cancelled', 'expired'] as const
export const MEMBERSHIP_STATUSES = ['invited', 'active', 'suspended', 'left'] as const

export const APPOINTMENT_STATUSES = ['scheduled', 'confirmed', 'arrived', 'in_progress', 'completed', 'no_show', 'cancelled', 'rescheduled'] as const
export const APPOINTMENT_TYPES = ['visit', 'block', 'online_request_hold'] as const
export const APPOINTMENT_SOURCES = ['admin', 'doctor', 'online_booking', 'crm_lead', 'api', 'recall', 'import'] as const
export const CANCEL_REASON_CODES = ['patient_request', 'patient_ill', 'doctor_unavailable', 'clinic', 'duplicate', 'other'] as const
/** Неактивные статусы не участвуют в защите от двойной записи (database-design §8.1, is_active). */
export const INACTIVE_APPOINTMENT_STATUSES = ['cancelled', 'rescheduled', 'no_show'] as const

export const MEDICAL_RECORD_STATUSES = ['draft', 'signed', 'amended', 'entered_in_error'] as const
export const PERFORMED_PROCEDURE_STATUSES = ['performed', 'voided'] as const
export const INVOICE_STATUSES = ['draft', 'issued', 'partially_paid', 'paid', 'cancelled'] as const
export const PAYMENT_STATUSES = ['pending', 'completed', 'failed', 'cancelled'] as const

export const SEX_VALUES = ['male', 'female'] as const
export const PREFERRED_CHANNELS = ['whatsapp', 'sms', 'telegram', 'email', 'none'] as const
export const PATIENT_ALERT_TYPES = ['allergy', 'condition', 'medication', 'warning'] as const
export const PATIENT_ALERT_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number]
export type AppointmentType = (typeof APPOINTMENT_TYPES)[number]
export type AppointmentSource = (typeof APPOINTMENT_SOURCES)[number]
export type CancelReasonCode = (typeof CANCEL_REASON_CODES)[number]
export type MedicalRecordStatus = (typeof MEDICAL_RECORD_STATUSES)[number]
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number]
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]
export type OrganizationStatus = (typeof ORGANIZATION_STATUSES)[number]
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number]
export type Sex = (typeof SEX_VALUES)[number]
export type PreferredChannel = (typeof PREFERRED_CHANNELS)[number]
export type PatientAlertType = (typeof PATIENT_ALERT_TYPES)[number]
export type PatientAlertSeverity = (typeof PATIENT_ALERT_SEVERITIES)[number]
