<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { CATEGORY_ORDER, CONDITION_BY_CODE, TOOTH_CONDITIONS, toothName, type DentalChartResponse, type DentitionView, type Patient } from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { dateIn, humanDate } from '@/utils/dates'
import { CATEGORY_VAR } from '../lib/colors'
import { chartRows } from '../lib/geometry'
import { describe, entriesOf, visibleState, type Layers } from '../lib/view'
import DentalChart from './DentalChart.vue'

/**
 * Печатный лист формулы (DENT-015): A4 альбомная, «Сохранить как PDF» в диалоге печати браузера.
 * Серверный PDF с подписью и QR (API 2.8) — после бэкенда; лист повторяет его состав.
 */
const props = defineProps<{ patient: Patient; chart: DentalChartResponse; dentition: DentitionView; layers: Layers; atDate: string | null }>()
const { t } = useI18n()
const session = useSessionStore()
const me = computed(() => session.me)
const fullName = computed(() => [props.patient.last_name, props.patient.first_name, props.patient.middle_name].filter(Boolean).join(' '))
const order = computed(() => chartRows(props.dentition, false).flatMap((r) => r.teeth))
const byTooth = computed(() => new Map(props.chart.teeth.map((x) => [x.tooth, x])))
const rows = computed(() => order.value.flatMap((n) => {
  const items = entriesOf(byTooth.value.get(n)).filter((e) => visibleState(e.state, props.layers))
  return items.length ? [{ tooth: n, items }] : []
}))
const planned = computed(() => rows.value.flatMap((r) => r.items.filter((e) => e.state === 'planned').map((e) => ({ tooth: r.tooth, e }))))
const legend = CATEGORY_ORDER.map((cat) => ({ cat, items: TOOTH_CONDITIONS.filter((c) => c.category === cat && !c.hidden).map((c) => c.title.ru) }))
const printedAt = new Date().toISOString()
</script>

<template>
  <Teleport to="body">
    <div class="tisi-print font-sans text-[10pt] leading-snug">
      <header class="flex items-start justify-between border-b-2 border-black pb-2">
        <div>
          <p class="text-[9pt] uppercase tracking-wide">{{ me?.organization.name }}<template v-if="session.branch"> · {{ session.branch.name }}</template></p>
          <h1 class="text-[16pt] font-bold">{{ t('chart.print.title') }}</h1>
        </div>
        <div class="text-right text-[9pt]">
          <p><b>{{ fullName }}</b></p>
          <p>{{ t('chart.print.card') }} № {{ patient.card_number }}<template v-if="patient.birth_date"> · {{ t('chart.print.born') }} {{ humanDate(patient.birth_date, 'dd.MM.yyyy') }}</template></p>
          <p>{{ atDate ? t('chart.print.stateAt', { date: humanDate(atDate, 'd MMMM yyyy') }) : t('chart.print.stateNow', { date: dateIn(printedAt, session.branch?.timezone, 'd MMMM yyyy') }) }}</p>
        </div>
      </header>

      <section class="avoid-break mt-3">
        <DentalChart :teeth="chart.teeth" :dentition="dentition" :layers="layers" :selected="[]" :surfaces="[]" read-only arches />
      </section>

      <div class="mt-3 grid grid-cols-[1fr_15rem] gap-6">
        <section>
          <h2 class="mb-1 text-[11pt] font-bold">{{ t('chart.print.conditions') }}</h2>
          <table v-if="rows.length" class="w-full border-collapse text-[9pt]">
            <thead><tr class="border-b border-black text-left"><th class="w-12 py-0.5">{{ t('records.tooth') }}</th><th class="py-0.5">{{ t('chart.print.finding') }}</th><th class="w-28 py-0.5">{{ t('chart.print.status') }}</th></tr></thead>
            <tbody>
              <template v-for="r in rows" :key="r.tooth">
                <tr v-for="(e, i) in r.items" :key="e.event_id" class="avoid-break border-b border-neutral-300 align-top">
                  <td class="py-0.5 font-semibold">{{ i === 0 ? r.tooth : '' }}</td>
                  <td class="py-0.5"><span class="mr-1 inline-block size-2 rounded-full align-middle" :style="{ background: CATEGORY_VAR[CONDITION_BY_CODE[e.code]?.category ?? 'other'] }" />{{ describe(e) }}<span v-if="i === 0" class="ml-1 text-neutral-500">— {{ toothName(r.tooth) }}</span></td>
                  <td class="py-0.5">{{ t(`chart.state.${e.state}`) }}</td>
                </tr>
              </template>
            </tbody>
          </table>
          <p v-else>{{ t('chart.intact') }}</p>
          <template v-if="planned.length">
            <h2 class="mt-3 mb-1 text-[11pt] font-bold">{{ t('chart.print.plan') }}</h2>
            <ol class="list-decimal pl-5 text-[9pt]"><li v-for="p in planned" :key="p.e.event_id">{{ p.tooth }} — {{ describe(p.e) }}</li></ol>
          </template>
        </section>
        <aside class="text-[8pt]">
          <h2 class="mb-1 text-[10pt] font-bold">{{ t('chart.legend') }}</h2>
          <p v-for="g in legend" :key="g.cat" class="mb-1"><span class="mr-1 inline-block size-2 rounded-full align-middle" :style="{ background: CATEGORY_VAR[g.cat] }" /><b>{{ t(`chart.category.${g.cat}`) }}:</b> {{ g.items.join(', ') }}</p>
          <p class="mt-1">{{ t('chart.legendStatesText') }}</p>
        </aside>
      </div>

      <footer class="avoid-break mt-6 flex items-end justify-between text-[9pt]">
        <p>{{ t('chart.print.doctor') }}: ______________________ {{ me ? `${me.user.last_name} ${me.user.first_name[0]}.` : '' }}</p>
        <p>{{ t('chart.print.patientSign') }}: ______________________</p>
        <p class="text-neutral-500">{{ t('chart.print.printed') }} {{ dateIn(printedAt, session.branch?.timezone, 'dd.MM.yyyy HH:mm') }} · Tisi</p>
      </footer>
    </div>
  </Teleport>
</template>
