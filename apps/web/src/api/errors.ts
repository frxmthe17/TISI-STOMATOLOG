import type { ErrorCode, ProblemDetails } from '@tisi/contracts'

/** Ошибка API в формате RFC 9457 (api-specification §1.7). Клиент ориентируется на `code`. */
export class ApiError extends Error {
  readonly status: number
  readonly code: ErrorCode | (string & {})
  readonly problem: ProblemDetails | null

  constructor(status: number, problem: ProblemDetails | null) {
    super(problem?.title ?? `HTTP ${status}`)
    this.status = status
    this.code = problem?.code ?? (status === 0 ? 'NETWORK_ERROR' : 'INTERNAL')
    this.problem = problem
  }

  fieldErrors(): Record<string, string> {
    return Object.fromEntries((this.problem?.errors ?? []).map((e) => [e.field, e.code]))
  }
}

export function isApiError(e: unknown, code?: string): e is ApiError {
  return e instanceof ApiError && (!code || e.code === code)
}
