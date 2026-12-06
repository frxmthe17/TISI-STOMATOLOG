<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useIntervalFn } from '@vueuse/core'
import { CalendarDays, AlertTriangle, Wallet, PhoneCall, Hourglass, Clock3, SearchX, CheckCheck } from 'lucide-vue-next'
import { AppButton, AsyncState, EmptyState, StatusBadge, cn } from '@tisi/ui'
import type { Appointment, AppointmentStatus } from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { AppointmentDrawer, primaryActionAt, useAppointmentsQuery, useChairsQuery, useChangeStatus } from '@/modules/calendar'
import { greetingKey, humanDate, minutesOfDay, timeIn, todayIn } from '@/utils/dates'
import { usePageTitle } from '@/composables/usePageTitle'
import { useNotify } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import DayTimeline from '../components/DayTimeline.vue'
import NextPatientCard from '../components/NextPatientCard.vue'

/**
 * Дашборд Пилота-0 «Сегодня» (SCR-101/103/104 сведены в один экран).
 * Главное — что происходит сейчас и что сделать: следующий пациент, лента кресел, требующее внимания.
 */
const { t } = useI18n()
const session = useSessionStore()
const notify = useNotify()
const errMsg = useApiErrorMessage()
const tz = computed(() => session.branch?.timezone)
const today = todayIn(tz.value)
usePageTitle(() => t('nav.dashboard'))

const now = ref(new Date())
useIntervalFn(() => { now.value = new Date() }, 30_000)
const nowMin = computed(() => minutesOfDay(now.value.toISOString(), tz.value))

const isDoctorOnly = computed(() => session.roles.includes('doctor') && !session.roles.includes('owner'))
const params = computed(() => ({ date_from: today, date_to: today, limit: 200, ...(isDoctorOnly.value ? { doctor_id: session.employeeId ?? undefined } : {}) }))
const q = useAppointmentsQuery(params)
const chairs = useChairsQuery()
const list = computed<Appointment[]>(() => [...(q.data.value?.data ?? [])].sort((a, b) => a.start.localeCompare(b.start)))
const active = computed(() => list.value.filter((a) => !['cancelled', 'rescheduled'].includes(a.status)))
const unconfirmed = computed(() => active.value.filter((a) => a.status === 'scheduled' && minutesOfDay(a.end, tz.value) > nowMin.value))

// Фильтры списка — те же группы, что в блоке «Требует внимания».
type Chip = 'all' | 'unconfirmed' | 'waiting' | 'inChair' | 'done' | 'missed' | 'debt' | 'alerts'
const FILTERS: Record<Chip, (a: Appointment) => boolean> = {
  all: (a) => !['cancelled', 'rescheduled'].includes(a.status),
  unconfirmed: (a) => a.status === 'scheduled',
  waiting: (a) => a.status === 'arrived',
  inChair: (a) => a.status === 'in_progress',
  done: (a) => a.status === 'completed',
  missed: (a) => ['no_show', 'cancelled'].includes(a.status),
  debt: (a) => !!a.patient?.has_debt && a.status !== 'cancelled',
  alerts: (a) => !!a.patient?.has_medical_alerts && a.status !== 'cancelled',
}
const chip = ref<Chip>('all')
const chips = computed(() => (Object.keys(FILTERS) as Chip[]).map((k) => ({ k, n: list.value.filter(FILTERS[k]).length })).filter((c) => c.k === 'all' || c.n > 0 || c.k === chip.value))
const shown = computed(() => list.value.filter(FILTERS[chip.value]))

const attention = computed(() => {
  const late = active.value.filter((a) => ['scheduled', 'confirmed'].includes(a.status) && minutesOfDay(a.start, tz.value) + 10 < nowMin.value && minutesOfDay(a.end, tz.value) > nowMin.value)
  return [
    { key: 'late', n: late.length, icon: Clock3, tone: 'text-fg-danger', chip: 'unconfirmed' as Chip },
    { key: 'waiting', n: active.value.filter((a) => a.status === 'arrived').length, icon: Hourglass, tone: 'text-fg-warning', chip: 'waiting' as Chip },
    { key: 'unconfirmed', n: unconfirmed.value.length, icon: PhoneCall, tone: 'text-fg-warning', chip: 'unconfirmed' as Chip },
    { key: 'debt', n: active.value.filter(FILTERS.debt).length, icon: Wallet, tone: 'text-fg-warning', chip: 'debt' as Chip },
    { key: 'alerts', n: active.value.filter(FILTERS.alerts).length, icon: AlertTriangle, tone: 'text-fg-danger', chip: 'alerts' as Chip },
  ].filter((x) => x.n > 0)
})
const listEl = ref<HTMLElement>()
function showChip(c: Chip) { chip.value = c; listEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }

const drawerId = ref<string | null>(null)
const statusM = useChangeStatus()
const busyId = ref<string | null>(null)
async function setStatus(a: Appointment, s: AppointmentStatus) {
  busyId.value = a.id
  try { await statusM.mutateAsync({ id: a.id, status: s, version: a.version }); notify.success(t(`status.appointment.${s}`), a.patient?.display_name) }
  catch (e) { notify.error(errMsg(e)) } finally { busyId.value = null }
}
const canStatus = computed(() => session.can('appointments.appointment.status'))
const rowAction = (a: Appointment) => (canStatus.value ? primaryActionAt(a.status, minutesOfDay(a.start, tz.value) - nowMin.value) : undefined)
</script>

<template>
  <div class="mx-auto flex max-w-[1280px] flex-col gap-6 p-(--space-page-x) py-6">
    <header class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="text-h1 font-bold tracking-tight text-fg">{{ t(`dashboard.hello.${greetingKey(tz)}`, { name: session.me?.user.first_name }) }}</h1>
        <p class="mt-1 text-body-lg text-fg-secondary">
          <span class="first-letter:uppercase inline-block">{{ humanDate(today) }}</span>.
          <template v-if="q.data.value">
            {{ t('dashboard.summary', { n: active.length }, active.length) }}<template v-if="unconfirmed.length">, {{ t('dashboard.summaryUnconfirmed', { n: unconfirmed.length }, unconfirmed.length) }}</template>.
          </template>
        </p>
      </div>
      <RouterLink :to="{ name: 'calendar' }" tabindex="-1"><AppButton variant="primary" :icon="CalendarDays">{{ t('dashboard.openCalendar') }}</AppButton></RouterLink>
    </header>

    <AsyncState :loading="q.isPending.value" :error="q.error.value" :error-title="t('calendar.loadError')" :retry-label="t('common.retry')" :skeleton-lines="8" @retry="q.refetch()">
      <div class="grid gap-4 laptop:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <NextPatientCard :appointments="list" :tz="tz" :now-min="nowMin" :busy="!!busyId" @status="setStatus" @open="(id) => (drawerId = id)" />

        <section class="rounded-xl border border-line-subtle bg-surface p-5">
          <h2 class="text-body font-semibold text-fg-secondary">{{ t('dashboard.attention') }}</h2>
          <ul v-if="attention.length" v-auto-animate class="mt-3 flex flex-col">
            <li v-for="x in attention" :key="x.key" class="flex items-center gap-3 border-t border-line-subtle py-2.5 first:border-t-0">
              <component :is="x.icon" :class="cn('size-5 shrink-0', x.tone)" aria-hidden="true" />
              <p class="flex-1 text-body text-fg"><strong class="text-body-lg tabular">{{ x.n }}</strong> {{ t(`dashboard.att.${x.key}`, x.n) }}</p>
              <AppButton size="sm" variant="ghost" @click="showChip(x.chip)">{{ t('dashboard.show') }}</AppButton>
            </li>
          </ul>
          <div v-else class="mt-6 flex items-center gap-3 text-body text-fg-secondary"><CheckCheck class="size-5 text-fg-success" aria-hidden="true" />{{ t('dashboard.attentionNone') }}</div>
        </section>
      </div>

      <section class="mt-4 rounded-xl border border-line-subtle bg-surface p-5">
        <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="text-h3 font-semibold text-fg">{{ t('dashboard.timeline') }}</h2>
          <p class="text-caption text-fg-muted">{{ t('dashboard.timelineHint') }}</p>
        </div>
        <div class="overflow-x-auto"><div class="min-w-[720px]">
          <DayTimeline :appointments="list" :chairs="chairs.data.value ?? []" :tz="tz" :now-min="nowMin" :is-today="true" @open="(id) => (drawerId = id)" />
        </div></div>
      </section>

      <section ref="listEl" class="mt-4 scroll-mt-4 rounded-xl border border-line-subtle bg-surface">
        <div class="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-line-subtle px-5 py-3">
          <h2 class="text-h3 font-semibold text-fg">{{ t('dashboard.list') }}</h2>
          <div role="radiogroup" :aria-label="t('dashboard.list')" class="flex flex-wrap gap-1.5">
            <button
              v-for="c in chips" :key="c.k" type="button" role="radio" :aria-checked="chip === c.k"
              :class="cn('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-body transition-colors duration-(--duration-fast) focus-visible:focus-ring',
                chip === c.k ? 'border-transparent bg-action-primary text-fg-on-accent' : 'border-line bg-surface text-fg-secondary hover:border-fg-muted hover:text-fg')"
              @click="chip = c.k"
            >{{ t(`dashboard.chips.${c.k}`) }}<span :class="cn('tabular text-caption', chip === c.k ? 'opacity-80' : 'text-fg-muted')">{{ c.n }}</span></button>
          </div>
        </div>
        <EmptyState v-if="!shown.length" :icon="SearchX" :title="t('dashboard.emptyFilter')" :description="t('dashboard.emptyFilterHint')">
          <AppButton @click="chip = 'all'">{{ t('dashboard.showAll') }}</AppButton>
        </EmptyState>
        <ul v-else v-auto-animate="{ duration: 180 }" class="divide-y divide-line-subtle">
          <li
            v-for="a in shown" :key="a.id"
            :class="cn('group flex cursor-pointer items-center gap-4 px-5 py-3 transition-colors duration-(--duration-fast) hover:bg-subtle', a.status === 'completed' && 'text-fg-muted')"
            @click="drawerId = a.id"
          >
            <span :class="cn('w-24 shrink-0 text-body font-semibold tabular', minutesOfDay(a.end, tz) < nowMin && !['arrived', 'in_progress'].includes(a.status) ? 'text-fg-muted' : 'text-fg')">{{ timeIn(a.start, tz) }}–{{ timeIn(a.end, tz) }}</span>
            <div class="min-w-0 flex-1">
              <p class="flex items-center gap-1.5">
                <button type="button" class="truncate font-medium text-fg hover:text-fg-link focus-visible:focus-ring" @click.stop="drawerId = a.id">{{ a.patient?.display_name ?? a.title }}</button>
                <AlertTriangle v-if="a.patient?.has_medical_alerts" class="size-3.5 shrink-0 text-fg-danger" :aria-label="t('calendar.alerts')" />
                <Wallet v-if="a.patient?.has_debt" class="size-3.5 shrink-0 text-fg-warning" :aria-label="t('calendar.debt')" />
              </p>
              <p class="truncate text-caption text-fg-muted">{{ [a.services.map((s) => s.name_localized).join(', '), a.doctor?.display_name, a.chair?.name].filter(Boolean).join(', ') }}</p>
            </div>
            <AppButton
              v-if="rowAction(a)" size="sm"
              class="[@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:focus-visible:opacity-100"
              :loading="busyId === a.id" @click.stop="setStatus(a, rowAction(a)!)"
            >{{ t(`calendar.actions.${rowAction(a)}`) }}</AppButton>
            <StatusBadge entity="appointment" :value="a.status" :label="t(`status.appointment.${a.status}`)" />
          </li>
        </ul>
      </section>
    </AsyncState>
    <AppointmentDrawer v-model:id="drawerId" />
  </div>
</template>
