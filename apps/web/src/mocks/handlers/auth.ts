import { http, HttpResponse } from 'msw'
import type { AuthMeResponse, LoginResponse } from '@tisi/contracts'
import { getDb, type MockUser } from '../db'
import { API, currentUser, latency, mockSessionUserId, permissionsOf, problem, saveMockSession, tokenFor } from '../http'

const ROLE_NAMES: Record<string, string> = { owner: 'Владелец', admin: 'Администратор', doctor: 'Врач' }
const startScreen = (u: MockUser) => (u.roles.includes('owner') ? 'dashboard' : u.roles.includes('doctor') ? 'my_day' : 'calendar_day')

function me(user: MockUser): AuthMeResponse {
  const db = getDb()
  return {
    user: { id: user.id, email: user.email, first_name: user.first_name, last_name: user.last_name, middle_name: null, phone: null, locale: 'ru', avatar_url: null, mfa_enabled: false },
    session: { id: 'mock-session', amr: ['pwd'], reauth_valid_until: null },
    organization: { ...db.organization, status: 'trial', default_locale: 'ru', default_timezone: 'Asia/Almaty', currency: 'KZT', logo_url: null },
    membership: {
      id: `m-${user.id}`, roles: user.roles.map((r) => ({ id: `r-${r}`, code: r, name: ROLE_NAMES[r] ?? r })),
      branch_scope: 'all', employee_id: user.employee_id, ui_preferences: { start_screen: startScreen(user), theme: 'system', density: 'comfortable' },
    },
    permissions: permissionsOf(user),
    branches: db.branches.map((b) => ({ id: b.id, name: b.name, timezone: b.timezone })),
    subscription: { plan_code: 'pilot', status: 'trialing', trial_ends_at: null, current_period_end: null, features: [], limits: {} },
    support_session_active: false,
    memberships: [{ id: `m-${user.id}`, organization_id: db.organization.id, organization_name: db.organization.name, status: 'active' }],
  }
}

export const authHandlers = [
  http.post(`${API}/auth/login`, async ({ request }) => {
    await latency()
    const body = (await request.json()) as { email?: string; password?: string }
    const user = getDb().users.find((u) => u.email.toLowerCase() === body.email?.trim().toLowerCase())
    // Единый ответ на неверную пару, без подсказки, что именно неверно (AUTH-003).
    if (!user || user.password !== body.password) return problem(401, 'UNAUTHENTICATED', 'Неверный email или пароль')
    saveMockSession(user.id)
    const res: LoginResponse = {
      access_token: tokenFor(user), token_type: 'Bearer', expires_in: 900,
      user: { id: user.id, email: user.email, first_name: user.first_name, last_name: user.last_name, locale: 'ru', mfa_enabled: false },
      active_organization_id: getDb().organization.id,
      memberships: [{ id: `m-${user.id}`, organization: { id: getDb().organization.id, name: getDb().organization.name, status: 'trial' }, roles: user.roles, status: 'active' }],
      start_screen: startScreen(user),
    }
    return HttpResponse.json(res)
  }),

  http.post(`${API}/auth/refresh`, async () => {
    await latency()
    const id = mockSessionUserId()
    const user = id ? getDb().users.find((u) => u.id === id) : null
    if (!user) return problem(401, 'UNAUTHENTICATED', 'Сессия истекла')
    return HttpResponse.json({ access_token: tokenFor(user), token_type: 'Bearer', expires_in: 900 })
  }),

  http.get(`${API}/auth/me`, async ({ request }) => {
    await latency()
    const user = currentUser(request)
    if (!user) return problem(401, 'UNAUTHENTICATED', 'Требуется вход')
    return HttpResponse.json(me(user))
  }),

  http.post(`${API}/auth/logout`, async () => {
    saveMockSession(null)
    return new HttpResponse(null, { status: 204 })
  }),
]
