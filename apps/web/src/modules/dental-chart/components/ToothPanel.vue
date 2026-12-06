<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Dialog from 'primevue/dialog'
import { useRouter } from 'vue-router'
import { Search, Check, Ban, CircleCheck, History, PenLine, Camera } from 'lucide-vue-next'
import { AppButton, AppInput, FormField, cn } from '@tisi/ui'
import {
  CATEGORY_ORDER, CONDITION_BY_CODE, ICD10_DENTAL, TOOTH_CONDITIONS, VOID_REASON_CODES, rootsFor, surfacesFor, toothName,
  type ChartState, type DentalChartEventInput, type DentalChartEventsResponse, type RootCode, type Surface, type ToothState, type VoidReasonCode,
} from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { useNotify } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { dateIn } from '@/utils/dates'
import { useAddChartEvents, useChartEvents, useUndoChartBatch, useVoidChartEvent } from '../api/chart'
import { CATEGORY_VAR } from '../lib/colors'
import { ALL_LAYERS, describe, entriesOf, type ToothEntry } from '../lib/view'
import SurfaceDiagram from './SurfaceDiagram.vue'
import ToothFiles from './ToothFiles.vue'
import BridgeBuilder from './BridgeBuilder.vue'

/** SCR-402 «Панель зуба»: что на зубе, отметить (Уже было / План / Выполнено), история. */
const props = defineProps<{ patientId: string; teeth: Map<number, ToothState>; selected: number[]; surfaces: Surface[]; readOnly: boolean; at: string | null }>()
const emit = defineEmits<{ toggleSurface: [s: Surface]; clearSurfaces: []; applied: [p: { batchId: string; label: string }] }>()
const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const notify = useNotify()
const errMsg = useApiErrorMessage()
const tz = computed(() => session.branch?.timezone)

const single = computed(() => (props.selected.length === 1 ? props.selected[0]! : null))
const state = computed(() => (single.value ? props.teeth.get(single.value) : undefined))
const entries = computed(() => entriesOf(state.value))
const canWrite = computed(() => session.can('dental.chart.write') && !props.readOnly)
const canCorrect = computed(() => session.can('dental.chart.correct') && !props.readOnly)
const tab = ref<'mark' | 'history' | 'files'>('mark')
const TABS = [{ k: 'mark', icon: PenLine }, { k: 'history', icon: History }, { k: 'files', icon: Camera }] as const
watch(() => props.readOnly, (ro) => { if (ro && tab.value === 'mark') tab.value = 'history' })

// ---------- отметка ----------
const mode = ref<ChartState>('existing')
const code = ref<string | null>(null)
const root = ref<RootCode | null>(null)
const diagnosis = ref<string | null>(null)
/** Вид диагноза в медзаписи: предварительный (по осмотру) или окончательный (после снимка/лечения). */
const diagnosisKind = ref<'preliminary' | 'final'>('preliminary')
const q = ref('')
const cond = computed(() => (code.value ? CONDITION_BY_CODE[code.value] : undefined))
const groups = computed(() => CATEGORY_ORDER.map((cat) => ({
  cat, items: TOOTH_CONDITIONS.filter((c) => c.category === cat && !c.hidden && (!q.value.trim() || c.title.ru.toLowerCase().includes(q.value.trim().toLowerCase()))),
})).filter((g) => g.items.length))
const roots = computed(() => (single.value ? rootsFor(single.value) : []))
watch(code, () => { root.value = null; diagnosis.value = cond.value?.icd10_suggestions?.[0] ?? null })
watch(() => props.selected.join(), () => { root.value = null })

const needSurfaces = computed(() => cond.value?.applies_to === 'surface' && !props.surfaces.length)
const ready = computed(() => !!cond.value && props.selected.length > 0 && !needSurfaces.value)
const summary = computed(() => {
  if (!cond.value) return t('chart.pickCondition')
  const where = props.selected.length === 1 ? `${props.selected[0]}${cond.value.applies_to === 'surface' && props.surfaces.length ? ` ${props.surfaces.join(', ')}` : ''}${root.value ? ` (${root.value})` : ''}` : props.selected.join(', ')
  return `${cond.value.title.ru} · ${where} · ${t(`chart.mode.${mode.value}`)}`
})

const add = useAddChartEvents(() => props.patientId)
const undo = useUndoChartBatch(() => props.patientId)
let seq = 0
const cid = () => `c${++seq}`

/** Реставрация, коронка, удаление или имплант закрывают патологию на тех же поверхностях / зубе (`resolved` + `supersedes_event_id`). */
function resolvesFor(tooth: number, code: string, surfaces: Surface[] | null): DentalChartEventInput[] {
  const c = CONDITION_BY_CODE[code]!
  if (!['restoration', 'prosthetic', 'missing', 'surgical'].includes(c.category)) return []
  return entriesOf(props.teeth.get(tooth))
    .filter((x) => x.state !== 'planned' && CONDITION_BY_CODE[x.code]?.category === 'pathology')
    .filter((x) => c.applies_to !== 'surface' || (x.surfaces.length > 0 && x.surfaces.every((s) => surfaces!.includes(s))))
    .map((x) => ({ client_event_id: cid(), tooth, surfaces: x.surfaces.length ? x.surfaces : null, root: x.root && x.root !== 'all' ? x.root : null, condition_code: x.code, state: 'resolved' as const, event_type: 'procedure' as const, supersedes_event_id: x.event_id }))
}
/** Пакет событий с замещением: «выполнено» закрывает план того же состояния, реставрация закрывает патологию на тех же поверхностях (DENT-BR-07). */
function buildEvents(): DentalChartEventInput[] {
  const c = cond.value!, out: DentalChartEventInput[] = []
  for (const tooth of props.selected) {
    const allowed = surfacesFor(tooth)
    const surfaces = c.applies_to === 'surface' ? props.surfaces.filter((s) => allowed.includes(s)) : null
    if (c.applies_to === 'surface' && !surfaces?.length) continue
    const st = props.teeth.get(tooth), list = entriesOf(st)
    const overlaps = (e: ToothEntry) => !surfaces || !e.surfaces.length || e.surfaces.some((s) => surfaces.includes(s))
    const plan = mode.value === 'completed' ? list.find((e) => e.state === 'planned' && e.code === c.code && overlaps(e)) : undefined
    out.push({
      client_event_id: cid(), tooth, surfaces, root: c.applies_to === 'root' && props.selected.length === 1 ? root.value : null, condition_code: c.code, state: mode.value,
      event_type: mode.value === 'planned' ? 'plan' : mode.value === 'completed' ? 'procedure' : c.category === 'pathology' ? 'diagnosis' : 'observation',
      diagnosis_code: mode.value === 'existing' && c.category === 'pathology' ? diagnosis.value : null, supersedes_event_id: plan?.event_id ?? null,
      diagnosis_kind: mode.value === 'existing' && c.category === 'pathology' && diagnosis.value ? diagnosisKind.value : null,
    })
    if (mode.value !== 'planned') out.push(...resolvesFor(tooth, c.code, surfaces))
  }
  return out
}
async function apply() {
  if (!ready.value || add.isPending.value) return
  const events = buildEvents()
  if (!events.length) { notify.warning(t('chart.noApplicable')); return }
  const label = summary.value
  try {
    const res = await add.mutateAsync({ events })
    emit('applied', { batchId: res.batch_id, label })
    emit('clearSurfaces'); code.value = null
    afterSave(res, label)
  } catch (e) { notify.error(errMsg(e)) }
}
/** Тост «Отменить» + (если поставлен диагноз) тост со ссылкой на черновик медзаписи (DENT-004). */
function afterSave(res: DentalChartEventsResponse, label: string) {
  notify.undo(t('chart.saved'), { description: label, label: t('common.undo'), onUndo: async () => { try { await undo.mutateAsync(res.batch_id); notify.info(t('chart.undone')) } catch (e) { notify.error(errMsg(e)) } } })
  const dx = res.diagnoses_created ?? []
  if (dx.length) {
    notify.action(t('chart.diagnosisAdded', { n: dx.length }, dx.length), {
      description: dx.map((d) => `${d.tooth} — ${d.icd10_code}`).join(', '), label: t('chart.openRecord'),
      onClick: () => router.push({ name: 'patients.detail.records', params: { id: props.patientId }, query: { record: dx[0]!.medical_record_id } }),
    })
  }
}
async function saveBridge(p: { events: Omit<DentalChartEventInput, 'client_event_id'>[]; teeth: number[]; label: string }) {
  try {
    const res = await add.mutateAsync({ events: p.events.map((e) => ({ ...e, client_event_id: cid() })), construction: { type: 'bridge', teeth: p.teeth } })
    emit('applied', { batchId: res.batch_id, label: p.label })
    afterSave(res, p.label)
  } catch (e) { notify.error(errMsg(e)) }
}
async function completePlanned(e: ToothEntry) {
  const c = CONDITION_BY_CODE[e.code]!
  try {
    const surfaces = e.surfaces.length ? e.surfaces : null
    const res = await add.mutateAsync({ events: [{ client_event_id: cid(), tooth: single.value!, surfaces, root: e.root && e.root !== 'all' ? e.root : null, condition_code: e.code, state: 'completed', event_type: 'procedure', supersedes_event_id: e.event_id }, ...resolvesFor(single.value!, e.code, surfaces)] })
    emit('applied', { batchId: res.batch_id, label: `${describe(e)} · ${t('chart.mode.completed')}` })
    notify.undo(t('chart.markedDone'), { description: `${single.value} ${c.title.ru}`, label: t('common.undo'), onUndo: () => undo.mutateAsync(res.batch_id) })
  } catch (err) { notify.error(errMsg(err)) }
}
function onKey(e: KeyboardEvent) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void apply() } }

// ---------- аннулирование (DENT-011) ----------
const voidM = useVoidChartEvent(() => props.patientId)
const voidTarget = ref<ToothEntry | null>(null)
const voidReason = ref<VoidReasonCode>('wrong_tooth')
const voidText = ref('')
async function confirmVoid() {
  if (!voidTarget.value) return
  try { await voidM.mutateAsync({ id: voidTarget.value.event_id, reason_code: voidReason.value, reason_text: voidText.value || undefined }); notify.success(t('chart.voided'), describe(voidTarget.value)); voidTarget.value = null; voidText.value = '' }
  catch (e) { notify.error(errMsg(e)) }
}

// ---------- история (DENT-009) ----------
const history = useChartEvents(() => props.patientId, single, () => tab.value === 'history' && !!single.value)
</script>

<template>
  <aside class="flex flex-col rounded-xl border border-line-subtle bg-surface" @keydown="onKey">
    <header class="border-b border-line-subtle px-4 py-3">
      <template v-if="single">
        <p class="text-h3 font-semibold text-fg"><span class="tabular">{{ single }}</span> <span class="text-body font-normal text-fg-secondary">· {{ toothName(single) }}</span></p>
        <p v-if="state && !state.is_present" class="text-caption text-fg-muted">{{ t('chart.absent') }}</p>
      </template>
      <p v-else-if="selected.length" class="text-h3 font-semibold text-fg">{{ t('chart.selectedN', { n: selected.length }, selected.length) }} <span class="text-body font-normal text-fg-secondary tabular">{{ selected.join(', ') }}</span></p>
      <p v-else class="text-body text-fg-secondary">{{ t('chart.selectHint') }}</p>
      <div v-if="single" role="tablist" class="mt-3 flex gap-1">
        <button v-for="{ k, icon } in TABS" :key="k" role="tab" type="button" :aria-selected="tab === k"
          :class="cn('inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-body font-medium transition-colors duration-(--duration-fast)', tab === k ? 'bg-selected text-fg-link' : 'text-fg-secondary hover:bg-subtle')"
          @click="tab = k"><component :is="icon" class="size-4" aria-hidden="true" />{{ t(`chart.tab.${k}`) }}<span v-if="k === 'files' && state?.has_files" class="size-1.5 rounded-full bg-fg-link" /></button>
      </div>
    </header>

    <div v-if="tab === 'mark' || !single" class="flex flex-col gap-4 p-4">
      <!-- что на зубе сейчас -->
      <section v-if="single">
        <h3 class="text-caption font-semibold text-fg-secondary">{{ at ? t('chart.onDate') : t('chart.onTooth') }}</h3>
        <ul v-if="entries.length" v-auto-animate class="mt-2 flex flex-col gap-1.5">
          <li v-for="e in entries" :key="e.event_id" class="flex items-center gap-2 rounded-md bg-subtle px-2.5 py-1.5 text-body">
            <span class="size-2.5 shrink-0 rounded-full" :style="{ background: CATEGORY_VAR[CONDITION_BY_CODE[e.code]?.category ?? 'other'] }" aria-hidden="true" />
            <span class="min-w-0 flex-1 truncate text-fg">{{ describe(e) }}</span>
            <span :class="cn('rounded-sm px-1.5 text-caption', e.state === 'planned' ? 'bg-status-warning-bg text-status-warning-fg' : e.state === 'completed' ? 'bg-status-success-bg text-status-success-fg' : 'bg-surface text-fg-secondary')">{{ t(`chart.state.${e.state}`) }}</span>
            <button v-if="canWrite && e.state === 'planned'" type="button" class="rounded-sm p-1 text-fg-success hover:bg-surface" :title="t('chart.markDone')" :aria-label="t('chart.markDone')" @click="completePlanned(e)"><CircleCheck class="size-4" /></button>
            <button v-if="canCorrect" type="button" class="rounded-sm p-1 text-fg-muted hover:bg-surface hover:text-fg-danger" :title="t('chart.void')" :aria-label="t('chart.void')" @click="voidTarget = e"><Ban class="size-4" /></button>
          </li>
        </ul>
        <p v-else class="mt-1 text-body text-fg-muted">{{ t('chart.intact') }}</p>
      </section>

      <p v-if="readOnly" class="rounded-md bg-status-info-bg px-3 py-2 text-body text-status-info-fg">{{ t('chart.readOnlyHint') }}</p>

      <!-- отметить -->
      <section v-else-if="canWrite && selected.length" class="flex flex-col gap-3">
        <h3 class="text-caption font-semibold text-fg-secondary">{{ t('chart.markTitle') }}</h3>
        <div role="radiogroup" :aria-label="t('chart.markTitle')" class="grid grid-cols-3 rounded-md border border-line-input p-0.5">
          <button v-for="m in (['existing', 'planned', 'completed'] as const)" :key="m" type="button" role="radio" :aria-checked="mode === m"
            :class="cn('rounded-sm px-2 py-1.5 text-body transition-colors duration-(--duration-fast)', mode === m ? 'bg-action-primary font-medium text-fg-on-accent' : 'text-fg-secondary hover:bg-subtle')"
            :title="t(`chart.modeHint.${m}`)" @click="mode = m">{{ t(`chart.mode.${m}`) }}</button>
        </div>
        <p class="-mt-1 text-caption text-fg-muted">{{ t(`chart.modeHint.${mode}`) }}</p>
        <BridgeBuilder :selected="selected" :teeth="teeth" :mode="mode" :pending="add.isPending.value" @submit="saveBridge" />

        <div v-if="single && cond?.applies_to !== 'tooth' && cond?.applies_to !== 'root'" class="flex items-center gap-4">
          <SurfaceDiagram :tooth="single" :state="state" :layers="ALL_LAYERS" :selected="surfaces" interactive size="lg" @toggle="(s) => emit('toggleSurface', s)" />
          <p :class="cn('text-caption', needSurfaces ? 'font-medium text-fg-warning' : 'text-fg-muted')">{{ needSurfaces ? t('chart.pickSurfaces') : t('chart.surfacesHint') }}</p>
        </div>
        <div v-if="cond?.applies_to === 'root' && roots.length" class="flex flex-wrap items-center gap-1.5">
          <span class="text-caption text-fg-secondary">{{ t('chart.root') }}</span>
          <button v-for="r in [null, ...roots]" :key="r ?? 'all'" type="button" :aria-pressed="root === r"
            :class="cn('rounded-full border px-2.5 py-0.5 text-body', root === r ? 'border-transparent bg-action-primary text-fg-on-accent' : 'border-line text-fg-secondary hover:border-fg-muted')"
            @click="root = r">{{ r ?? t('chart.allRoots') }}</button>
        </div>

        <AppInput v-model="q" :icon="Search" clearable :placeholder="t('chart.searchCondition')" class="h-(--control-h-sm) text-body" />
        <div class="flex max-h-72 flex-col gap-2.5 overflow-y-auto pr-1">
          <div v-for="g in groups" :key="g.cat">
            <p class="mb-1 flex items-center gap-1.5 text-caption text-fg-muted"><span class="size-2 rounded-full" :style="{ background: CATEGORY_VAR[g.cat] }" />{{ t(`chart.category.${g.cat}`) }}</p>
            <div class="flex flex-wrap gap-1.5">
              <button v-for="c in g.items" :key="c.code" type="button" :aria-pressed="code === c.code"
                :class="cn('rounded-md border px-2.5 py-1 text-body transition-colors duration-(--duration-fast)', code === c.code ? 'border-transparent text-fg-on-accent' : 'border-line bg-surface text-fg hover:border-fg-muted')"
                :style="code === c.code ? { background: CATEGORY_VAR[c.category] } : undefined"
                @click="code = code === c.code ? null : c.code">{{ c.title.ru }}</button>
            </div>
          </div>
        </div>

        <FormField v-if="cond?.category === 'pathology' && mode === 'existing' && cond.icd10_suggestions?.length" v-slot="{ id }" :label="t('chart.diagnosis')">
          <select :id="id" v-model="diagnosis" class="h-(--control-h-sm) w-full rounded-md border border-line-input bg-surface px-2 text-body text-fg focus-visible:focus-ring">
            <option :value="null">{{ t('chart.noDiagnosis') }}</option>
            <option v-for="d in cond.icd10_suggestions" :key="d" :value="d">{{ d }} — {{ ICD10_DENTAL[d] ?? '' }}</option>
          </select>
          <div v-if="diagnosis" class="mt-1.5 flex gap-3 text-body text-fg-secondary">
            <label v-for="k in (['preliminary', 'final'] as const)" :key="k" class="inline-flex items-center gap-1.5"><input v-model="diagnosisKind" type="radio" :value="k" class="accent-(--color-action-primary)" />{{ t(`records.kindValue.${k}`) }}</label>
          </div>
          <p v-if="diagnosis" class="mt-1 text-caption text-fg-muted">{{ t('chart.diagnosisToRecord') }}</p>
        </FormField>

        <div class="sticky bottom-0 -mx-4 -mb-4 flex flex-col gap-2 border-t border-line-subtle bg-surface px-4 py-3">
          <p class="truncate text-caption text-fg-secondary" :title="summary">{{ summary }}</p>
          <AppButton variant="primary" block :icon="Check" :disabled="!ready" :loading="add.isPending.value" aria-keyshortcuts="Control+Enter" @click="apply">{{ t('chart.apply') }}</AppButton>
        </div>
      </section>
    </div>

    <ToothFiles v-else-if="tab === 'files'" :patient-id="patientId" :tooth="single!" :read-only="readOnly" />
    <div v-else class="p-4">
      <p v-if="history.isPending.value" class="text-body text-fg-muted">{{ t('common.loading') }}</p>
      <ol v-else-if="history.data.value?.length" class="relative flex flex-col gap-3 border-l border-line pl-4">
        <li v-for="e in history.data.value" :key="e.id" class="relative">
          <span class="absolute top-1.5 -left-[21px] size-2.5 rounded-full ring-2 ring-surface" :style="{ background: e.event_type === 'correction' ? 'var(--color-text-muted)' : CATEGORY_VAR[CONDITION_BY_CODE[e.condition_code]?.category ?? 'other'] }" />
          <p class="text-caption text-fg-muted tabular">{{ dateIn(e.observed_at, tz, 'd MMM yyyy, HH:mm') }} · {{ e.created_by.name }}</p>
          <p :class="cn('text-body', e.voided ? 'text-fg-muted line-through' : 'text-fg')">
            <template v-if="e.event_type === 'correction'">{{ t('chart.correction') }}: {{ e.condition_title }}</template>
            <template v-else>{{ [e.condition_title, e.surfaces?.join(', '), e.root && `(${e.root})`].filter(Boolean).join(' ') }} — {{ t(`chart.state.${e.state}`) }}</template>
            <span v-if="e.diagnosis_code" class="ml-1 text-caption text-fg-secondary">{{ e.diagnosis_code }}</span>
          </p>
          <p v-if="e.voided || e.event_type === 'correction'" class="text-caption text-fg-muted">{{ t('chart.reason') }}: {{ e.void_reason }}</p>
        </li>
      </ol>
      <p v-else class="text-body text-fg-muted">{{ t('chart.noHistory') }}</p>
    </div>

    <Dialog :visible="!!voidTarget" modal :header="t('chart.voidTitle')" :style="{ width: 'min(440px, calc(100vw - 24px))' }" @update:visible="(v) => !v && (voidTarget = null)">
      <p class="text-body text-fg">{{ voidTarget && `${single} · ${describe(voidTarget)}` }}</p>
      <p class="mt-1 text-caption text-fg-muted">{{ t('chart.voidHint') }}</p>
      <p v-if="voidTarget?.code.startsWith('bridge_')" class="mt-1 text-caption font-medium text-fg-warning">{{ t('chart.bridge.voidAll') }}</p>
      <div class="mt-4 flex flex-col gap-3">
        <FormField v-slot="{ id }" :label="t('chart.reason')" required>
          <select :id="id" v-model="voidReason" class="h-(--control-h) w-full rounded-md border border-line-input bg-surface px-3 text-body-lg text-fg focus-visible:focus-ring">
            <option v-for="r in VOID_REASON_CODES" :key="r" :value="r">{{ t(`chart.voidReason.${r}`) }}</option>
          </select>
        </FormField>
        <FormField v-slot="{ id }" :label="t('chart.comment')" :required="voidReason === 'other'">
          <AppInput :id="id" v-model="voidText" maxlength="500" />
        </FormField>
      </div>
      <template #footer>
        <AppButton @click="voidTarget = null">{{ t('common.cancel') }}</AppButton>
        <AppButton variant="danger" :loading="voidM.isPending.value" :disabled="voidReason === 'other' && voidText.trim().length < 5" @click="confirmVoid">{{ t('chart.void') }}</AppButton>
      </template>
    </Dialog>
  </aside>
</template>
