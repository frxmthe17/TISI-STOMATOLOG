import type { RouteRecordRaw } from 'vue-router'
export const patientRoutes: RouteRecordRaw[] = [
  { path: '/patients', name: 'patients.list', component: () => import('./pages/PatientsListPage.vue'), meta: { layout: 'app', permission: ['patients.patient.read'], titleKey: 'patients.title' } },
  {
    path: '/patients/:id', component: () => import('./pages/PatientShell.vue'), props: true,
    meta: { layout: 'app', permission: ['patients.patient.read'] },
    children: [
      { path: '', name: 'patients.detail.overview', component: () => import('./pages/PatientOverviewTab.vue'), meta: { layout: 'app', permission: ['patients.patient.read'] } },
      { path: 'visits', name: 'patients.detail.visits', component: () => import('./pages/PatientVisitsTab.vue'), meta: { layout: 'app', permission: ['appointments.appointment.read'] } },
      { path: 'profile', name: 'patients.detail.profile', component: () => import('./pages/PatientProfileTab.vue'), meta: { layout: 'app', permission: ['patients.patient.read'] } },
      { path: 'chart', name: 'patients.detail.chart', component: () => import('@/modules/dental-chart/pages/ChartTab.vue'), meta: { layout: 'app', permission: ['dental.chart.read'] } },
      { path: 'records', name: 'patients.detail.records', component: () => import('@/modules/records/RecordsTab.vue'), meta: { layout: 'app', permission: ['medical.record.read'] } },
      { path: 'plans', name: 'patients.detail.plans', component: () => import('./pages/PatientPlaceholderTab.vue'), meta: { layout: 'app', permission: ['treatment.plan.read'] } },
      { path: 'finance', name: 'patients.detail.finance', component: () => import('./pages/PatientPlaceholderTab.vue'), meta: { layout: 'app', permission: ['finance.invoice.read'] } },
    ],
  },
]
