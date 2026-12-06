<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Link2 } from 'lucide-vue-next'
import { AppButton, cn } from '@tisi/ui'
import { isPrimary, type ChartState, type DentalChartEventInput, type ToothState } from '@tisi/contracts'
import { archRange } from '../lib/geometry'
import { entriesOf } from '../lib/view'

/**
 * Мост (DENT-007): выделите зубы подряд в одной челюсти (Shift-клик). Крайние — опоры, отсутствующие — промежуточные;
 * роль любого зуба можно переключить. Мост сохраняется одной конструкцией и аннулируется целиком.
 */
const props = defineProps<{ selected: number[]; teeth: Map<number, ToothState>; mode: ChartState; pending: boolean }>()
const emit = defineEmits<{ submit: [p: { events: Omit<DentalChartEventInput, 'client_event_id'>[]; teeth: number[]; label: string }] }>()
const { t } = useI18n()

/** Выбор подходит, если это непрерывный участок дуги постоянных зубов из ≥ 3 зубов. */
const span = computed(() => {
  const s = props.selected
  if (s.length < 3 || s.some(isPrimary)) return null
  const r = archRange(Math.min(...s), Math.max(...s)) ?? archRange(s[0]!, s.at(-1)!)
  const full = r && archRange(r[0]!, r.at(-1)!)
  if (!(full && full.length === s.length && full.every((x) => s.includes(x)))) return null
  // Уже сохранённый мост на этих зубах в том же состоянии — второй раз не предлагаем.
  const c = props.teeth.get(full[0]!)?.construction
  return c && c.state === props.mode && full.every((n) => props.teeth.get(n)?.construction?.id === c.id) ? null : full
})
const roles = ref<Record<number, 'abutment' | 'pontic'>>({})
watch(span, (sp) => {
  roles.value = Object.fromEntries((sp ?? []).map((n, i) => [n, i === 0 || i === sp!.length - 1 ? 'abutment' : props.teeth.get(n)?.is_present === false ? 'pontic' : 'abutment']))
}, { immediate: true })
const valid = computed(() => {
  const v = Object.values(roles.value)
  return v.filter((r) => r === 'abutment').length >= 2 && v.includes('pontic')
})
function toggle(n: number) { roles.value[n] = roles.value[n] === 'abutment' ? 'pontic' : 'abutment' }

function submit() {
  if (!span.value || !valid.value) return
  const evType = props.mode === 'planned' ? 'plan' : props.mode === 'completed' ? 'procedure' : 'observation'
  const events = span.value.map((n) => {
    const code = roles.value[n] === 'abutment' ? 'bridge_abutment' : 'bridge_pontic'
    const plan = props.mode === 'completed' ? entriesOf(props.teeth.get(n)).find((e) => e.state === 'planned' && e.code === code) : undefined
    return { tooth: n, surfaces: null, root: null, condition_code: code, state: props.mode, event_type: evType, construction_role: roles.value[n], supersedes_event_id: plan?.event_id ?? null } as Omit<DentalChartEventInput, 'client_event_id'>
  })
  emit('submit', { events, teeth: span.value, label: `${t('chart.bridge.title')} ${span.value[0]}–${span.value.at(-1)} · ${t(`chart.mode.${props.mode}`)}` })
}
</script>

<template>
  <section v-if="span" class="flex flex-col gap-2 rounded-lg border border-line-subtle bg-subtle p-3">
    <h3 class="flex items-center gap-1.5 text-body font-semibold text-fg"><Link2 class="size-4 text-(--chart-prosthetic)" aria-hidden="true" />{{ t('chart.bridge.title') }} {{ span[0] }}–{{ span.at(-1) }}</h3>
    <p class="text-caption text-fg-muted">{{ t('chart.bridge.hint') }}</p>
    <div class="flex flex-wrap gap-1">
      <button v-for="n in span" :key="n" type="button" :aria-pressed="roles[n] === 'pontic'"
        :class="cn('flex min-w-11 flex-col items-center rounded-md border px-1.5 py-1 text-caption transition-colors duration-(--duration-fast)', roles[n] === 'abutment' ? 'border-(--chart-prosthetic) bg-surface text-fg' : 'border-dashed border-line bg-transparent text-fg-secondary')"
        :title="t('chart.bridge.toggle')" @click="toggle(n)">
        <span class="font-semibold tabular">{{ n }}</span>
        <span>{{ t(`chart.bridge.role.${roles[n]}`) }}</span>
      </button>
    </div>
    <p v-if="!valid" class="text-caption text-fg-warning">{{ t('chart.bridge.invalid') }}</p>
    <AppButton size="sm" variant="primary" :icon="Link2" :disabled="!valid" :loading="pending" @click="submit">{{ t('chart.bridge.save') }}</AppButton>
  </section>
</template>
