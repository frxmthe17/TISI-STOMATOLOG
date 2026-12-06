<script setup lang="ts">
import { reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import Drawer from 'primevue/drawer'
import { UserPlus, AlertTriangle } from 'lucide-vue-next'
import { watchDebounced } from '@vueuse/core'
import { AppButton, AppInput, FormField, IinInput, PhoneInput } from '@tisi/ui'
import { isValidIin, PREFERRED_CHANNELS, type DuplicateCandidate, type Patient, type PatientCreateRequest } from '@tisi/contracts'
import { isApiError } from '@/api/errors'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { useNotify } from '@/composables/useToast'
import { checkDuplicates, useCreatePatient } from '../api/patients'
import { useDoctorsQuery } from '@/modules/calendar/api/appointments'
import { useSessionStore } from '@/stores/session'

/** SCR-302 (PAT-001, PAT-003, PAT-014). Короткая форма + панель возможных дублей. */
const visible = defineModel<boolean>('visible', { required: true })
const props = defineProps<{ initialQuery?: string }>()
const emit = defineEmits<{ created: [patient: Patient] }>()
const { t } = useI18n()
const notify = useNotify()
const errMsg = useApiErrorMessage()
const session = useSessionStore()
const create = useCreatePatient()
const doctors = useDoctorsQuery()

const empty = (): PatientCreateRequest & { iin: string | null } => ({
  last_name: '', first_name: '', middle_name: null, phone: null, birth_date: null, sex: null, iin: null, email: null,
  preferred_channel: 'whatsapp', primary_doctor_id: session.roles.includes('doctor') && !session.roles.includes('owner') ? session.employeeId : null, notes: null,
})
const form = reactive(empty())
const errors = ref<Record<string, string>>({})
const candidates = ref<DuplicateCandidate[]>([])
const duplicateBlocking = ref(false)
const iinDuplicateId = ref<string | null>(null)

watch(visible, (v) => {
  if (!v) return
  Object.assign(form, empty()); errors.value = {}; candidates.value = []; duplicateBlocking.value = false; iinDuplicateId.value = null
  // Подстановка из строки поиска: цифры → телефон, текст → фамилия/имя.
  const q = props.initialQuery?.trim()
  if (q) {
    if (/^[+\d\s()-]{6,}$/.test(q)) form.phone = q.replace(/[^\d+]/g, '').replace(/^8/, '+7')
    else { const [ln, fn] = q.split(/\s+/); form.last_name = ln ?? ''; form.first_name = fn ?? '' }
  }
})

watchDebounced(() => [form.last_name, form.first_name, form.phone, form.birth_date], async () => {
  if (!visible.value || (!form.phone && !(form.last_name && form.first_name))) { candidates.value = []; return }
  try { candidates.value = (await checkDuplicates(form)).candidates } catch { /* панель дублей не критична */ }
}, { debounce: 500 })

function validate(): boolean {
  const e: Record<string, string> = {}
  if (!form.last_name.trim()) e.last_name = 'required'
  if (!form.first_name.trim()) e.first_name = 'required'
  if (!form.phone && !form.iin) e.phone = 'required'
  if (form.iin && !isValidIin(form.iin)) e.iin = 'invalid_iin'
  if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) e.email = 'invalid_email'
  errors.value = e
  return !Object.keys(e).length
}

async function submit(confirmNotDuplicate = false) {
  if (!validate()) return
  try {
    const p = await create.mutateAsync({ ...form, confirm_not_duplicate: confirmNotDuplicate })
    notify.success(t('patients.form.created'), `${p.last_name} ${p.first_name}`)
    visible.value = false
    emit('created', p)
  } catch (e) {
    if (isApiError(e, 'BUSINESS_RULE_VIOLATION') && e.problem?.details?.rule === 'DUPLICATE_SUSPECTED') {
      candidates.value = e.problem.details.candidates as DuplicateCandidate[]; duplicateBlocking.value = true
    } else if (isApiError(e, 'PATIENT_IIN_DUPLICATE')) {
      errors.value = { iin: 'iin_duplicate' }; iinDuplicateId.value = (e.problem?.details?.patient_id as string) ?? null
    } else if (isApiError(e, 'VALIDATION_ERROR')) {
      errors.value = e.fieldErrors()
    } else notify.error(errMsg(e))
  }
}
const err = (f: string) => (errors.value[f] ? (errors.value[f] === 'iin_duplicate' ? t('patients.form.iinDuplicate') : t(`validation.${errors.value[f]}`)) : null)
</script>

<template>
  <Drawer v-model:visible="visible" position="right" :header="t('patients.form.title')" :pt="{ root: { class: 'w-[min(720px,100vw)]' } }">
    <form class="grid gap-6 laptop:grid-cols-[1fr_240px]" novalidate @submit.prevent="submit()" @keydown.ctrl.enter="submit()">
      <div class="flex flex-col gap-4">
        <FormField v-slot="{ id, invalid }" :label="t('patients.form.lastName')" :error="err('last_name')" required>
          <AppInput :id="id" v-model="form.last_name" :invalid="invalid" autocomplete="off" autofocus />
        </FormField>
        <FormField v-slot="{ id, invalid }" :label="t('patients.form.firstName')" :error="err('first_name')" required>
          <AppInput :id="id" v-model="form.first_name" :invalid="invalid" autocomplete="off" />
        </FormField>
        <FormField v-slot="{ id }" :label="t('patients.form.middleName')">
          <AppInput :id="id" v-model="form.middle_name" autocomplete="off" />
        </FormField>
        <FormField v-slot="{ id, invalid }" :label="t('patients.form.phone')" :error="err('phone')" required>
          <PhoneInput :id="id" v-model="form.phone" :invalid="invalid" />
        </FormField>
        <div class="grid grid-cols-2 gap-4">
          <FormField v-slot="{ id }" :label="t('patients.form.birthDate')">
            <AppInput :id="id" v-model="form.birth_date" type="date" :max="new Date().toISOString().slice(0, 10)" min="1900-01-02" />
          </FormField>
          <FormField v-slot="{ id }" :label="t('patients.form.sex')">
            <select :id="id" v-model="form.sex" class="h-(--control-h) rounded-md border border-line-input bg-surface px-3 text-body-lg text-fg focus-visible:focus-ring">
              <option :value="null">—</option>
              <option value="female">{{ t('enums.sex.female') }}</option>
              <option value="male">{{ t('enums.sex.male') }}</option>
            </select>
          </FormField>
        </div>
        <FormField v-slot="{ id, invalid }" :label="t('patients.form.iin')" :error="err('iin')">
          <IinInput :id="id" v-model="form.iin" :invalid="invalid" :valid="!!form.iin && isValidIin(form.iin)" />
        </FormField>
        <RouterLink v-if="iinDuplicateId" :to="{ name: 'patients.detail.overview', params: { id: iinDuplicateId } }" class="-mt-2 text-body text-fg-link underline">{{ t('patients.form.openExisting') }}</RouterLink>
        <div class="grid grid-cols-2 gap-4">
          <FormField v-slot="{ id }" :label="t('patients.form.channel')">
            <select :id="id" v-model="form.preferred_channel" class="h-(--control-h) rounded-md border border-line-input bg-surface px-3 text-body-lg text-fg focus-visible:focus-ring">
              <option v-for="c in PREFERRED_CHANNELS" :key="c" :value="c">{{ t(`enums.channel.${c}`) }}</option>
            </select>
          </FormField>
          <FormField v-slot="{ id }" :label="t('patients.form.doctor')">
            <select :id="id" v-model="form.primary_doctor_id" class="h-(--control-h) rounded-md border border-line-input bg-surface px-3 text-body-lg text-fg focus-visible:focus-ring">
              <option :value="null">—</option>
              <option v-for="d in doctors.data.value ?? []" :key="d.id" :value="d.id">{{ d.last_name }} {{ d.first_name }}</option>
            </select>
          </FormField>
        </div>
        <FormField v-slot="{ id, invalid }" :label="t('patients.form.email')" :error="err('email')">
          <AppInput :id="id" v-model="form.email" :invalid="invalid" type="email" autocomplete="off" />
        </FormField>
        <FormField v-slot="{ id }" :label="t('patients.form.notes')">
          <textarea :id="id" v-model="form.notes" rows="3" maxlength="2000" class="w-full rounded-md border border-line-input bg-surface px-3 py-2 text-body-lg text-fg focus-visible:focus-ring" />
        </FormField>
      </div>

      <aside aria-live="polite" class="flex flex-col gap-3">
        <div v-if="candidates.length" :class="['animate-rise-in rounded-lg border p-3 transition-colors duration-(--duration-base)', duplicateBlocking ? 'border-line-danger bg-status-danger-bg' : 'border-line-subtle bg-subtle']">
          <p class="flex items-center gap-2 text-body font-semibold text-fg"><AlertTriangle class="size-4 text-fg-warning" aria-hidden="true" />{{ t('patients.form.duplicateTitle') }}</p>
          <p class="mt-1 text-caption text-fg-secondary">{{ t('patients.form.duplicateHint') }}</p>
          <ul class="mt-3 flex flex-col gap-2">
            <li v-for="c in candidates" :key="c.patient_id" class="rounded-md bg-surface p-2 text-body">
              <p class="font-medium text-fg">{{ c.display_name }}</p>
              <p class="text-caption text-fg-muted">{{ c.birth_date ?? '—' }} · {{ c.phone_masked ?? '—' }} · {{ c.score }}%</p>
              <RouterLink :to="{ name: 'patients.detail.overview', params: { id: c.patient_id } }" class="text-caption text-fg-link underline" @click="visible = false">{{ t('patients.form.open') }}</RouterLink>
            </li>
          </ul>
          <AppButton v-if="duplicateBlocking" class="mt-3" size="sm" block @click="submit(true)">{{ t('patients.form.createAnyway') }}</AppButton>
        </div>
      </aside>
    </form>
    <template #footer>
      <AppButton @click="visible = false">{{ t('common.cancel') }}</AppButton>
      <AppButton variant="primary" :icon="UserPlus" :loading="create.isPending.value" @click="submit()">{{ t('common.save') }}</AppButton>
    </template>
  </Drawer>
</template>
