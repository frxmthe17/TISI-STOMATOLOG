<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useMediaQuery } from '@vueuse/core'
import { Camera, Eye } from 'lucide-vue-next'
import { cn } from '@tisi/ui'
import { isUpper, toothName, type DentitionView, type Surface, type ToothState } from '@tisi/contracts'
import { chartRows, toothShape } from '../lib/geometry'
import { describe, entriesOf, visibleState, type Layers } from '../lib/view'
import ToothGlyph from './ToothGlyph.vue'
import SurfaceDiagram from './SurfaceDiagram.vue'

/**
 * Формула (SCR-306). Десктоп/планшет — две дуги, ширина зуба в долях (`flex-grow` = ширина силуэта), поэтому 18–28 всегда влезают.
 * Телефон (< 768 px) — четыре квадранта по 8 зубов друг под другом: без горизонтальной прокрутки.
 * Прикус: постоянный, молочный (51–85) или смешанный — молочные ряды внутри дуг, под своими постоянными (DENT-BR-01).
 */
const props = defineProps<{ teeth: ToothState[]; dentition: DentitionView; layers: Layers; selected: number[]; surfaces: Surface[]; changed?: Set<number>; readOnly?: boolean; arches?: boolean }>()
const emit = defineEmits<{ select: [tooth: number, mode: 'single' | 'range' | 'toggle']; toggleSurface: [tooth: number, s: Surface]; clear: [] }>()
const { t } = useI18n()
const byTooth = computed(() => new Map(props.teeth.map((x) => [x.tooth, x])))
const narrow = useMediaQuery('(max-width: 767px)')
/** `arches` — всегда две дуги (печать). */
const quadrantMode = computed(() => !props.arches && narrow.value)
const focused = ref<number>(props.selected[0] ?? 16)
const root = ref<HTMLElement>()

const rows = computed(() => chartRows(props.dentition, quadrantMode.value).map((r) => ({ ...r, label: t(quadrantMode.value ? `chart.quadrant.${r.key}` : `chart.row.${r.key}`) })))
const firstLower = computed(() => rows.value.findIndex((r) => r.jaw === 'lower'))

/** Мост: перемычка к соседу по ряду, если он в той же конструкции и конструкция видна в текущих слоях. */
function bridgeSide(n: number, row: number[], dir: -1 | 1) {
  const c = byTooth.value.get(n)?.construction
  if (!c || !visibleState(c.state, props.layers)) return false
  const nb = row[row.indexOf(n) + dir]
  return nb !== undefined && byTooth.value.get(nb)?.construction?.id === c.id
}

function label(n: number) {
  const st = byTooth.value.get(n)
  const items = entriesOf(st).filter((e) => visibleState(e.state, props.layers)).map((e) => `${describe(e)} (${t(`chart.state.${e.state}`)})`)
  return `${n}, ${toothName(n)}${st && !st.is_present ? `, ${t('chart.absent')}` : ''}${items.length ? `: ${items.join('; ')}` : ''}`
}
const hasPlan = (n: number) => props.layers.planned && (byTooth.value.get(n)?.planned.length ?? 0) > 0
const hasDone = (n: number) => props.layers.completed && entriesOf(byTooth.value.get(n)).some((e) => e.state === 'completed')
const watch = (n: number) => entriesOf(byTooth.value.get(n)).some((e) => e.code === 'watch' && visibleState(e.state, props.layers))

function onClick(n: number, e: MouseEvent) {
  focused.value = n
  emit('select', n, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'single')
}
/** Стрелки — по дуге (navigation-map §7.3), ↑/↓ — на другую челюсть, Enter — выбрать, пробел — добавить к выбору. */
async function onKey(e: KeyboardEvent, n: number) {
  const ri = rows.value.findIndex((r) => r.teeth.includes(n))
  const row = rows.value[ri]!.teeth, i = row.indexOf(n)
  /** Соседний ряд: зуб на той же доле ширины ряда. */
  const vertical = (to: number) => { const r = rows.value[to]?.teeth; return r ? r[Math.round((i / Math.max(1, row.length - 1)) * (r.length - 1))] : undefined }
  let next: number | undefined
  if (e.key === 'ArrowRight') next = row[Math.min(i + 1, row.length - 1)]
  else if (e.key === 'ArrowLeft') next = row[Math.max(i - 1, 0)]
  else if (e.key === 'ArrowDown') next = vertical(ri + 1)
  else if (e.key === 'ArrowUp') next = vertical(ri - 1)
  else if (e.key === 'Enter') { e.preventDefault(); emit('select', n, e.shiftKey ? 'range' : 'single'); return }
  else if (e.key === ' ') { e.preventDefault(); emit('select', n, 'toggle'); return }
  else if (e.key === 'Escape') { emit('clear'); return }
  if (next === undefined) return
  e.preventDefault(); focused.value = next
  await nextTick(); root.value?.querySelector<HTMLElement>(`[data-tooth="${next}"]`)?.focus()
}
</script>

<template>
  <div ref="root" class="relative flex flex-col gap-1 select-none" role="grid" :aria-label="t('chart.title')">
    <template v-for="(row, ri) in rows" :key="row.key">
      <p v-if="quadrantMode" :class="cn('mt-2 text-caption font-semibold first:mt-0', row.primary ? 'text-(--chart-other)' : 'text-fg-secondary')">{{ row.label }}</p>
      <div v-else class="sr-only">{{ row.label }}</div>
      <div v-if="!quadrantMode && ri === firstLower && ri > 0" class="relative my-1 border-t border-dashed border-line" aria-hidden="true" />
      <div role="row" :class="cn('relative flex items-stretch', row.primary && 'chart-primary-row')">
        <div v-if="!quadrantMode" class="pointer-events-none absolute inset-y-0 left-1/2 border-l border-dashed border-line" aria-hidden="true" />
        <div v-if="row.padL" :style="{ flex: `${row.padL} 1 0` }" aria-hidden="true" class="flex items-center justify-end pr-1">
          <span v-if="row.primary && !quadrantMode" class="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-medium text-fg-muted">{{ t('chart.primaryShort') }}</span>
        </div>
        <div
          v-for="n in row.teeth" :key="n" role="gridcell" :data-tooth="n"
          :tabindex="n === focused ? 0 : -1" :aria-selected="selected.includes(n)" :aria-label="label(n)"
          :style="{ flex: `${toothShape(n).w} 1 0` }"
          :class="cn('group relative flex min-w-0 cursor-pointer flex-col items-center gap-1 rounded-md px-[1px] py-1 outline-none transition-colors duration-(--duration-fast)',
            'hover:bg-subtle focus-visible:ring-2 focus-visible:ring-(--color-focus-ring)',
            selected.includes(n) && 'bg-selected ring-1 ring-(--color-border-selected) hover:bg-selected',
            (isUpper(n) ? 'flex-col' : 'flex-col-reverse'))"
          @click="onClick(n, $event)" @keydown="onKey($event, n)" @focus="focused = n"
        >
          <span :class="cn('relative flex items-center gap-0.5 text-caption font-semibold tabular leading-none', byTooth.get(n)?.is_present === false ? 'text-fg-disabled' : selected.includes(n) ? 'text-fg-link' : 'text-fg-secondary')">
            {{ n }}
            <span v-if="hasPlan(n)" class="rounded-xs bg-status-warning-bg px-0.5 text-[9px] text-status-warning-fg" :title="t('chart.state.planned')">{{ t('chart.planBadge') }}</span>
            <Eye v-if="watch(n)" class="size-2.5 text-(--chart-other)" aria-hidden="true" />
            <Camera v-if="byTooth.get(n)?.has_files" class="size-2.5 text-fg-muted" :aria-label="t('chart.hasFiles')" />
            <span v-if="changed?.has(n)" class="absolute -top-1 -right-2 size-2 rounded-full bg-(--color-focus-ring) ring-2 ring-surface" :title="t('chart.changedSince')" />
          </span>
          <div class="relative w-full">
            <ToothGlyph :tooth="n" :state="byTooth.get(n)" :layers="layers" :bridge-left="bridgeSide(n, row.teeth, -1)" :bridge-right="bridgeSide(n, row.teeth, 1)" />
            <span v-if="hasDone(n)" class="absolute right-0.5 size-1.5 rounded-full bg-fg-success" :class="isUpper(n) ? 'bottom-0.5' : 'top-0.5'" :title="t('chart.state.completed')" />
          </div>
          <SurfaceDiagram
            :tooth="n" :state="byTooth.get(n)" :layers="layers"
            :selected="selected.length === 1 && selected[0] === n ? surfaces : []" :interactive="!readOnly"
            @toggle="(s) => emit('toggleSurface', n, s)"
          />
        </div>
        <div v-if="row.padR" :style="{ flex: `${row.padR} 1 0` }" aria-hidden="true" />
      </div>
    </template>
    <p v-if="!quadrantMode" class="mt-1 flex justify-between text-caption text-fg-muted" aria-hidden="true">
      <span>{{ t('chart.patientRight') }}</span><span>{{ t('chart.patientLeft') }}</span>
    </p>
  </div>
</template>
