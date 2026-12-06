<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { AsyncState, StatusBadge, MoneyText } from '@tisi/ui'
import type { Patient } from '@tisi/contracts'
import { useAppointmentsQuery } from '@/modules/calendar'
import { dateIn, timeIn } from '@/utils/dates'

/** SCR-305 «Визиты». */
const props = defineProps<{ patient: Patient }>()
const { t } = useI18n()
const q = useAppointmentsQuery(() => ({ patient_id: props.patient.id, sort: '-start', limit: 100 }))
</script>

<template>
  <div class="overflow-hidden rounded-lg border border-line-subtle bg-surface">
    <AsyncState :loading="q.isPending.value" :error="q.error.value" :empty="!q.data.value?.data.length" :error-title="t('calendar.loadError')" :retry-label="t('common.retry')" @retry="q.refetch()">
      <template #empty><p class="p-6 text-body text-fg-muted">{{ t('patients.noVisits') }}</p></template>
      <table class="w-full text-body">
        <tbody class="divide-y divide-line-subtle">
          <tr v-for="a in q.data.value?.data" :key="a.id" class="h-(--row-h)">
            <td class="px-4 whitespace-nowrap tabular text-fg">{{ dateIn(a.start) }}, {{ timeIn(a.start) }}</td>
            <td class="px-4 text-fg-secondary">{{ a.doctor?.display_name }}</td>
            <td class="px-4 text-fg-secondary">{{ a.services.map((s) => s.name_localized).join(', ') }}</td>
            <td class="px-4 text-right"><MoneyText :value="a.services.reduce((s, x) => s + Number(x.planned_price) * x.quantity, 0)" /></td>
            <td class="px-4 text-right"><StatusBadge entity="appointment" :value="a.status" :label="t(`status.appointment.${a.status}`)" /></td>
          </tr>
        </tbody>
      </table>
    </AsyncState>
  </div>
</template>
