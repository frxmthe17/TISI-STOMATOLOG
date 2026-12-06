<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Dialog from 'primevue/dialog'
import { CalendarPlus, AlertTriangle } from 'lucide-vue-next'
import { AppButton, AppInput, FormField, MoneyText } from '@tisi/ui'
import { isApiError } from '@/api/errors'
import { useSessionStore } from '@/stores/session'
import { useNotify } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { zonedToIso } from '@/utils/dates'
import { useChairsQuery, useCreateAppointment, useDoctorsQuery, useServicesQuery } from '../api/appointments'
import PatientPicker from './PatientPicker.vue'

/** SCR-205 «Новая запись» (CAL-002, CAL-007, CAL-008). */
export interface CreatePreset { date: string; time: string; doctorId?: string | null; chairId?: string | null; patient?: { id: string; display_name: string } | null }
const visible = defineModel<boolean>('visible', { required: true })
const props = defineProps<{ preset: CreatePreset | null }>()
const emit = defineEmits<{ created: [id: string] }>()
const { t } = useI18n()
const session = useSessionStore()
const notify = useNotify()
const errMsg = useApiErrorMessage()
const doctors = useDoctorsQuery()
const chairs = useChairsQuery()
const services = useServicesQuery()
const create = useCreateAppointment()

const DURATIONS = [15, 30, 45, 60, 90, 120]
const form = reactive({ patient: null as { id: string; display_name: string } | null, doctorId: '' as string, chairId: null as string | null, date: '', time: '09:00', duration: 30, serviceIds: [] as string[], comment: '' })
const errors = ref<Record<string, string>>({})
const conflict = ref(false)
const serviceFilter = ref('')
const isOwnOnly = computed(() => session.permissions['appointments.appointment.create'] === 'own')

watch(visible, (v) => {
  if (!v || !props.preset) return
  const p = props.preset
  Object.assign(form, { patient: p.patient ?? null, doctorId: (isOwnOnly.value ? session.employeeId : p.doctorId) ?? '', chairId: p.chairId ?? null, date: p.date, time: p.time, duration: 30, serviceIds: [], comment: '' })
  errors.value = {}; conflict.value = false; serviceFilter.value = ''
})
watch(() => form.doctorId, (id) => {
  const d = doctors.data.value?.find((x) => x.id === id)
  if (d) { form.chairId ??= d.default_chair_id; if (!form.serviceIds.length) form.duration = d.default_appointment_minutes }
})
watch(() => [...form.serviceIds], (ids) => {
  const sum = ids.reduce((s, id) => s + (services.data.value?.find((x) => x.id === id)?.duration_min ?? 0), 0)
  if (sum) form.duration = Math.min(Math.ceil(sum / 15) * 15, 720)
})

const filteredServices = computed(() => {
  const f = serviceFilter.value.trim().toLowerCase()
  return (services.data.value ?? []).filter((s) => !f || s.name.toLowerCase().includes(f) || s.code.toLowerCase().includes(f))
})
const total = computed(() => form.serviceIds.reduce((s, id) => s + Number(services.data.value?.find((x) => x.id === id)?.price ?? 0), 0))

async function submit() {
  const e: Record<string, string> = {}
  if (!form.patient) e.patient = 'required'
  if (!form.doctorId) e.doctor = 'required'
  if (!form.date || !form.time) e.time = 'required'
  errors.value = e; conflict.value = false
  if (Object.keys(e).length || !session.branchId) return
  const tz = session.branch?.timezone
  const start = zonedToIso(form.date, form.time, tz)
  const end = new Date(Date.parse(start) + form.duration * 60000).toISOString()
  try {
    const created = await create.mutateAsync({ type: 'visit', branch_id: session.branch!.id, patient_id: form.patient!.id, doctor_id: form.doctorId, chair_id: form.chairId, start, end, services: form.serviceIds.map((id) => ({ service_id: id, quantity: 1 })), comment: form.comment || null })
    notify.success(t('calendar.create.created'), `${form.patient!.display_name}, ${form.time}`)
    visible.value = false
    emit('created', created.id)
  } catch (err) {
    if (isApiError(err, 'APPOINTMENT_CONFLICT')) conflict.value = true
    else if (isApiError(err, 'VALIDATION_ERROR')) errors.value = err.fieldErrors()
    else notify.error(errMsg(err))
  }
}
const selectCls = 'h-(--control-h) w-full rounded-md border border-line-input bg-surface px-3 text-body-lg text-fg focus-visible:focus-ring'
</script>

<template>
  <Dialog v-model:visible="visible" modal :header="t('calendar.create.title')" :pt="{ root: { class: 'w-[min(640px,calc(100vw-24px))]' } }">
    <form class="flex flex-col gap-4" novalidate @submit.prevent="submit" @keydown.ctrl.enter="submit">
      <FormField v-slot="{ id, invalid }" :label="t('calendar.create.patient')" :error="errors.patient ? t('validation.required') : null" required>
        <PatientPicker :id="id" v-model="form.patient" :invalid="invalid" />
      </FormField>
      <div class="grid gap-4 tablet:grid-cols-2">
        <FormField v-slot="{ id }" :label="t('calendar.create.doctor')" :error="errors.doctor ? t('validation.required') : null" required>
          <select :id="id" v-model="form.doctorId" :class="selectCls" :disabled="isOwnOnly">
            <option value="" disabled>—</option>
            <option v-for="d in doctors.data.value ?? []" :key="d.id" :value="d.id">{{ d.last_name }} {{ d.first_name }}</option>
          </select>
        </FormField>
        <FormField v-slot="{ id }" :label="t('calendar.create.chair')">
          <select :id="id" v-model="form.chairId" :class="selectCls">
            <option :value="null">—</option>
            <option v-for="c in chairs.data.value ?? []" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
        </FormField>
      </div>
      <div class="grid grid-cols-3 gap-4">
        <FormField v-slot="{ id }" :label="t('calendar.create.date')" required><AppInput :id="id" v-model="form.date" type="date" /></FormField>
        <FormField v-slot="{ id }" :label="t('calendar.create.start')" required><AppInput :id="id" v-model="form.time" type="time" step="900" /></FormField>
        <FormField v-slot="{ id }" :label="t('calendar.create.duration')">
          <select :id="id" v-model.number="form.duration" :class="selectCls">
            <option v-for="m in [...new Set([...DURATIONS, form.duration])].sort((a, b) => a - b)" :key="m" :value="m">{{ t('common.minutes', { n: m }) }}</option>
          </select>
        </FormField>
      </div>
      <FormField v-slot="{ id }" :label="t('calendar.create.services')">
        <div class="rounded-md border border-line-input">
          <input :id="id" v-model="serviceFilter" type="search" :placeholder="t('common.search')" class="h-9 w-full rounded-t-md border-b border-line-subtle bg-surface px-3 text-body text-fg focus-visible:focus-ring" />
          <ul class="max-h-44 overflow-auto py-1">
            <li v-for="s in filteredServices" :key="s.id">
              <label class="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-body hover:bg-subtle">
                <input v-model="form.serviceIds" type="checkbox" :value="s.id" class="size-4 accent-(--color-action-primary-bg)" />
                <span class="flex-1 text-fg">{{ s.name }}</span><MoneyText :value="s.price" class="text-fg-secondary" />
              </label>
            </li>
          </ul>
        </div>
      </FormField>
      <p v-if="form.serviceIds.length" class="-mt-2 text-right text-body text-fg-secondary">≈ <MoneyText :value="total" class="font-semibold text-fg" /></p>
      <FormField v-slot="{ id }" :label="t('calendar.create.comment')">
        <AppInput :id="id" v-model="form.comment" maxlength="1000" />
      </FormField>
      <div v-if="conflict" class="flex gap-2 rounded-md bg-status-danger-bg px-3 py-2 text-body text-status-danger-fg" role="alert">
        <AlertTriangle class="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span><strong>{{ t('calendar.create.conflict') }}.</strong> {{ t('calendar.create.conflictHint') }}</span>
      </div>
    </form>
    <template #footer>
      <AppButton @click="visible = false">{{ t('common.cancel') }}</AppButton>
      <AppButton variant="primary" :icon="CalendarPlus" :loading="create.isPending.value" @click="submit">{{ t('calendar.create.submit') }}</AppButton>
    </template>
  </Dialog>
</template>
