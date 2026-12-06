<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, ArrowLeft, Phone, CalendarPlus } from 'lucide-vue-next'
import { AppAvatar, AppButton, AsyncState, formatPhone, initials, cn } from '@tisi/ui'
import type { PermissionCode } from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { usePageTitle } from '@/composables/usePageTitle'
import { usePatientQuery } from '../api/patients'
import BalanceText from '../components/BalanceText.vue'

/** Каркас карточки пациента: шапка + вкладки (SCR-303…315). */
const props = defineProps<{ id: string }>()
const { t } = useI18n()
const session = useSessionStore()
const q = usePatientQuery(() => props.id)
const p = computed(() => q.data.value)
usePageTitle(() => (p.value ? `${p.value.last_name} ${p.value.first_name}` : null))

const tabs: { name: string; key: string; perm: PermissionCode }[] = [
  { name: 'patients.detail.overview', key: 'overview', perm: 'patients.patient.read' },
  { name: 'patients.detail.chart', key: 'chart', perm: 'dental.chart.read' },
  { name: 'patients.detail.records', key: 'records', perm: 'medical.record.read' },
  { name: 'patients.detail.plans', key: 'plans', perm: 'treatment.plan.read' },
  { name: 'patients.detail.visits', key: 'visits', perm: 'appointments.appointment.read' },
  { name: 'patients.detail.finance', key: 'finance', perm: 'finance.invoice.read' },
  { name: 'patients.detail.profile', key: 'profile', perm: 'patients.patient.read' },
]
const visibleTabs = computed(() => tabs.filter((tab) => session.can(tab.perm)))
const critical = computed(() => p.value?.alerts.filter((a) => a.severity === 'critical' || a.severity === 'high') ?? [])
</script>

<template>
  <div class="flex flex-col">
    <AsyncState :loading="q.isPending.value" :error="q.error.value" :error-title="t('errors.NOT_FOUND')" :retry-label="t('common.retry')" @retry="q.refetch()">
      <template v-if="p">
        <header class="z-sticky border-b tablet:sticky tablet:top-0 border-line-subtle bg-surface px-(--space-page-x) pt-4">
          <RouterLink :to="{ name: 'patients.list' }" class="mb-2 inline-flex items-center gap-1 text-body text-fg-link hover:underline"><ArrowLeft class="size-4" aria-hidden="true" />{{ t('patients.title') }}</RouterLink>
          <div class="flex flex-wrap items-center gap-4">
            <AppAvatar :text="initials(p)" size="lg" />
            <div class="min-w-0 flex-1">
              <h1 class="text-h2 font-bold text-fg">{{ p.last_name }} {{ p.first_name }} {{ p.middle_name }}</h1>
              <p class="flex flex-wrap items-center gap-x-3 text-body text-fg-secondary">
                <span>{{ t('patients.card', { n: p.card_number }) }}</span>
                <span v-if="p.age !== null">{{ t('common.years', { n: p.age }, p.age) }}</span>
                <a v-if="p.phone_primary" :href="`tel:${p.phone_primary}`" class="inline-flex items-center gap-1 tabular hover:text-fg-link"><Phone class="size-3.5" aria-hidden="true" />{{ formatPhone(p.phone_primary) }}</a>
                <BalanceText v-if="p.balance" :amount="p.balance.amount" />
              </p>
            </div>
            <RouterLink v-if="session.can('appointments.appointment.create')" :to="{ name: 'calendar', query: { patient: p.id } }">
              <AppButton variant="primary" :icon="CalendarPlus">{{ t('patients.book') }}</AppButton>
            </RouterLink>
          </div>
          <div v-for="a in critical" :key="a.id" :class="cn('mt-3 flex items-start gap-2 rounded-md border-l-4 px-3 py-2 text-body', a.severity === 'critical' ? 'border-status-danger-stripe bg-status-danger-bg text-status-danger-fg' : 'border-status-warning-stripe bg-status-warning-bg text-status-warning-fg')" role="alert">
            <AlertTriangle class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span><strong>{{ a.title }}</strong><template v-if="a.note"> — {{ a.note }}</template></span>
          </div>
          <nav class="-mb-px mt-3 flex gap-1 overflow-x-auto" :aria-label="t('patients.title')">
            <RouterLink v-for="tab in visibleTabs" :key="tab.key" :to="{ name: tab.name, params: { id } }" custom v-slot="{ href, navigate, isExactActive }">
              <a :href="href" :aria-current="isExactActive ? 'page' : undefined" :class="cn('border-b-2 px-3 py-2.5 text-body font-medium whitespace-nowrap transition-colors duration-(--duration-base) focus-visible:focus-ring', isExactActive ? 'border-line-selected text-fg-link' : 'border-transparent text-fg-secondary hover:text-fg')" @click="navigate">{{ t(`patients.tabs.${tab.key}`) }}</a>
            </RouterLink>
          </nav>
        </header>
        <div class="p-(--space-page-x) py-6">
          <RouterView v-slot="{ Component }"><Transition name="tab" mode="out-in"><component :is="Component" :key="$route.name" :patient="p" /></Transition></RouterView>
        </div>
      </template>
    </AsyncState>
  </div>
</template>
