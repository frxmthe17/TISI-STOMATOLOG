<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import FullCalendar from '@fullcalendar/vue3'
import resourceTimeGridPlugin from '@fullcalendar/resource-timegrid'
import interactionPlugin from '@fullcalendar/interaction'
import type { CalendarOptions, DateSelectArg, EventClickArg, EventDropArg } from '@fullcalendar/core'
import type { EventResizeDoneArg } from '@fullcalendar/interaction'
import { ChevronLeft, ChevronRight, CalendarPlus } from 'lucide-vue-next'
import { AppButton, ErrorState, cn } from '@tisi/ui'
import type { CalendarAppointment } from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { useNotify } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { usePageTitle } from '@/composables/usePageTitle'
import { humanDate, shiftDate, todayIn } from '@/utils/dates'
import { usePatientQuery } from '@/modules/patients/api/patients'
import { useCalendarQuery, useMoveAppointment } from '../api/appointments'
import { hasOpenLayer, isTypingTarget, useKeydown } from '@/composables/useHotkeys'
import { timeIn } from '@/utils/dates'
import AppointmentBlock from '../components/AppointmentBlock.vue'
import AppointmentDrawer from '../components/AppointmentDrawer.vue'
import AppointmentCreateDialog, { type CreatePreset } from '../components/AppointmentCreateDialog.vue'

/**
 * SCR-201 «Календарь — день» (CAL-001…006, CAL-012, CAL-016).
 * FullCalendar Premium (D-003). Ключ ниже — только для разработки/оценки; перед коммерческим запуском купить лицензию.
 * Пилот-0: без real-time (D-017, development-estimation §11.1) — обновление при фокусе окна и после действий.
 */
const FC_LICENSE = 'CC-Attribution-NonCommercial-NoDerivatives'
const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const session = useSessionStore()
const notify = useNotify()
const errMsg = useApiErrorMessage()
usePageTitle(() => t('calendar.title'))

const tz = computed(() => session.branch?.timezone)
const date = computed(() => (typeof route.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(route.query.date) ? route.query.date : todayIn(tz.value)))
const resource = computed<'doctors' | 'chairs'>(() => (route.query.resource === 'chairs' ? 'chairs' : 'doctors'))
const includeCancelled = ref(false)
const setQuery = (patch: Record<string, string | undefined>) => router.replace({ query: { ...route.query, ...patch } })

const q = useCalendarQuery(() => ({ branchId: session.branch?.id ?? null, from: date.value, to: date.value, resource: resource.value, includeCancelled: includeCancelled.value }))
const move = useMoveAppointment()

// Пациент из карточки («Записать») — предзаполняет диалог.
const presetPatientId = computed(() => (typeof route.query.patient === 'string' ? route.query.patient : ''))
const presetPatient = usePatientQuery(presetPatientId)

const drawerId = computed<string | null>({ get: () => (typeof route.query.appointment === 'string' ? route.query.appointment : null), set: (v) => setQuery({ appointment: v ?? undefined }) })
const createOpen = ref(false)
const preset = ref<CreatePreset | null>(null)
const canCreate = computed(() => session.can('appointments.appointment.create'))
const canUpdate = computed(() => session.can('appointments.appointment.update'))

function openCreate(p: Partial<CreatePreset> = {}) {
  const pp = presetPatient.data.value
  preset.value = { date: date.value, time: '09:00', patient: pp ? { id: pp.id, display_name: [pp.last_name, pp.first_name, pp.middle_name].filter(Boolean).join(' ') } : null, ...p }
  createOpen.value = true
}
watch(() => presetPatient.data.value, (p) => { if (p && canCreate.value) openCreate() })
function onCreated(id: string) { flash(id); if (presetPatientId.value) setQuery({ patient: undefined }) }

/** Подсветка блока после создания/переноса (design-system §6.5, highlight 1,5 с). */
const highlightId = ref<string | null>(null)
let flashTimer: ReturnType<typeof setTimeout> | undefined
function flash(id: string) { highlightId.value = id; clearTimeout(flashTimer); flashTimer = setTimeout(() => { highlightId.value = null }, 1600) }

// «Новая запись» из палитры Ctrl+K: /calendar?create=1
watch(() => route.query.create, (c) => { if (c && canCreate.value) { openCreate(); setQuery({ create: undefined }) } }, { immediate: true })

// Клавиши календаря (navigation-map §7.2): ← → — день, T — сегодня, R — врачи/кресла, N — новая запись.
useKeydown((e) => {
  if (isTypingTarget(e) || hasOpenLayer() || e.ctrlKey || e.metaKey || e.altKey || createOpen.value || drawerId.value) return
  if (e.code === 'ArrowLeft') setQuery({ date: shiftDate(date.value, -1) })
  else if (e.code === 'ArrowRight') setQuery({ date: shiftDate(date.value, 1) })
  else if (e.code === 'KeyT') setQuery({ date: undefined })
  else if (e.code === 'KeyR') setQuery({ resource: resource.value === 'doctors' ? 'chairs' : undefined })
  else if (e.code === 'KeyN' && canCreate.value) openCreate()
  else return
  e.preventDefault()
})

const workingHours = computed(() => {
  const wh = q.data.value?.branch.working_hours ?? {}
  const all = Object.values(wh).flat()
  const min = all.map((r) => r[0]).sort()[0] ?? '08:00'
  const max = all.map((r) => r[1]).sort().at(-1) ?? '21:00'
  return { min, max }
})

const options = computed<CalendarOptions>(() => ({
  plugins: [resourceTimeGridPlugin, interactionPlugin],
  schedulerLicenseKey: FC_LICENSE,
  initialView: 'resourceTimeGridDay',
  initialDate: date.value,
  headerToolbar: false,
  height: '100%',
  locale: 'ru',
  firstDay: 1,
  allDaySlot: false,
  nowIndicator: true,
  slotDuration: '00:15:00',
  slotLabelInterval: '01:00',
  slotLabelFormat: { hour: '2-digit', minute: '2-digit', hour12: false },
  slotMinTime: workingHours.value.min,
  slotMaxTime: workingHours.value.max,
  scrollTime: '08:30',
  selectable: canCreate.value,
  selectMirror: true,
  editable: canUpdate.value,
  eventDurationEditable: canUpdate.value,
  eventResourceEditable: canUpdate.value,
  eventOverlap: false,
  snapDuration: '00:15:00',
  resources: (q.data.value?.resources ?? []).map((r) => ({ id: r.id, title: r.display_name, extendedProps: { color: r.color } })),
  events: (q.data.value?.appointments ?? []).map((a) => ({
    id: a.id, start: a.start, end: a.end,
    resourceId: (resource.value === 'chairs' ? a.chair_id : a.doctor_id) ?? undefined,
    editable: canUpdate.value && ['scheduled', 'confirmed'].includes(a.status),
    extendedProps: { a },
    classNames: ['tisi-event'],
  })),
  select: (s: DateSelectArg) => {
    const hh = String(s.start.getHours()).padStart(2, '0'), mm = String(s.start.getMinutes()).padStart(2, '0')
    const resId = s.resource?.id
    openCreate({ time: `${hh}:${mm}`, ...(resource.value === 'chairs' ? { chairId: resId } : { doctorId: resId }) })
  },
  eventClick: (e: EventClickArg) => { drawerId.value = e.event.id },
  eventDrop: (e: EventDropArg) => onMove(e.event, e.newResource?.id, e.revert),
  eventResize: (e: EventResizeDoneArg) => onMove(e.event, undefined, e.revert),
}))

async function onMove(ev: { id: string; start: Date | null; end: Date | null; extendedProps: Record<string, unknown> }, newResourceId: string | undefined, revert: () => void) {
  const a = ev.extendedProps.a as CalendarAppointment
  if (!ev.start || !ev.end) return revert()
  const resPatch = (id: string | null | undefined) => (id ? (resource.value === 'chairs' ? { chair_id: id } : { doctor_id: id }) : {})
  try {
    const moved = await move.mutateAsync({ id: a.id, start: ev.start.toISOString(), end: ev.end.toISOString(), version: a.version, ...resPatch(newResourceId) })
    flash(a.id)
    const resName = q.data.value?.resources.find((r) => r.id === (newResourceId ?? (resource.value === 'chairs' ? a.chair_id : a.doctor_id)))?.display_name ?? ''
    const oldRes = newResourceId ? (resource.value === 'chairs' ? a.chair_id : a.doctor_id) : undefined
    // Отмена переноса (ux-ui-concept §4.9): возвращаем время и колонку, версия — из ответа.
    notify.undo(t('calendar.moved'), {
      description: t('calendar.movedTo', { time: timeIn(moved.start), resource: resName }),
      label: t('common.undo'),
      onUndo: async () => {
        try { await move.mutateAsync({ id: a.id, start: a.start, end: a.end, version: moved.version, ...resPatch(oldRes) }); flash(a.id); notify.info(t('calendar.moveUndone')) }
        catch (err) { notify.error(errMsg(err)) }
      },
    })
  } catch (err) { revert(); notify.error(errMsg(err)) }
}

const summary = computed(() => {
  const list = q.data.value?.appointments ?? []
  const n = (s: string[]) => list.filter((a) => s.includes(a.status)).length
  return { total: list.filter((a) => !['cancelled', 'rescheduled'].includes(a.status)).length, unconfirmed: n(['scheduled']), inClinic: n(['arrived', 'in_progress']) }
})
</script>

<template>
  <div class="flex h-full flex-col">
    <div class="flex flex-wrap items-center gap-2 border-b border-line-subtle bg-surface px-(--space-page-x) py-3">
      <div class="flex items-center gap-1">
        <AppButton variant="ghost" icon-only :icon="ChevronLeft" @click="setQuery({ date: shiftDate(date, -1) })">{{ t('calendar.prev') }}</AppButton>
        <AppButton size="sm" @click="setQuery({ date: undefined })">{{ t('common.today') }}</AppButton>
        <AppButton variant="ghost" icon-only :icon="ChevronRight" @click="setQuery({ date: shiftDate(date, 1) })">{{ t('calendar.next') }}</AppButton>
      </div>
      <input type="date" :value="date" class="h-(--control-h-sm) rounded-md border border-line-input bg-surface px-2 text-body text-fg focus-visible:focus-ring" :aria-label="t('calendar.day')" @change="(e) => setQuery({ date: (e.target as HTMLInputElement).value || undefined })" />
      <h1 class="ml-2 text-h3 font-semibold text-fg first-letter:uppercase">{{ humanDate(date) }}</h1>
      <div class="flex-1" />
      <div role="group" class="flex rounded-md border border-line-input p-0.5" :aria-label="t('calendar.title')">
        <button v-for="r in (['doctors', 'chairs'] as const)" :key="r" type="button" :aria-pressed="resource === r" :class="cn('rounded-sm px-3 py-1 text-body', resource === r ? 'bg-selected font-medium text-fg-link' : 'text-fg-secondary hover:bg-subtle')" @click="setQuery({ resource: r === 'doctors' ? undefined : r })">{{ t(`calendar.${r}`) }}</button>
      </div>
      <label class="flex items-center gap-2 text-body text-fg-secondary"><input v-model="includeCancelled" type="checkbox" class="size-4 accent-(--color-action-primary-bg)" />{{ t('calendar.showCancelled') }}</label>
      <AppButton v-if="canCreate" variant="primary" :icon="CalendarPlus" :title="t('calendar.hotkeys')" aria-keyshortcuts="N" @click="openCreate()">{{ t('calendar.newAppointment') }}</AppButton>
    </div>
    <div class="flex gap-4 border-b border-line-subtle bg-surface px-(--space-page-x) py-2 text-body text-fg-secondary">
      <span>{{ t('dashboard.appointmentsToday') }}: <strong class="tabular text-fg">{{ summary.total }}</strong></span>
      <span>{{ t('dashboard.unconfirmed') }}: <strong class="tabular text-fg-warning">{{ summary.unconfirmed }}</strong></span>
      <span>{{ t('dashboard.arrived') }} / {{ t('dashboard.inProgress').toLowerCase() }}: <strong class="tabular text-fg">{{ summary.inClinic }}</strong></span>
    </div>
    <div class="tisi-calendar min-h-0 flex-1 bg-surface" :aria-busy="q.isFetching.value">
      <ErrorState v-if="q.error.value && !q.data.value" :title="t('calendar.loadError')" :retry-label="t('common.retry')" @retry="q.refetch()" />
      <FullCalendar v-else :key="`${date}-${resource}`" :options="options">
        <template #eventContent="arg">
          <AppointmentBlock :a="arg.event.extendedProps.a" :compact="(arg.event.end - arg.event.start) < 40 * 60000" :highlight="highlightId === arg.event.id" />
        </template>
        <template #resourceLabelContent="arg">
          <span class="flex items-center justify-center gap-2 py-1 text-body font-semibold text-fg">
            <span class="size-2.5 rounded-full" :style="{ background: arg.resource.extendedProps.color ?? 'var(--color-border-default)' }" aria-hidden="true" />{{ arg.resource.title }}
          </span>
        </template>
      </FullCalendar>
    </div>
    <AppointmentDrawer v-model:id="drawerId" />
    <AppointmentCreateDialog v-model:visible="createOpen" :preset="preset" @created="onCreated" />
  </div>
</template>

<style>
/* Сопоставление переменных FullCalendar с токенами (design-system §13.4). */
.tisi-calendar .fc {
  --fc-border-color: var(--color-border-subtle);
  --fc-page-bg-color: var(--color-bg-surface);
  --fc-neutral-bg-color: var(--color-bg-subtle);
  --fc-today-bg-color: transparent;
  --fc-now-indicator-color: var(--color-focus-ring);
  --fc-event-bg-color: transparent;
  --fc-event-border-color: transparent;
  --fc-event-text-color: var(--color-text-primary);
  --fc-highlight-color: var(--color-bg-selected);
  font-size: var(--text-caption);
  color: var(--color-text-secondary);
}
.tisi-calendar .fc .fc-timegrid-slot { height: var(--cal-slot-15); }
.tisi-calendar .fc .fc-timegrid-event { box-shadow: none; transition: transform var(--duration-fast) var(--ease-standard); }
.tisi-calendar .fc .fc-timegrid-event:hover { z-index: 5; }
.tisi-calendar .fc .fc-event-dragging { transform: scale(1.02); }
.tisi-calendar .fc .fc-highlight { border-radius: var(--radius-sm); }
.tisi-calendar .fc-view-harness { animation: tisi-fade-in var(--duration-base) var(--ease-enter) both; }
.tisi-calendar .fc .fc-event-main { padding: 0; }
.tisi-calendar .fc .fc-timegrid-slot-label { font-variant-numeric: tabular-nums; }
</style>
