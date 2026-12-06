import type { RouteRecordRaw } from 'vue-router'
export const calendarRoutes: RouteRecordRaw[] = [
  { path: '/calendar', name: 'calendar', component: () => import('./pages/CalendarPage.vue'), meta: { layout: 'app', permission: ['appointments.appointment.read'], titleKey: 'calendar.title' } },
]
