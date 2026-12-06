<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, RouterLink } from 'vue-router'
import { FileText, Lock, PenLine, Grid3x3 } from 'lucide-vue-next'
import { AppButton, AsyncState, EmptyState, cn } from '@tisi/ui'
import type { Patient } from '@tisi/contracts'
import { useSessionStore } from '@/stores/session'
import { useNotify } from '@/composables/useToast'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { humanDate } from '@/utils/dates'
import { useMedicalRecords, useSignRecord } from './api'

/**
 * Медзаписи пациента — минимальный вид для Pilot-0: записи визитов и их диагнозы.
 * Диагноз, поставленный на формуле, сам попадает в черновик записи сегодняшнего визита (DENT-004).
 */
const props = defineProps<{ patient: Patient }>()
const { t } = useI18n()
const route = useRoute()
const session = useSessionStore()
const notify = useNotify()
const errMsg = useApiErrorMessage()
const records = useMedicalRecords(() => props.patient.id)
const sign = useSignRecord(() => props.patient.id)
const focus = computed(() => route.query.record as string | undefined)

async function onSign(id: string) {
  try { await sign.mutateAsync(id); notify.success(t('records.signed')) } catch (e) { notify.error(errMsg(e)) }
}
</script>

<template>
  <AsyncState :loading="records.isPending.value" :error="records.error.value" :error-title="t('records.loadError')" :retry-label="t('common.retry')" @retry="records.refetch()">
    <EmptyState v-if="!records.data.value?.length" :icon="FileText" :title="t('records.empty')" :description="t('records.emptyHint')" />
    <div v-else v-auto-animate class="flex flex-col gap-4">
      <article
        v-for="r in records.data.value" :key="r.id"
        :class="cn('rounded-xl border bg-surface p-4 tablet:p-5', r.id === focus ? 'animate-highlight border-(--color-border-selected)' : 'border-line-subtle')"
      >
        <header class="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 class="text-h3 font-semibold text-fg">{{ t('records.visit') }} · {{ humanDate(r.visit_date, 'd MMMM yyyy') }}</h3>
          <span :class="cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium', r.status === 'draft' ? 'bg-status-warning-bg text-status-warning-fg' : 'bg-status-success-bg text-status-success-fg')">
            <component :is="r.status === 'draft' ? PenLine : Lock" class="size-3" aria-hidden="true" />{{ t(`records.status.${r.status}`) }}
          </span>
          <span class="text-body text-fg-secondary">{{ r.doctor.name }}</span>
          <div class="flex-1" />
          <AppButton v-if="r.status === 'draft' && session.can('medical.record.sign')" size="sm" variant="primary" :loading="sign.isPending.value" @click="onSign(r.id)">{{ t('records.sign') }}</AppButton>
        </header>
        <h4 class="mt-4 text-caption font-semibold text-fg-secondary">{{ t('records.diagnoses') }}</h4>
        <table v-if="r.diagnoses.length" class="mt-2 w-full text-body">
          <thead class="text-left text-caption text-fg-muted">
            <tr><th class="w-16 py-1 font-normal">{{ t('records.tooth') }}</th><th class="w-20 py-1 font-normal">{{ t('records.icd') }}</th><th class="py-1 font-normal">{{ t('records.diagnosis') }}</th><th class="hidden py-1 font-normal tablet:table-cell">{{ t('records.kind') }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="d in r.diagnoses" :key="d.id" class="border-t border-line-subtle align-top">
              <td class="py-1.5 font-medium tabular">{{ d.tooth ?? '—' }}<span v-if="d.surfaces?.length" class="ml-1 text-caption font-normal text-fg-muted">{{ d.surfaces.join(' ') }}</span></td>
              <td class="py-1.5 tabular text-fg-secondary">{{ d.icd10_code }}</td>
              <td class="py-1.5 text-fg">
                {{ d.text }}
                <RouterLink v-if="d.dental_chart_event_id" :to="{ name: 'patients.detail.chart', params: { id: patient.id } }" class="ml-1 inline-flex items-center gap-0.5 text-caption text-fg-link hover:underline" :title="t('records.fromChart')"><Grid3x3 class="size-3" aria-hidden="true" />{{ t('records.fromChart') }}</RouterLink>
              </td>
              <td class="hidden py-1.5 text-fg-secondary tablet:table-cell">{{ t(`records.kindValue.${d.kind}`) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-else class="mt-1 text-body text-fg-muted">{{ t('records.noDiagnoses') }}</p>
        <p v-if="r.status === 'draft'" class="mt-3 text-caption text-fg-muted">{{ t('records.draftHint') }}</p>
      </article>
    </div>
  </AsyncState>
</template>
