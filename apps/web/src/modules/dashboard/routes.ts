import type { RouteRecordRaw } from 'vue-router'
export const dashboardRoutes: RouteRecordRaw[] = [
  { path: '/dashboard', name: 'dashboard', component: () => import('./pages/DashboardPage.vue'), meta: { layout: 'app', permission: ['dashboard.owner.read', 'appointments.appointment.read'], titleKey: 'nav.dashboard' } },
]
