import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import { authRoutes } from '@/modules/auth/routes'
import { dashboardRoutes } from '@/modules/dashboard/routes'
import { patientRoutes } from '@/modules/patients/routes'
import { calendarRoutes } from '@/modules/calendar/routes'
import { installGuards } from './guards'

/** Пути и имена — navigation-map §8 (источник: screen-map). */
const routes: RouteRecordRaw[] = [
  { path: '/', name: 'home', component: { render: () => null } },
  ...authRoutes,
  ...dashboardRoutes,
  ...calendarRoutes,
  ...patientRoutes,
  { path: '/forbidden', name: 'error.403', component: () => import('@/layouts/pages/ForbiddenPage.vue'), meta: { layout: 'blank' } },
  { path: '/:pathMatch(.*)*', name: 'error.404', component: () => import('@/layouts/pages/NotFoundPage.vue'), meta: { layout: 'blank', public: true } },
]

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: (_to, _from, saved) => saved ?? { top: 0 },
})

installGuards(router)
