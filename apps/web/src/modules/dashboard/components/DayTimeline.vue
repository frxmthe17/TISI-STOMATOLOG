<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle } from 'lucide-vue-next'
import { cn, statusMeta } from '@tisi/ui'
import type { Appointment, Chair } from '@tisi/contracts'
import { minutesOfDay, timeIn } from '@/utils/dates'

/**
 * «Лента дня»: кресла × часы, линия «сейчас». Главный визуальный элемент дашборда.
 * Блоки «вырастают» слева направо один раз при загрузке (единственная неинтерактивная анимация экрана).
 */
const props = defineProps<{ appointments: Appointment[]; chairs: Chair[]; tz?: string; nowMin: number; isToday: boolean }>()
const emit = defineEmits<{ open: [id: string] }>()
const { t } = useI18n()

const visible = computed(() => props.appointments.filter((a) => !['cancelled', 'rescheduled'].includes(a.status)))
const range = computed(() => {
  const mins = visible.value.flatMap((a) => [minutesOfDay(a.start, props.tz), minutesOfDay(a.end, props.tz)])
  const from = Math.min(8 * 60, ...mins.map((m) => Math.floor(m / 60) * 60))
  const to = Math.max(20 * 60, ...mins.map((m) => Math.ceil(m / 60) * 60))
  return { from, to, span: to - from }
})
const hours = computed(() => Array.from({ length: range.value.span / 60 + 1 }, (_, i) => range.value.from / 60 + i))
const rows = computed(() => {
  const r = props.chairs.map((c) => ({ id: c.id, name: c.name, items: visible.value.filter((a) => a.chair?.id === c.id) }))
  const none = visible.value.filter((a) => !a.chair)
  if (none.length) r.push({ id: 'none', name: t('dashboard.noChair'), items: none })
  return r
})
const pct = (m: number) => ((m - range.value.from) / range.value.span) * 100
const nowPct = computed(() => (props.isToday && props.nowMin >= range.value.from && props.nowMin <= range.value.to ? pct(props.nowMin) : null))
const order = computed(() => new Map([...visible.value].sort((a, b) => a.start.localeCompare(b.start)).map((a, i) => [a.id, i])))

const TONE: Record<string, string> = {
  neutral: 'bg-surface border-line text-fg', info: 'bg-status-info-bg border-status-info-stripe text-status-info-fg',
  warning: 'bg-status-warning-bg border-status-warning-stripe text-status-warning-fg', accent: 'bg-status-accent-bg border-status-accent-stripe text-status-accent-fg',
  success: 'bg-status-success-bg border-status-success-stripe text-status-success-fg', danger: 'bg-status-danger-bg border-status-danger-stripe text-status-danger-fg',
  muted: 'bg-status-muted-bg border-status-muted-stripe text-status-muted-fg',
}
</script>

<template>
  <div class="relative">
    <div class="grid grid-cols-[6.5rem_1fr] text-caption text-fg-muted">
      <div />
      <div class="relative h-6">
        <span v-for="(h, i) in hours" :key="h" :class="['absolute tabular', i === hours.length - 1 ? '-translate-x-full' : i === 0 ? '' : '-translate-x-1/2']" :style="{ left: `${pct(h * 60)}%` }">{{ String(h).padStart(2, '0') }}</span>
      </div>
    </div>
    <div class="relative">
      <div v-for="row in rows" :key="row.id" class="grid grid-cols-[6.5rem_1fr] items-center border-t border-line-subtle first:border-t-0">
        <div class="truncate py-3 pr-3 text-body font-medium text-fg-secondary">{{ row.name }}</div>
        <div class="relative h-12">
          <span v-for="h in hours.slice(0, -1)" :key="h" class="absolute inset-y-0 w-px bg-line-subtle" :style="{ left: `${pct(h * 60)}%` }" aria-hidden="true" />
          <button
            v-for="a in row.items" :key="a.id" type="button"
            :class="cn('timeline-block absolute inset-y-1.5 flex items-center gap-1 overflow-hidden rounded-md border-l-[3px] px-1.5 text-left text-caption font-medium',
              'transition-[filter,box-shadow] duration-(--duration-fast) hover:shadow-md hover:brightness-[0.97] focus-visible:z-10 focus-visible:focus-ring',
              TONE[statusMeta('appointment', a.status).tone], a.status === 'in_progress' && 'animate-pulse-stripe')"
            :style="{ left: `${pct(minutesOfDay(a.start, tz))}%`, width: `calc(${pct(minutesOfDay(a.end, tz)) - pct(minutesOfDay(a.start, tz))}% - 2px)`, animationDelay: `${Math.min(order.get(a.id) ?? 0, 24) * 18}ms` }"
            :title="`${timeIn(a.start, tz)}–${timeIn(a.end, tz)} ${a.patient?.display_name ?? ''}, ${t(`status.appointment.${a.status}`)}`"
            @click="emit('open', a.id)"
          >
            <AlertTriangle v-if="a.patient?.has_medical_alerts" class="size-3 shrink-0" aria-hidden="true" />
            <span class="truncate">{{ a.patient?.display_name ?? a.title }}</span>
          </button>
        </div>
      </div>
      <div v-if="nowPct !== null" class="pointer-events-none absolute inset-y-0 right-0 left-[6.5rem]" aria-hidden="true">
        <div class="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-(--color-focus-ring)" :style="{ left: `${nowPct}%` }">
          <span class="absolute -top-1 left-1/2 size-2.5 -translate-x-1/2 rounded-full bg-(--color-focus-ring) ring-4 ring-(--color-bg-selected)" />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.timeline-block { transform-origin: left center; animation: grow-in 420ms var(--ease-enter) both; }
@keyframes grow-in { from { transform: scaleX(0); opacity: 0 } to { transform: none; opacity: 1 } }
@media (prefers-reduced-motion: reduce) { .timeline-block { animation: none } }
</style>
