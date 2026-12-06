<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { AlertTriangle, Globe, Sparkles, Wallet } from 'lucide-vue-next'
import { statusMeta, cn } from '@tisi/ui'
import type { CalendarAppointment } from '@tisi/contracts'
import { timeIn } from '@/utils/dates'

/** Содержимое блока записи (design-system §10.1, PRD 02 §1.4). */
const props = defineProps<{ a: CalendarAppointment; compact: boolean; highlight?: boolean }>()
const { t } = useI18n()
const meta = computed(() => statusMeta('appointment', props.a.status))
const stripe: Record<string, string> = {
  neutral: 'border-l-transparent', info: 'border-l-status-info-stripe', warning: 'border-l-status-warning-stripe', accent: 'border-l-status-accent-stripe',
  success: 'border-l-status-success-stripe', danger: 'border-l-status-danger-stripe', muted: 'border-l-status-muted-stripe',
}
</script>

<template>
  <div :class="cn('flex h-full flex-col overflow-hidden rounded-sm border border-line border-l-4 bg-surface px-1.5 py-0.5 text-left text-caption text-fg shadow-xs transition-shadow duration-(--duration-fast) hover:shadow-md',
    highlight && 'animate-highlight ring-2 ring-(--color-border-selected)',
    stripe[meta.tone], a.status === 'completed' && 'opacity-60', a.status === 'in_progress' && 'animate-pulse-stripe', a.status === 'no_show' && 'bg-status-danger-bg')">
    <div class="flex items-center gap-1">
      <component :is="meta.icon" class="size-3 shrink-0 text-fg-secondary" :aria-label="t(`status.appointment.${a.status}`)" />
      <span class="font-semibold tabular">{{ timeIn(a.start) }}</span>
      <span :class="cn('truncate font-medium', meta.strike && 'line-through')">{{ a.patient?.short_name ?? a.title }}</span>
      <AlertTriangle v-if="a.patient?.has_medical_alerts" class="size-3 shrink-0 text-fg-danger" :aria-label="t('calendar.alerts')" />
      <Wallet v-if="a.patient?.has_debt" class="size-3 shrink-0 text-fg-warning" :aria-label="t('calendar.debt')" />
      <Sparkles v-if="a.patient?.is_new" class="size-3 shrink-0 text-fg-link" :aria-label="t('calendar.new')" />
      <Globe v-if="a.source === 'online_booking'" class="size-3 shrink-0 text-fg-muted" aria-hidden="true" />
    </div>
    <p v-if="!compact" class="truncate text-fg-secondary">{{ a.services_short.join(', ') }}<template v-if="a.services_more"> +{{ a.services_more }}</template></p>
  </div>
</template>
