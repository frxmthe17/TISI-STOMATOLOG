<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { refDebounced } from '@vueuse/core'
import { Search, UserPlus, Users, AlertTriangle, SearchX, CalendarPlus, Phone } from 'lucide-vue-next'
import { AppAvatar, AppButton, AsyncState, EmptyState, formatPhone, AppInput, initials } from '@tisi/ui'
import type { Patient } from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { usePageTitle } from '@/composables/usePageTitle'
import { dateIn } from '@/utils/dates'
import { usePatientsInfiniteQuery } from '../api/patients'
import BalanceText from '../components/BalanceText.vue'
import PatientCreateDrawer from '../components/PatientCreateDrawer.vue'

/** SCR-301 (PAT-011). */
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useSessionStore()
usePageTitle(() => t('patients.title'))

const search = ref(typeof route.query.q === 'string' ? route.query.q : '')
const q = refDebounced(search, 300)
const onlyDebt = ref(false)
const filters = computed(() => ({ q: q.value.trim() || undefined, has_debt: onlyDebt.value || undefined }))
const query = usePatientsInfiniteQuery(filters)
const rows = computed(() => query.data.value?.pages.flatMap((p) => p.data) ?? [])
const total = computed(() => query.data.value?.pages[0]?.meta?.total)
const showBalance = computed(() => session.can('finance.invoice.read'))
const canBook = computed(() => session.can('appointments.appointment.create'))
/** Инициалы из «Фамилия И. О.» / «Фамилия Имя». */
const ini = (name: string) => { const [l = '', f = ''] = name.split(/\s+/); return initials({ last_name: l, first_name: f }) }

const createOpen = computed({
  get: () => route.query.new === '1',
  set: (v) => router.replace({ query: { ...route.query, new: v ? '1' : undefined } }),
})
function onCreated(p: Patient) { router.push({ name: 'patients.detail.overview', params: { id: p.id } }) }
function open(id: string) { router.push({ name: session.roles.includes('doctor') && !session.roles.includes('owner') ? 'patients.detail.overview' : 'patients.detail.overview', params: { id } }) }
</script>

<template>
  <div class="flex flex-col gap-4 p-(--space-page-x) py-6">
    <header class="flex flex-wrap items-center gap-3">
      <h1 class="text-h1 font-bold text-fg">{{ t('patients.title') }}</h1>
      <span v-if="total !== undefined" class="rounded-full bg-subtle px-2 text-body text-fg-secondary tabular">{{ total }}</span>
      <div class="flex-1" />
      <AppButton v-if="session.can('patients.patient.create')" variant="primary" :icon="UserPlus" @click="createOpen = true">{{ t('patients.new') }}</AppButton>
    </header>

    <div class="flex flex-wrap items-center gap-3">
      <label class="min-w-64 flex-1 tablet:max-w-md">
        <span class="sr-only">{{ t('common.search') }}</span>
        <AppInput v-model="search" type="search" :icon="Search" clearable :clear-label="t('common.clear')" :placeholder="t('patients.searchPlaceholder')" />
      </label>
      <label v-if="showBalance" class="flex items-center gap-2 text-body text-fg-secondary">
        <input v-model="onlyDebt" type="checkbox" class="size-4 accent-(--color-action-primary-bg)" />{{ t('patients.filterDebt') }}
      </label>
    </div>

    <div class="overflow-hidden rounded-lg border border-line-subtle bg-surface">
      <AsyncState :loading="query.isPending.value" :error="query.error.value" :empty="!rows.length" :error-title="t('patients.loadError')" :retry-label="t('common.retry')" @retry="query.refetch()">
        <template #empty>
          <EmptyState v-if="filters.q || filters.has_debt" :icon="SearchX" :title="t('patients.notFound')" :description="t('patients.notFoundDescription')">
            <AppButton v-if="session.can('patients.patient.create')" :icon="UserPlus" @click="createOpen = true">{{ t('patients.new') }}</AppButton>
          </EmptyState>
          <EmptyState v-else :icon="Users" :title="t('patients.empty')" :description="t('patients.emptyDescription')" />
        </template>
        <div class="overflow-x-auto">
          <table class="w-full min-w-[900px] text-body [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
            <thead class="bg-subtle text-left text-caption font-semibold text-fg-secondary">
              <tr>
                <th class="px-3 py-2.5">{{ t('patients.columns.name') }}</th>
                <th class="px-3 py-2.5">{{ t('patients.columns.card') }}</th>
                <th class="px-3 py-2.5">{{ t('patients.columns.phone') }}</th>
                <th class="px-3 py-2.5">{{ t('patients.columns.lastVisit') }}</th>
                <th class="px-3 py-2.5">{{ t('patients.columns.nextVisit') }}</th>
                <th class="px-3 py-2.5">{{ t('patients.columns.doctor') }}</th>
                <th v-if="showBalance" class="px-3 py-2.5 text-right">{{ t('patients.columns.balance') }}</th>
                <th class="w-20 px-1"><span class="sr-only">{{ t('calendar.actions.title') }}</span></th>
              </tr>
            </thead>
            <tbody v-auto-animate="{ duration: 180 }" class="divide-y divide-line-subtle">
              <tr v-for="p in rows" :key="p.id" class="group h-(--row-h) cursor-pointer transition-colors duration-(--duration-fast) hover:bg-subtle focus-visible:bg-selected focus-visible:outline-none" tabindex="0" @click="open(p.id)" @keydown.enter="open(p.id)">
                <td class="px-3">
                  <div class="flex items-center gap-2.5">
                    <AppAvatar :text="ini(p.display_name)" size="sm" />
                    <span class="max-w-[11rem] truncate font-medium text-fg group-hover:text-fg-link" :title="p.display_name">{{ p.display_name }}</span>
                    <AlertTriangle v-if="p.has_medical_alerts" class="size-4 text-fg-danger" :aria-label="t('patients.alerts')" />
                    <span v-if="p.age !== null" class="text-caption text-fg-muted">{{ t('common.years', { n: p.age }, p.age) }}</span>
                  </div>
                </td>
                <td class="px-3 tabular text-fg-secondary">{{ p.card_number }}</td>
                <td class="px-3 tabular whitespace-nowrap text-fg-secondary">{{ formatPhone(p.phone_primary) }}</td>
                <td class="px-3 text-fg-secondary">{{ p.last_visit_at ? dateIn(p.last_visit_at) : '—' }}</td>
                <td class="px-3 text-fg-secondary">{{ p.next_appointment_at ? dateIn(p.next_appointment_at, undefined, 'd MMM, HH:mm') : '—' }}</td>
                <td class="px-3 text-fg-secondary">{{ p.primary_doctor?.display_name ?? '—' }}</td>
                <td v-if="showBalance" class="px-4 text-right"><BalanceText :amount="p.balance?.amount" /></td>
                <td class="px-1">
                  <div class="flex justify-end gap-0.5 transition-opacity duration-(--duration-fast) [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100">
                    <RouterLink v-if="canBook" :to="{ name: 'calendar', query: { patient: p.id } }" :title="t('patients.book')" :aria-label="`${t('patients.book')}: ${p.display_name}`" class="inline-flex size-8 items-center justify-center rounded-md text-action-ghost hover:bg-action-ghost-hover focus-visible:focus-ring" @click.stop><CalendarPlus class="size-4" aria-hidden="true" /></RouterLink>
                    <a v-if="p.phone_primary" :href="`tel:${p.phone_primary}`" :title="formatPhone(p.phone_primary)" :aria-label="`${t('dashboard.call')}: ${p.display_name}`" class="inline-flex size-8 items-center justify-center rounded-md text-action-ghost hover:bg-action-ghost-hover focus-visible:focus-ring" @click.stop><Phone class="size-4" aria-hidden="true" /></a>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-if="query.hasNextPage.value" class="flex justify-center border-t border-line-subtle p-3">
          <AppButton :loading="query.isFetchingNextPage.value" @click="query.fetchNextPage()">{{ t('common.loadMore') }}</AppButton>
        </div>
      </AsyncState>
    </div>

    <PatientCreateDrawer v-model:visible="createOpen" :initial-query="search" @created="onCreated" />
  </div>
</template>
