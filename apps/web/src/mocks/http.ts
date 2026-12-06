import { HttpResponse, delay } from 'msw'
import { SYSTEM_ROLE_TEMPLATES, type PermissionCode, type PermissionScope, type ProblemDetails } from '@tisi/contracts'
import { getDb, type MockUser } from './db'

export const API = '/api/v1'
const SESSION_KEY = 'tisi:mock-session'

let reqCounter = 0
const requestId = () => `req_mock_${(++reqCounter).toString(36)}`

/** Ответ RFC 9457 (api-specification §1.7). */
export function problem(status: number, code: string, title: string, extra: Partial<ProblemDetails> = {}) {
  const body: ProblemDetails = { type: `https://docs.tisi.kz/errors/${code}`, title, status, code, request_id: requestId(), errors: [], ...extra }
  return HttpResponse.json(body, { status, headers: { 'Content-Type': 'application/problem+json' } })
}

/** Имитация сети: 150–400 мс. */
export async function latency() { await delay(150 + Math.random() * 250) }

/** Мок «refresh-cookie»: httpOnly-cookie в браузере не сымитировать, поэтому сессия мока — в localStorage. */
export function saveMockSession(userId: string | null) {
  if (userId) localStorage.setItem(SESSION_KEY, userId)
  else localStorage.removeItem(SESSION_KEY)
}
export function mockSessionUserId(): string | null { return localStorage.getItem(SESSION_KEY) }

export function tokenFor(user: MockUser) { return `mock.${user.id}.${Date.now()}` }

export function currentUser(request: Request): MockUser | null {
  const auth = request.headers.get('Authorization')
  const m = auth?.match(/^Bearer mock\.([^.]+)\./)
  if (!m) return null
  return getDb().users.find((u) => u.id === m[1]) ?? null
}

/** Эффективные права: объединение шаблонов ролей, берётся самый широкий scope. */
export function permissionsOf(user: MockUser): Partial<Record<PermissionCode, PermissionScope>> {
  const rank: Record<PermissionScope, number> = { own: 1, branch: 2, org: 3 }
  const out: Partial<Record<PermissionCode, PermissionScope>> = {}
  for (const role of user.roles) {
    for (const [code, scope] of Object.entries(SYSTEM_ROLE_TEMPLATES[role]) as [PermissionCode, PermissionScope][]) {
      const cur = out[code]
      if (!cur || rank[scope] > rank[cur]) out[code] = scope
    }
  }
  return out
}

type Guarded = { user: MockUser; perms: Partial<Record<PermissionCode, PermissionScope>> }

/** Проверка аутентификации и права. Возвращает либо контекст, либо готовый ответ-ошибку. */
export function guard(request: Request, permission?: PermissionCode): Guarded | Response {
  const user = currentUser(request)
  if (!user) return problem(401, 'UNAUTHENTICATED', 'Требуется вход')
  const perms = permissionsOf(user)
  if (permission && !perms[permission]) {
    return problem(403, 'FORBIDDEN', 'Недостаточно прав', { details: { required_permission: permission } })
  }
  return { user, perms }
}

/** Курсорная пагинация (api-specification §1.6); курсор мока — base64 смещения. */
export function paginate<T>(items: T[], url: URL) {
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 50), 1), 200)
  const cursor = url.searchParams.get('cursor')
  const offset = cursor ? Number(atob(cursor)) : 0
  const data = items.slice(offset, offset + limit)
  const has_more = offset + limit < items.length
  const meta = url.searchParams.get('include_total') === 'true' ? { total: items.length } : undefined
  return { data, page: { next_cursor: has_more ? btoa(String(offset + limit)) : null, has_more, limit }, ...(meta ? { meta } : {}) }
}
