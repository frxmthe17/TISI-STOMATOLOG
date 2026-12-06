<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Phone, Wallet, CalendarCheck2 } from 'lucide-vue-next'
import { AppButton, StatusBadge, formatPhone } from '@tisi/ui'
import type { Appointment, AppointmentStatus } from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { minutesOfDay, timeIn } from '@/utils/dates'
import { NEXT_STATUS, primaryActionAt } from '@/modules/calendar'

/** Фокус-карточка: кто сейчас в кресле / ждёт / следующий. Действия — без перехода в календарь. */
const props = defineProps<{ appointments: Appointment[]; tz?: string; nowMin: number; busy?: boolean }>()
const emit = defineEmits<{ status: [a: Appointment, s: AppointmentStatus]; open: [id: string] }>()
const { t } = useI18n()
const session = useSessionStore()

const sorted = computed(() => [...props.appointments].sort((a, b) => a.start.localeCompare(b.start)))
const focus = computed(() => {
  const by = (s: AppointmentStatus) => sorted.value.find((a) => a.status === s)
  const ip = by('in_progress'); if (ip) return { a: ip, kind: 'in_progress' as const }
  const ar = by('arrived'); if (ar) return { a: ar, kind: 'arrived' as const }
  const nx = sorted.value.find((a) => ['scheduled', 'confirmed'].includes(a.status) && minutesOfDay(a.end, props.tz) > props.nowMin)
  return nx ? { a: nx, kind: 'next' as const } : null
})
const queue = computed(() => (focus.value ? sorted.value.filter((a) => ['scheduled', 'confirmed'].includes(a.status) && a.start > focus.value!.a.start).length : 0))
const timing = computed(() => {
  if (!focus.value) return ''
  const { a, kind } = focus.value
  const start = minutesOfDay(a.start, props.tz)
  if (kind === 'in_progress') return t('dashboard.started', { n: Math.max(0, props.nowMin - minutesOfDay(a.started_at ?? a.start, props.tz)) })
  if (kind === 'arrived') return t('dashboard.waiting', { n: Math.max(0, props.nowMin - minutesOfDay(a.arrived_at ?? a.start, props.tz)) })
  const d = start - props.nowMin
  return d >= 0 ? (d <= 180 ? t('dashboard.inMinutes', { n: d }) : '') : t('dashboard.late', { n: -d })
})
const late = computed(() => focus.value?.kind === 'next' && minutesOfDay(focus.value.a.start, props.tz) < props.nowMin)
const canStatus = computed(() => session.can('appointments.appointment.status'))
const primary = computed(() => (focus.value && canStatus.value ? primaryActionAt(focus.value.a.status, minutesOfDay(focus.value.a.start, props.tz) - props.nowMin) : undefined))
const secondary = computed(() => (focus.value && canStatus.value ? NEXT_STATUS[focus.value.a.status].filter((s) => s !== primary.value && (s === 'confirmed' || s === 'arrived')) : []))
</script>

<template>
  <section class="relative overflow-hidden rounded-xl border border-line-subtle bg-surface p-5" aria-live="polite">
    <template v-if="focus">
      <div class="flex items-center justify-between gap-3">
        <h2 class="text-body font-semibold text-fg-secondary">{{ t(`dashboard.focus.${focus.kind}`) }}</h2>
        <StatusBadge entity="appointment" :value="focus.a.status" :label="t(`status.appointment.${focus.a.status}`)" />
      </div>
      <Transition name="tab" mode="out-in">
        <div :key="focus.a.id + focus.a.status" class="mt-3">
          <div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <p class="text-[3.25rem] leading-none font-semibold tracking-tight text-fg tabular">{{ timeIn(focus.a.start, tz) }}</p>
            <p :class="['text-body-lg font-medium', late ? 'text-fg-danger' : 'text-fg-link']">{{ timing }}</p>
          </div>
          <div class="mt-4 flex items-center gap-2">
            <button type="button" class="truncate text-h2 font-semibold text-fg hover:text-fg-link hover:underline focus-visible:focus-ring" @click="emit('open', focus.a.id)">{{ focus.a.patient?.display_name ?? focus.a.title }}</button>
            <span v-if="focus.a.patient?.age != null" class="text-body text-fg-muted">{{ t('common.years', { n: focus.a.patient.age }, focus.a.patient.age) }}</span>
            <AlertTriangle v-if="focus.a.patient?.has_medical_alerts" class="size-4 shrink-0 text-fg-danger" :aria-label="t('calendar.alerts')" />
            <Wallet v-if="focus.a.patient?.has_debt" class="size-4 shrink-0 text-fg-warning" :aria-label="t('calendar.debt')" />
          </div>
          <p class="mt-1 text-body text-fg-secondary">
            {{ focus.a.services.map((s) => s.name_localized).join(', ') || t('common.notSpecified') }}
          </p>
          <p class="text-body text-fg-muted">{{ [focus.a.doctor?.display_name, focus.a.chair?.name].filter(Boolean).join(', ') }}</p>
          <div class="mt-5 flex flex-wrap gap-2">
            <AppButton v-if="primary" variant="primary" :loading="busy" @click="emit('status', focus.a, primary)">{{ t(`calendar.actions.${primary}`) }}</AppButton>
            <AppButton v-for="s in secondary" :key="s" :disabled="busy" @click="emit('status', focus.a, s)">{{ t(`calendar.actions.${s}`) }}</AppButton>
            <a v-if="focus.a.patient?.phone_primary" :href="`tel:${focus.a.patient.phone_primary}`" class="inline-flex h-(--control-h) items-center gap-2 rounded-md px-3 text-body font-medium text-action-ghost transition-colors duration-(--duration-fast) hover:bg-action-ghost-hover focus-visible:focus-ring" :title="formatPhone(focus.a.patient.phone_primary)">
              <Phone class="size-4" aria-hidden="true" />{{ t('dashboard.call') }}
            </a>
            <RouterLink v-if="focus.a.patient" :to="{ name: 'patients.detail.overview', params: { id: focus.a.patient.id } }" class="inline-flex h-(--control-h) items-center rounded-md px-3 text-body font-medium text-action-ghost transition-colors duration-(--duration-fast) hover:bg-action-ghost-hover focus-visible:focus-ring">{{ t('dashboard.card') }}</RouterLink>
          </div>
          <p v-if="queue" class="mt-4 text-caption text-fg-muted">{{ t('dashboard.queue', { n: queue }, queue) }}</p>
        </div>
      </Transition>
    </template>
    <div v-else class="flex h-full flex-col items-start justify-center gap-2 py-6">
      <CalendarCheck2 class="size-8 text-fg-success" aria-hidden="true" />
      <h2 class="text-h3 font-semibold text-fg">{{ t('dashboard.focus.none') }}</h2>
      <p class="text-body text-fg-secondary">{{ t('dashboard.noneHint') }}</p>
    </div>
  </section>
</template>
