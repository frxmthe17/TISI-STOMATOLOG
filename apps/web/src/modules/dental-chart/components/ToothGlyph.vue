<script setup lang="ts">
import { computed } from 'vue'
import { CONDITION_BY_CODE, isUpper, type ToothState } from '@tisi/contracts'
import { CROWN_TOP, H, toothShape } from '../lib/geometry'
import { CATEGORY_VAR } from '../lib/colors'
import { entriesOf, visibleState, type Layers } from '../lib/view'

/** Вестибулярный силуэт зуба с состояниями целого зуба и корней (PRD 03 §1.4.3). */
const props = defineProps<{ tooth: number; state?: ToothState; layers: Layers; bridgeLeft?: boolean; bridgeRight?: boolean }>()
const shape = computed(() => toothShape(props.tooth))
const upper = computed(() => isUpper(props.tooth))
const entries = computed(() => entriesOf(props.state).filter((e) => visibleState(e.state, props.layers)))
const has = (code: string, planned = false) => entries.value.some((e) => e.code === code && (e.state === 'planned') === planned)
const rootsWith = (code: string, planned = false) => {
  const hits = entries.value.filter((e) => e.code === code && (e.state === 'planned') === planned)
  return shape.value.roots.filter((r) => hits.some((h) => !h.root || h.root === 'all' || h.root === r.code))
}
const missing = computed(() => has('extracted') || has('missing_congenital'))
const implant = computed(() => has('implant'))
/** Мост (DENT-007): опора — коронка; промежуточная часть — коронка без корней над пустой лункой. */
const pontic = computed(() => has('bridge_pontic'))
const crownCap = computed(() => has('crown') || has('implant_crown') || has('bridge_abutment') || pontic.value)
const bridgePlanned = computed(() => props.state?.construction?.state === 'planned')
const bar = computed(() => (props.bridgeLeft || props.bridgeRight ? { x0: props.bridgeLeft ? -3 : w.value / 2, x1: props.bridgeRight ? w.value + 3 : w.value / 2 } : null))
const plannedWhole = computed(() => entries.value.filter((e) => e.state === 'planned' && !e.surfaces.length && CONDITION_BY_CODE[e.code]?.applies_to === 'tooth'))
const plannedCat = computed(() => CONDITION_BY_CODE[plannedWhole.value[0]?.code ?? '']?.category)
const C = CATEGORY_VAR
const w = computed(() => shape.value.w)
const flip = computed(() => (upper.value ? undefined : `translate(0 ${H}) scale(1 -1)`))
const screw = computed(() => { const x = w.value / 2; return { x, y0: 16, y1: CROWN_TOP + 1 } })
</script>

<template>
  <svg :viewBox="`-1 -1 ${w + 2} ${H + 2}`" class="block h-auto w-full overflow-visible" aria-hidden="true">
    <g :transform="flip">
      <g :opacity="missing && !implant && !pontic ? (has('missing_congenital') ? 1 : 0.16) : 1">
        <!-- корни или имплант -->
        <template v-if="implant">
          <rect :x="screw.x - 5" :y="screw.y0" width="10" :height="screw.y1 - screw.y0" rx="2.5" :fill="C.surgical" fill-opacity="0.18" :stroke="C.surgical" stroke-width="1.6" />
          <line v-for="i in 7" :key="i" :x1="screw.x - 6.5" :x2="screw.x + 6.5" :y1="screw.y0 + i * 6" :y2="screw.y0 + i * 6 - 3" :stroke="C.surgical" stroke-width="1.4" />
        </template>
        <template v-else-if="!pontic">
          <path
            v-for="r in shape.roots" :key="r.code" :d="r.d"
            :fill="has('missing_congenital') || has('unerupted') ? 'none' : 'var(--chart-root)'" stroke="var(--chart-line)" stroke-width="1"
            :stroke-dasharray="has('missing_congenital') || has('unerupted') ? '3 2.5' : undefined"
          />
        </template>
        <!-- каналы, штифт, верхушки -->
        <line v-for="r in rootsWith('root_canal_filled')" :key="`c${r.code}`" :x1="r.axis[0]" :y1="r.axis[1]" :x2="r.axis[2]" :y2="r.axis[3]" :stroke="C.endo" stroke-width="2.6" stroke-linecap="round" />
        <line v-for="r in rootsWith('root_canal_poor')" :key="`p${r.code}`" :x1="r.axis[0]" :y1="r.axis[1]" :x2="r.axis[2]" :y2="r.axis[3]" :stroke="C.endo" stroke-width="2.6" stroke-dasharray="4 3" stroke-linecap="round" />
        <line v-for="r in rootsWith('root_canal_filled', true)" :key="`pl${r.code}`" :x1="r.axis[0]" :y1="r.axis[1]" :x2="r.axis[2]" :y2="r.axis[3]" :stroke="C.endo" stroke-width="2" stroke-dasharray="2 3" stroke-linecap="round" />
        <line v-if="has('post')" :x1="shape.roots[0]!.axis[0]" :y1="CROWN_TOP + 6" :x2="shape.roots[0]!.axis[0]" :y2="CROWN_TOP - 20" :stroke="C.endo" stroke-width="4" stroke-linecap="round" />
        <circle v-for="r in rootsWith('periodontitis_apical')" :key="`a${r.code}`" :cx="r.apex[0]" :cy="r.apex[1] + 3" r="5" :fill="C.pathology" fill-opacity="0.22" :stroke="C.pathology" stroke-width="1.6" />
        <!-- коронка -->
        <path
          :d="shape.crown"
          :fill="has('root_only') || has('missing_congenital') || has('unerupted') || (implant && !has('implant_crown')) ? 'none' : crownCap ? C.prosthetic : 'var(--chart-enamel)'"
          :fill-opacity="crownCap ? 0.22 : 1"
          :stroke="crownCap ? C.prosthetic : has('root_only') ? C.pathology : 'var(--chart-line)'"
          :stroke-width="crownCap ? 2.6 : 1.1"
          :stroke-dasharray="has('root_only') || has('missing_congenital') || has('unerupted') || (implant && !has('implant_crown')) ? '3 2.5' : undefined"
        />
        <path v-if="has('veneer')" :d="shape.crown" :fill="C.restoration" fill-opacity="0.28" />
        <circle v-if="has('pulpitis')" :cx="shape.pulp[0]" :cy="shape.pulp[1]" r="3.6" :fill="C.pathology" />
        <polyline v-if="has('fracture')" :points="`${w * 0.18},${CROWN_TOP + 30} ${w * 0.38},${CROWN_TOP + 22} ${w * 0.55},${CROWN_TOP + 32} ${w * 0.8},${CROWN_TOP + 24}`" fill="none" :stroke="C.pathology" stroke-width="2" stroke-linejoin="round" />
      </g>
      <!-- удалён / отсутствует / показано удаление -->
      <g v-if="has('extracted') && !pontic" :stroke="C.missing" stroke-width="2.2" stroke-linecap="round"><line x1="4" y1="18" :x2="w - 4" :y2="H - 6" /><line :x1="w - 4" y1="18" x2="4" :y2="H - 6" /></g>
      <g v-if="has('needs_extraction') || has('extracted', true)" :stroke="C.pathology" stroke-width="2" stroke-dasharray="4 3" stroke-linecap="round"><line x1="4" y1="18" :x2="w - 4" :y2="H - 6" /><line :x1="w - 4" y1="18" x2="4" :y2="H - 6" /></g>
      <!-- план на зуб целиком: штриховка + пунктир цвета категории -->
      <path v-if="plannedWhole.length && plannedCat && !has('extracted', true)" :d="shape.crown" :fill="`url(#tisi-hatch-${plannedCat})`" :stroke="C[plannedCat]" stroke-width="2" stroke-dasharray="4 2.5" />
      <!-- перемычка моста к соседу -->
      <rect v-if="bar" :x="bar.x0" :y="CROWN_TOP + 12" :width="bar.x1 - bar.x0" height="7" rx="2" :fill="bridgePlanned ? `url(#tisi-hatch-prosthetic)` : C.prosthetic" :fill-opacity="bridgePlanned ? 1 : 0.85" :stroke="C.prosthetic" stroke-width="1" :stroke-dasharray="bridgePlanned ? '3 2' : undefined" />
      <rect v-if="has('implant', true)" :x="screw.x - 5" :y="screw.y0" width="10" :height="screw.y1 - screw.y0" rx="2.5" :fill="`url(#tisi-hatch-surgical)`" :stroke="C.surgical" stroke-width="1.6" stroke-dasharray="3 2" />
    </g>
  </svg>
</template>
