<script setup lang="ts">
import { computed } from 'vue'
import { CONDITION_BY_CODE, CATEGORY_ORDER, isUpper, surfacesFor, type Surface, type ToothState } from '@tisi/contracts'
import { CATEGORY_VAR } from '../lib/colors'
import { visibleState, type Layers } from '../lib/view'

/**
 * Окклюзионная схема поверхностей (PRD 03 §1.4.1, зона «б»): центр O/I, снаружи B/V, внутри P/L,
 * M — к средней линии (зеркально для левой и правой половин), кольцо C — пришеечная область.
 */
const props = defineProps<{ tooth: number; state?: ToothState; layers: Layers; selected?: Surface[]; interactive?: boolean; size?: 'sm' | 'lg' }>()
const emit = defineEmits<{ toggle: [s: Surface] }>()
const SURF_NAMES: Record<Surface, string> = { M: 'медиальная', D: 'дистальная', O: 'окклюзионная', I: 'режущий край', B: 'щёчная', V: 'губная', P: 'нёбная', L: 'язычная', C: 'пришеечная' }

const set = computed(() => surfacesFor(props.tooth))
const outer = computed(() => set.value[3]!)  // B / V
const inner = computed(() => set.value[4]!)  // P / L
const center = computed(() => set.value[2]!) // O / I
const mesialRight = computed(() => [1, 4].includes(Math.floor(props.tooth / 10)))
const top = computed(() => (isUpper(props.tooth) ? outer.value : inner.value))
const bottom = computed(() => (isUpper(props.tooth) ? inner.value : outer.value))

const sectors = computed(() => [
  { s: top.value, d: 'M4 4 H36 L27 13 H13 Z' },
  { s: bottom.value, d: 'M4 36 H36 L27 27 H13 Z' },
  { s: (mesialRight.value ? 'D' : 'M') as Surface, d: 'M4 4 V36 L13 27 V13 Z' },
  { s: (mesialRight.value ? 'M' : 'D') as Surface, d: 'M36 4 V36 L27 27 V13 Z' },
  { s: center.value, d: 'M13 13 H27 V27 H13 Z' },
])

/** Заливка поверхности: факт (existing/completed) важнее плана; патология важнее реставрации. */
function fillOf(s: Surface): { fill: string; planned: boolean } {
  const list = (props.state?.surface_conditions[s] ?? []).filter((r) => visibleState(r.state, props.layers))
  const byCat = (code: string) => CATEGORY_ORDER.indexOf(CONDITION_BY_CODE[code]?.category ?? 'other')
  const top1 = [...list].sort((a, b) => byCat(a.code) - byCat(b.code))[0]
  if (top1) {
    const c = CONDITION_BY_CODE[top1.code]!
    return { fill: c.pattern === 'hatched' ? `url(#tisi-hatch-${c.category})` : CATEGORY_VAR[c.category], planned: false }
  }
  const plan = props.layers.planned ? props.state?.planned.find((p) => p.surfaces?.includes(s)) : undefined
  if (plan) return { fill: `url(#tisi-hatch-${CONDITION_BY_CODE[plan.code]?.category ?? 'other'})`, planned: true }
  return { fill: 'var(--chart-enamel)', planned: false }
}
const cervical = computed(() => fillOf('C'))
const isSel = (s: Surface) => !!props.selected?.includes(s)
</script>

<template>
  <svg viewBox="0 0 40 40" :class="['block', size === 'lg' ? 'w-40 max-w-full' : 'mx-auto w-full max-w-9']" :role="interactive ? 'group' : undefined" :aria-hidden="interactive ? undefined : 'true'">
    <rect x="0.75" y="0.75" width="38.5" height="38.5" rx="5" :fill="cervical.fill" stroke="var(--chart-line)" stroke-width="0.9" :stroke-dasharray="cervical.planned ? '2 1.5' : undefined"
      :class="interactive && 'cursor-pointer'" @click.stop="interactive && emit('toggle', 'C')">
      <title>C — {{ SURF_NAMES.C }}</title>
    </rect>
    <path
      v-for="x in sectors" :key="x.s" :d="x.d" :fill="fillOf(x.s).fill"
      :stroke="isSel(x.s) ? 'var(--color-focus-ring)' : 'var(--chart-line)'" :stroke-width="isSel(x.s) ? 2.4 : 0.9" stroke-linejoin="round"
      :class="interactive && 'cursor-pointer transition-[stroke-width] duration-(--duration-fast) hover:brightness-95'"
      @click.stop="interactive && emit('toggle', x.s)"
    ><title>{{ x.s }} — {{ SURF_NAMES[x.s] }}</title></path>
    <rect v-if="isSel('C')" x="0.75" y="0.75" width="38.5" height="38.5" rx="5" fill="none" stroke="var(--color-focus-ring)" stroke-width="2.4" pointer-events="none" />
    <template v-if="size === 'lg'">
      <text v-for="x in sectors" :key="`t${x.s}`" text-anchor="middle" font-size="5" font-weight="600" fill="var(--color-text-secondary)" pointer-events="none"
        :x="x.d.includes('M4 4 V36') ? 8.5 : x.d.includes('M36 4 V36') ? 31.5 : 20" :y="x.d.startsWith('M4 4 H36') ? 10.5 : x.d.startsWith('M4 36') ? 33.5 : 21.8">{{ x.s }}</text>
    </template>
  </svg>
</template>
