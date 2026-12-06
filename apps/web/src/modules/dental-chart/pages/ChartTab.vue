<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeft, ChevronRight, History, Info, Printer, X } from 'lucide-vue-next'
import { AppButton, AsyncState, cn } from '@tisi/ui'
import { CATEGORY_ORDER, TOOTH_CONDITIONS, dentitionForAge, type DentitionView, type Patient, type Surface } from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { dateIn, humanDate, todayIn, zonedToIso } from '@/utils/dates'
import { useChartEvents, useDentalChart } from '../api/chart'
import { archRange } from '../lib/geometry'
import { CATEGORY_VAR } from '../lib/colors'
import { signature, type Layers } from '../lib/view'
import ChartPatterns from '../components/ChartPatterns.vue'
import DentalChart from '../components/DentalChart.vue'
import ToothPanel from '../components/ToothPanel.vue'
import ChartPrint from '../components/ChartPrint.vue'

/**
 * SCR-306 «Зубная формула» во вкладке карточки (DENT-001…003, 005, 006, 009–011, 013, 014).
 * Чего нет у конкурентов: формула «на дату» с отметкой изменившихся зубов, слои «Уже было / План / Выполнено»,
 * поверхности и корни, неизменяемая история с аннулированием, квадранты на телефоне.
 */
const props = defineProps<{ patient: Patient }>()
const { t } = useI18n()
const session = useSessionStore()
const tz = computed(() => session.branch?.timezone)

// ---------- формула на дату ----------
const atDate = ref<string | null>(null) // YYYY-MM-DD в часовом поясе филиала
const atIso = computed(() => (atDate.value ? zonedToIso(atDate.value, '23:59', tz.value) : null))
const chart = useDentalChart(() => props.patient.id, atIso)
const nowChart = useDentalChart(() => props.patient.id, null)
const allEvents = useChartEvents(() => props.patient.id, null)
const today = todayIn(tz.value)
/** Дни, когда формула менялась, — шаги «◀ ▶». */
const changeDays = computed(() => [...new Set((allEvents.data.value ?? []).filter((e) => e.event_type !== 'correction').map((e) => dateIn(e.observed_at, tz.value, 'yyyy-MM-dd')))].sort())
const prevDay = computed(() => { const cur = atDate.value ?? '9999'; return [...changeDays.value].reverse().find((d) => d < cur && d < today) ?? null })
const nextDay = computed(() => { if (!atDate.value) return null; return changeDays.value.find((d) => d > atDate.value!) ?? null })
function goTo(d: string | null) { atDate.value = d && d < today ? d : null }
const readOnly = computed(() => !!atDate.value)
const changed = computed(() => {
  if (!atDate.value || !chart.data.value || !nowChart.data.value) return new Set<number>()
  const now = new Map(nowChart.data.value.teeth.map((x) => [x.tooth, x]))
  return new Set(chart.data.value.teeth.filter((x) => signature(x) !== signature(now.get(x.tooth))).map((x) => x.tooth))
})

// ---------- прикус (DENT-BR-01): по возрасту, врач может переключить ----------
const dentition = ref<DentitionView>(dentitionForAge(props.patient.age))
const DENTITIONS: DentitionView[] = ['permanent', 'mixed', 'primary']

// ---------- печать (DENT-015) ----------
const printing = ref(false)
async function print() {
  printing.value = true
  await nextTick()
  document.body.classList.add('tisi-printing')
  const done = () => { document.body.classList.remove('tisi-printing'); printing.value = false; window.removeEventListener('afterprint', done) }
  window.addEventListener('afterprint', done)
  window.print()
}

// ---------- слои ----------
const layers = reactive<Layers>({ existing: true, planned: true, completed: true })
const LAYER_STYLE: Record<keyof Layers, string> = { existing: 'bg-fg-secondary', planned: 'bg-status-warning-stripe', completed: 'bg-fg-success' }
const showLegend = ref(false)

// ---------- выбор ----------
const selected = ref<number[]>([])
const surfaces = ref<Surface[]>([])
let anchor: number | null = null
function select(n: number, mode: 'single' | 'range' | 'toggle') {
  if (mode === 'range' && anchor !== null) {
    selected.value = archRange(anchor, n) ?? [n]
  } else if (mode === 'toggle') {
    selected.value = selected.value.includes(n) ? selected.value.filter((x) => x !== n) : [...selected.value, n]
    anchor = n
  } else { selected.value = selected.value.length === 1 && selected.value[0] === n ? [] : [n]; anchor = n }
  if (selected.value.length !== 1) surfaces.value = surfaces.value.length && selected.value.length > 1 ? surfaces.value : []
  else if (mode !== 'toggle') surfaces.value = []
}
function toggleSurface(n: number, s: Surface) {
  if (!(selected.value.length === 1 && selected.value[0] === n)) { selected.value = [n]; anchor = n; surfaces.value = [] }
  surfaces.value = surfaces.value.includes(s) ? surfaces.value.filter((x) => x !== s) : [...surfaces.value, s]
}
function clear() { selected.value = []; surfaces.value = [] }
watch(atDate, () => { surfaces.value = [] })

// ---------- изменения сеанса ----------
const session$ = ref<{ batchId: string; label: string; at: number }[]>([])
function onApplied(p: { batchId: string; label: string }) { session$.value.unshift({ ...p, at: Date.now() }) }

const teethMap = computed(() => new Map((chart.data.value?.teeth ?? []).map((x) => [x.tooth, x])))
const legend = computed(() => CATEGORY_ORDER.map((cat) => ({ cat, items: TOOTH_CONDITIONS.filter((c) => c.category === cat) })))
</script>

<template>
  <div class="flex flex-col gap-4">
    <ChartPatterns />
    <!-- панель инструментов -->
    <div class="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div class="flex items-center gap-1" role="group" :aria-label="t('chart.at')">
        <span class="mr-1 text-body text-fg-secondary"><History class="mr-1 inline size-4 align-[-3px]" aria-hidden="true" />{{ t('chart.at') }}</span>
        <AppButton size="sm" variant="ghost" icon-only :icon="ChevronLeft" :disabled="!prevDay" :title="prevDay ? humanDate(prevDay, 'd MMMM yyyy') : ''" @click="goTo(prevDay)">{{ t('chart.prevChange') }}</AppButton>
        <input type="date" :value="atDate ?? today" :max="today" class="h-(--control-h-sm) rounded-md border border-line-input bg-surface px-2 text-body text-fg focus-visible:focus-ring" :aria-label="t('chart.at')" @change="(e) => goTo((e.target as HTMLInputElement).value || null)" />
        <AppButton size="sm" variant="ghost" icon-only :icon="ChevronRight" :disabled="!atDate" :title="nextDay ? humanDate(nextDay, 'd MMMM yyyy') : t('chart.now')" @click="goTo(nextDay)">{{ t('chart.nextChange') }}</AppButton>
        <AppButton v-if="atDate" size="sm" @click="goTo(null)">{{ t('chart.backToNow') }}</AppButton>
      </div>
      <div class="inline-flex rounded-md border border-line-input p-0.5" role="radiogroup" :aria-label="t('chart.dentition.label')">
        <button v-for="d in DENTITIONS" :key="d" type="button" role="radio" :aria-checked="dentition === d"
          :class="cn('rounded-sm px-2.5 py-1 text-body transition-colors duration-(--duration-fast)', dentition === d ? 'bg-selected font-medium text-fg-link' : 'text-fg-secondary hover:bg-subtle')"
          @click="dentition = d">{{ t(`chart.dentition.${d}`) }}</button>
      </div>
      <div class="flex-1" />
      <div class="flex flex-wrap items-center gap-1.5" role="group" :aria-label="t('chart.layers')">
        <button v-for="k in (['existing', 'planned', 'completed'] as const)" :key="k" type="button" :aria-pressed="layers[k]"
          :class="cn('inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-body transition-colors duration-(--duration-fast)', layers[k] ? 'border-line bg-surface text-fg' : 'border-dashed border-line text-fg-muted line-through')"
          @click="layers[k] = !layers[k]"><span :class="cn('size-2 rounded-full', LAYER_STYLE[k])" />{{ t(`chart.layer.${k}`) }}</button>
        <AppButton size="sm" variant="ghost" :icon="Info" :aria-expanded="showLegend" @click="showLegend = !showLegend">{{ t('chart.legend') }}</AppButton>
        <AppButton size="sm" :icon="Printer" :disabled="!chart.data.value" :title="t('chart.print.hint')" @click="print">{{ t('chart.print.button') }}</AppButton>
      </div>
    </div>

    <Transition enter-from-class="opacity-0 -translate-y-1" enter-active-class="transition duration-(--duration-base)" leave-active-class="transition duration-(--duration-fast)" leave-to-class="opacity-0">
      <div v-if="atDate" class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-status-info-stripe/30 bg-status-info-bg px-4 py-2.5 text-body text-status-info-fg" role="status">
        <History class="size-4 shrink-0" aria-hidden="true" />
        <span>{{ t('chart.viewingAt', { date: humanDate(atDate, 'd MMMM yyyy') }) }}</span>
        <span v-if="changed.size" class="inline-flex items-center gap-1.5"><span class="size-2 rounded-full bg-(--color-focus-ring)" />{{ t('chart.changedCount', { n: changed.size }, changed.size) }}</span>
        <span v-else>{{ t('chart.noChangesSince') }}</span>
      </div>
    </Transition>

    <div v-if="showLegend" class="grid gap-3 rounded-lg border border-line-subtle bg-surface p-4 text-caption text-fg-secondary tablet:grid-cols-2 laptop:grid-cols-4">
      <div v-for="g in legend" :key="g.cat">
        <p class="mb-1 flex items-center gap-1.5 font-semibold text-fg"><span class="size-2.5 rounded-full" :style="{ background: CATEGORY_VAR[g.cat] }" />{{ t(`chart.category.${g.cat}`) }}</p>
        <p>{{ g.items.map((i) => i.title.ru).join(', ') }}</p>
      </div>
      <div>
        <p class="mb-1 font-semibold text-fg">{{ t('chart.legendStates') }}</p>
        <p>{{ t('chart.legendStatesText') }}</p>
      </div>
    </div>

    <AsyncState :loading="chart.isPending.value" :error="chart.error.value" :error-title="t('chart.loadError')" :retry-label="t('common.retry')" :skeleton-lines="6" @retry="chart.refetch()">
      <div class="grid items-start gap-4 laptop:grid-cols-[minmax(0,1fr)_340px]">
        <section :class="cn('rounded-xl border bg-surface p-3 tablet:p-5 transition-colors duration-(--duration-base)', atDate ? 'border-status-info-stripe/40' : 'border-line-subtle')" :aria-busy="chart.isFetching.value">
          <div class="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <p class="text-body text-fg-secondary">
              <template v-if="chart.data.value">{{ t('chart.summary', { present: chart.data.value.summary.present, missing: chart.data.value.summary.missing, planned: chart.data.value.summary.planned_items }) }}</template>
            </p>
            <p class="hidden text-caption text-fg-muted laptop:block">{{ t('chart.selectionHint') }}</p>
          </div>
          <DentalChart
            :teeth="chart.data.value?.teeth ?? []" :dentition="dentition" :layers="layers" :selected="selected" :surfaces="surfaces" :changed="changed" :read-only="readOnly"
            @select="select" @toggle-surface="toggleSurface" @clear="clear"
          />
          <div v-if="selected.length" class="mt-3 flex items-center gap-2 text-caption text-fg-secondary">
            <span>{{ t('chart.selectedN', { n: selected.length }, selected.length) }}: <span class="tabular">{{ selected.join(', ') }}</span></span>
            <button type="button" class="inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-fg-link hover:bg-subtle" @click="clear"><X class="size-3.5" aria-hidden="true" />{{ t('chart.clearSelection') }}</button>
          </div>
        </section>
        <div class="flex flex-col gap-4 laptop:sticky laptop:top-[calc(var(--patient-header,0px)+1rem)]">
          <ToothPanel
            :patient-id="patient.id" :teeth="teethMap" :selected="selected" :surfaces="surfaces" :read-only="readOnly" :at="atIso"
            @toggle-surface="(s) => toggleSurface(selected[0]!, s)" @clear-surfaces="surfaces = []" @applied="onApplied"
          />
          <section v-if="session$.length" class="rounded-xl border border-line-subtle bg-surface p-4">
            <h3 class="text-caption font-semibold text-fg-secondary">{{ t('chart.sessionChanges') }}</h3>
            <ul v-auto-animate class="mt-2 flex flex-col gap-1 text-body text-fg">
              <li v-for="s in session$" :key="s.batchId" class="truncate" :title="s.label">{{ s.label }}</li>
            </ul>
          </section>
        </div>
      </div>
    </AsyncState>
    <ChartPrint v-if="printing && chart.data.value" :patient="patient" :chart="chart.data.value" :dentition="dentition" :layers="layers" :at-date="atDate" />
  </div>
</template>
