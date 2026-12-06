import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { AuthMeResponse, LoginResponse, PermissionCode, PermissionScope } from '@tisi/contracts'
import { api, refreshAccessToken } from '@/api/client'
import { tokenStore } from '@/api/token'

const BRANCH_KEY = 'tisi:branch'

export const useSessionStore = defineStore('session', () => {
  const me = ref<AuthMeResponse | null>(null)
  const branchId = ref<string | null>(localStorage.getItem(BRANCH_KEY))

  const isAuthenticated = computed(() => !!me.value)
  const roles = computed(() => me.value?.membership.roles.map((r) => r.code) ?? [])
  const permissions = computed(() => me.value?.permissions ?? {})
  const branch = computed(() => me.value?.branches.find((b) => b.id === branchId.value) ?? me.value?.branches[0] ?? null)
  const employeeId = computed(() => me.value?.membership.employee_id ?? null)

  function can(code: PermissionCode, scope?: PermissionScope): boolean {
    const s = permissions.value[code]
    if (!s) return false
    if (!scope) return true
    const rank = { own: 1, branch: 2, org: 3 }
    return rank[s] >= rank[scope]
  }
  function canAny(codes: PermissionCode[]) { return codes.some((c) => can(c)) }

  async function loadMe() {
    me.value = await api.get<AuthMeResponse>('/auth/me')
    if (!me.value.branches.some((b) => b.id === branchId.value)) setBranch(me.value.branches[0]?.id ?? null)
  }

  /** Восстановление сессии при старте: refresh-cookie → access → /auth/me. */
  async function restore(): Promise<boolean> {
    if (!(await refreshAccessToken())) return false
    try { await loadMe(); return true } catch { return false }
  }

  async function login(email: string, password: string) {
    const res = await api.post<LoginResponse>('/auth/login', { email, password })
    tokenStore.set(res.access_token)
    await loadMe()
    return res
  }

  async function logout() {
    try { await api.post('/auth/logout') } catch { /* выходим локально в любом случае */ }
    clear()
  }

  function clear() {
    tokenStore.set(null)
    me.value = null
  }

  function setBranch(id: string | null) {
    branchId.value = id
    if (id) localStorage.setItem(BRANCH_KEY, id); else localStorage.removeItem(BRANCH_KEY)
  }

  /** Стартовый экран роли (navigation-map §8.12). */
  const startRoute = computed(() => {
    const s = me.value?.membership.ui_preferences.start_screen
    if (s === 'calendar_day') return { name: 'calendar' }
    return { name: 'dashboard' }
  })

  return { me, branchId, branch, employeeId, isAuthenticated, roles, permissions, can, canAny, loadMe, restore, login, logout, clear, setBranch, startRoute }
})
