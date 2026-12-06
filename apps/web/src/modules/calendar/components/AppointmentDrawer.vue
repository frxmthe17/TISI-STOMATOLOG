<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Drawer from 'primevue/drawer'
import Dialog from 'primevue/dialog'
import { ExternalLink, Phone } from 'lucide-vue-next'
import { AppButton, FormField, MoneyText, StatusBadge, formatPhone } from '@tisi/ui'
import { CANCEL_REASON_CODES, type AppointmentStatus, type CancelReasonCode } from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { useNotify } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { dateIn, timeIn } from '@/utils/dates'
import { useAppointmentQuery, useCancelAppointment, useChangeStatus } from '../api/appointments'
import { NEXT_STATUS } from '../status'

/** SCR-206 «Запись» — боковая панель (CAL-014, CAL-016, CAL-017). */
const id = defineModel<string | null>('id', { required: true })
const { t } = useI18n()
const session = useSessionStore()
const notify = useNotify()
const errMsg = useApiErrorMessage()
const q = useAppointmentQuery(id)
const a = computed(() => q.data.value)
const visible = computed({ get: () => !!id.value, set: (v) => { if (!v) id.value = null } })
const statusM = useChangeStatus()
const cancelM = useCancelAppointment()

const NEXT = NEXT_STATUS
const canStatus = computed(() => session.can('appointments.appointment.status'))
const canCancel = computed(() => session.can('appointments.appointment.cancel'))
const actions = computed(() => (a.value ? NEXT[a.value.status].filter((s) => (s === 'no_show' ? canCancel.value : canStatus.value)) : []))
const cancellable = computed(() => !!a.value && ['scheduled', 'confirmed', 'arrived'].includes(a.value.status) && canCancel.value)
const total = computed(() => a.value?.services.reduce((s, x) => s + Number(x.planned_price) * x.quantity, 0) ?? 0)

async function setStatus(status: AppointmentStatus) {
  if (!a.value) return
  try { await statusM.mutateAsync({ id: a.value.id, status, version: a.value.version }); notify.success(t('calendar.drawer.statusChanged'), t(`status.appointment.${status}`)) }
  catch (e) { notify.error(errMsg(e)); q.refetch() }
}

const cancelOpen = ref(false)
const reason = ref<CancelReasonCode>('patient_request')
const comment = ref('')
watch(cancelOpen, (v) => { if (v) { reason.value = 'patient_request'; comment.value = '' } })
async function doCancel() {
  if (!a.value) return
  try {
    await cancelM.mutateAsync({ id: a.value.id, reason_code: reason.value, comment: comment.value || null, version: a.value.version })
    cancelOpen.value = false; notify.success(t('calendar.drawer.cancelled')); id.value = null
  } catch (e) { notify.error(errMsg(e)) }
}
</script>

<template>
  <Drawer v-model:visible="visible" position="right" :header="t('calendar.drawer.title')">
    <div v-if="a" class="flex flex-col gap-5">
      <div class="flex items-center justify-between gap-2">
        <p class="text-h3 font-semibold tabular text-fg">{{ dateIn(a.start, a.timezone, 'd MMMM, EEEEEE') }} · {{ timeIn(a.start, a.timezone) }}–{{ timeIn(a.end, a.timezone) }}</p>
        <StatusBadge entity="appointment" :value="a.status" :label="t(`status.appointment.${a.status}`)" />
      </div>
      <section v-if="a.patient" class="rounded-lg border border-line-subtle p-4">
        <p class="text-caption text-fg-muted">{{ t('calendar.drawer.patient') }}</p>
        <p class="text-body-lg font-semibold text-fg">{{ a.patient.display_name }} <span v-if="a.patient.age !== null" class="font-normal text-fg-muted">· {{ t('common.years', { n: a.patient.age }, a.patient.age) }}</span></p>
        <a v-if="a.patient.phone_primary" :href="`tel:${a.patient.phone_primary}`" class="mt-1 inline-flex items-center gap-1 text-body tabular text-fg-link"><Phone class="size-3.5" aria-hidden="true" />{{ formatPhone(a.patient.phone_primary) }}</a>
        <RouterLink :to="{ name: 'patients.detail.overview', params: { id: a.patient.id } }" class="mt-2 flex items-center gap-1 text-body text-fg-link hover:underline">
          <ExternalLink class="size-3.5" aria-hidden="true" />{{ t('calendar.drawer.openPatient') }}
        </RouterLink>
      </section>
      <dl class="grid grid-cols-2 gap-3 text-body">
        <div><dt class="text-caption text-fg-muted">{{ t('calendar.drawer.doctor') }}</dt><dd class="text-fg">{{ a.doctor?.display_name ?? '—' }}</dd></div>
        <div><dt class="text-caption text-fg-muted">{{ t('calendar.drawer.chair') }}</dt><dd class="text-fg">{{ a.chair?.name ?? '—' }}</dd></div>
      </dl>
      <section>
        <p class="mb-1 text-caption text-fg-muted">{{ t('calendar.drawer.services') }}</p>
        <ul class="divide-y divide-line-subtle rounded-md border border-line-subtle">
          <li v-for="s in a.services" :key="s.id" class="flex justify-between gap-3 px-3 py-2 text-body"><span class="text-fg">{{ s.name_localized }}</span><MoneyText :value="s.planned_price" /></li>
          <li class="flex justify-between px-3 py-2 text-body font-semibold"><span /><MoneyText :value="total" /></li>
        </ul>
      </section>
      <p v-if="a.comment" class="rounded-md bg-subtle px-3 py-2 text-body text-fg-secondary">{{ a.comment }}</p>
      <section v-if="actions.length || cancellable" class="flex flex-wrap gap-2">
        <AppButton v-for="(s, i) in actions" :key="s" :variant="i === 0 ? 'primary' : 'secondary'" :loading="statusM.isPending.value && statusM.variables.value?.status === s" @click="setStatus(s)">{{ t(`calendar.actions.${s}`) }}</AppButton>
        <AppButton v-if="cancellable" variant="ghost" @click="cancelOpen = true">{{ t('calendar.actions.cancel') }}</AppButton>
      </section>
    </div>
  </Drawer>

  <Dialog v-model:visible="cancelOpen" modal :header="t('calendar.drawer.cancelTitle')">
    <div class="flex flex-col gap-4">
      <FormField v-slot="{ id: fid }" :label="t('calendar.drawer.reason')" required>
        <select :id="fid" v-model="reason" class="h-(--control-h) rounded-md border border-line-input bg-surface px-3 text-body-lg text-fg focus-visible:focus-ring">
          <option v-for="r in CANCEL_REASON_CODES" :key="r" :value="r">{{ t(`enums.cancelReason.${r}`) }}</option>
        </select>
      </FormField>
      <FormField v-slot="{ id: fid }" :label="t('calendar.drawer.comment')">
        <textarea :id="fid" v-model="comment" rows="2" maxlength="1000" class="w-full rounded-md border border-line-input bg-surface px-3 py-2 text-body-lg text-fg focus-visible:focus-ring" />
      </FormField>
    </div>
    <template #footer>
      <AppButton @click="cancelOpen = false">{{ t('common.close') }}</AppButton>
      <AppButton variant="danger" :loading="cancelM.isPending.value" @click="doCancel">{{ t('calendar.drawer.cancelConfirm') }}</AppButton>
    </template>
  </Dialog>
</template>
