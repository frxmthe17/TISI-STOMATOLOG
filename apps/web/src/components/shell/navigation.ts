import type { Component } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import type { PermissionCode } from '@tisi/contracts'
import { LayoutDashboard, CalendarDays, Users, Signature, ClipboardList, Wallet, UserCog, BarChart3, Settings, ListChecks } from 'lucide-vue-next'

export interface NavItem {
  id: string; labelKey: string; icon: Component; to: RouteLocationRaw | null
  permission: PermissionCode[]; group: 'today' | 'patients' | 'money' | 'clinic' | 'analytics' | 'bottom'
  /** Экран ещё не реализован в Пилоте-0 — пункт виден как «Скоро». */
  soon?: boolean
}

/** Каталог L1 (navigation-map §2.1), подмножество Пилота-0. */
export const NAV_ITEMS: NavItem[] = [
  { id: 'M01', labelKey: 'nav.dashboard', icon: LayoutDashboard, to: { name: 'dashboard' }, permission: ['dashboard.owner.read', 'appointments.appointment.read'], group: 'today' },
  { id: 'M02', labelKey: 'nav.calendar', icon: CalendarDays, to: { name: 'calendar' }, permission: ['appointments.appointment.read'], group: 'today' },
  { id: 'M03', labelKey: 'nav.unsigned', icon: Signature, to: null, permission: ['medical.record.sign'], group: 'today', soon: true },
  { id: 'M04', labelKey: 'nav.tasks', icon: ListChecks, to: null, permission: ['tasks.task.read'], group: 'today', soon: true },
  { id: 'M05', labelKey: 'nav.patients', icon: Users, to: { name: 'patients.list' }, permission: ['patients.patient.read'], group: 'patients' },
  { id: 'M08', labelKey: 'nav.plans', icon: ClipboardList, to: null, permission: ['treatment.plan.read'], group: 'patients', soon: true },
  { id: 'M10', labelKey: 'nav.finance', icon: Wallet, to: null, permission: ['finance.payment.create', 'finance.invoice.read', 'finance.cash_shift.manage'], group: 'money', soon: true },
  { id: 'M12', labelKey: 'nav.staff', icon: UserCog, to: null, permission: ['staff.employee.read'], group: 'clinic', soon: true },
  { id: 'M17', labelKey: 'nav.reports', icon: BarChart3, to: null, permission: ['reports.operational.read', 'reports.financial.read'], group: 'analytics', soon: true },
  { id: 'M19', labelKey: 'nav.settings', icon: Settings, to: null, permission: ['org.settings.read'], group: 'bottom', soon: true },
]

/** Закреплённые пункты по ролям (navigation-map §3), порядок важен. */
export const PINNED_BY_ROLE: Record<string, string[]> = {
  owner: ['M01', 'M02', 'M05', 'M10', 'M17', 'M12', 'M04', 'M03'],
  admin: ['M01', 'M02', 'M05', 'M10', 'M04', 'M17'],
  doctor: ['M01', 'M02', 'M03', 'M05', 'M08', 'M04'],
}
const ROLE_PRIORITY = ['owner', 'manager', 'doctor', 'admin', 'assistant', 'accountant', 'storekeeper']

/** Подпись M01 зависит от роли: «Сегодня» (A), «Мой день» (D). */
export function dashboardLabelKey(roles: string[]): string {
  if (roles.includes('owner') || roles.includes('manager')) return 'nav.dashboard'
  if (roles.includes('doctor')) return 'nav.myDay'
  return 'nav.today'
}

export function visibleNav(roles: string[], canAny: (codes: PermissionCode[]) => boolean): NavItem[] {
  const primary = ROLE_PRIORITY.find((r) => roles.includes(r)) ?? 'admin'
  const order = [...(PINNED_BY_ROLE[primary] ?? [])]
  for (const r of roles) for (const id of PINNED_BY_ROLE[r] ?? []) if (!order.includes(id)) order.push(id)
  const items = NAV_ITEMS.filter((i) => i.group !== 'bottom' && canAny(i.permission))
  return items.sort((a, b) => (order.indexOf(a.id) + 100 * +(order.indexOf(a.id) < 0)) - (order.indexOf(b.id) + 100 * +(order.indexOf(b.id) < 0))).slice(0, 8)
}
