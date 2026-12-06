// Общие коды ошибок — api-specification §1.7 + дополнения из каталогов модулей.
export const ERROR_CODES = [
  'BAD_REQUEST', 'UNAUTHENTICATED', 'MFA_REQUIRED', 'FORBIDDEN', 'FEATURE_NOT_IN_PLAN', 'SUBSCRIPTION_INACTIVE',
  'NOT_FOUND', 'VERSION_CONFLICT', 'APPOINTMENT_CONFLICT', 'IDEMPOTENCY_KEY_REUSED', 'STATE_CONFLICT',
  'VALIDATION_ERROR', 'BUSINESS_RULE_VIOLATION', 'LOCKED', 'RATE_LIMITED', 'INTERNAL', 'MAINTENANCE',
  'EMAIL_NOT_VERIFIED', 'REAUTH_REQUIRED', 'TOKEN_INVALID', 'MFA_FAILED', 'SUPPORT_SESSION_RESTRICTED',
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

/** RFC 9457 Problem Details, расширенный (api-specification §1.7). */
export interface ProblemDetails {
  type: string
  title: string
  status: number
  code: ErrorCode | (string & {})
  detail?: string
  request_id: string
  errors?: { field: string; code: string; message: string }[]
  details?: Record<string, unknown>
}
