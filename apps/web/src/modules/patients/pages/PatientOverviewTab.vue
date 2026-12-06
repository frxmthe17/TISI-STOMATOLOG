<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { StatusBadge, EmptyState } from '@tisi/ui'
import type { Patient } from '@tisi/contracts'
import { CalendarX } from 'lucide-vue-next'
import { useAppointmentsQuery } from '@/modules/calendar'
import { dateIn, timeIn } from '@/utils/dates'

/** SCR-303 «Обзор» (PAT-012) — упрощено для Пилота-0: предупреждения, ближайшие и последние визиты. */
const props = defineProps<{ patient: Patient }>()
const { t } = useI18n()
const visits = useAppointmentsQuery(() => ({ patient_id: props.patient.id, sort: '-start', limit: 20 }))
const now = Date.now()
const upcoming = computed(() => (visits.data.value?.data ?? []).filter((a) => Date.parse(a.start) > now && ['scheduled', 'confirmed'].includes(a.status)).reverse())
const past = computed(() => (visits.data.value?.data ?? []).filter((a) => Date.parse(a.start) <= now).slice(0, 5))
</script>

<template>
  <div class="grid gap-4 laptop:grid-cols-2">
    <section class="rounded-lg border border-line-subtle bg-surface p-5">
      <h2 class="mb-3 text-h3 font-semibold text-fg">{{ t('patients.nextVisit') }}</h2>
      <EmptyState v-if="!upcoming.length" :icon="CalendarX" :title="t('common.notSpecified')" />
      <ul v-else class="flex flex-col gap-2">
        <li v-for="a in upcoming" :key="a.id" class="flex items-center justify-between gap-3 rounded-md bg-subtle px-3 py-2">
          <span class="text-body text-fg"><strong class="tabular">{{ dateIn(a.start, undefined, 'd MMM, EEEEEE') }} {{ timeIn(a.start) }}</strong> · {{ a.doctor?.display_name }}</span>
          <StatusBadge entity="appointment" :value="a.status" :label="t(`status.appointment.${a.status}`)" />
        </li>
      </ul>
    </section>
    <section class="rounded-lg border border-line-subtle bg-surface p-5">
      <h2 class="mb-3 text-h3 font-semibold text-fg">{{ t('patients.medicalAlerts') }}</h2>
      <p v-if="!patient.alerts.length" class="text-body text-fg-muted">{{ t('patients.noAlerts') }}</p>
      <ul v-else class="flex flex-col gap-2">
        <li v-for="a in patient.alerts" :key="a.id" class="text-body text-fg"><strong>{{ a.title }}</strong> <span class="text-caption text-fg-muted">({{ t(`enums.alertSeverity.${a.severity}`) }})</span><p v-if="a.note" class="text-fg-secondary">{{ a.note }}</p></li>
      </ul>
    </section>
    <section class="rounded-lg border border-line-subtle bg-surface p-5 laptop:col-span-2">
      <h2 class="mb-3 text-h3 font-semibold text-fg">{{ t('patients.lastVisit') }}</h2>
      <p v-if="!past.length" class="text-body text-fg-muted">{{ t('patients.noVisits') }}</p>
      <ul v-else class="divide-y divide-line-subtle">
        <li v-for="a in past" :key="a.id" class="flex flex-wrap items-center gap-3 py-2">
          <span class="w-36 text-body tabular text-fg">{{ dateIn(a.start) }}</span>
          <span class="flex-1 text-body text-fg-secondary">{{ a.services.map((s) => s.name_localized).join(', ') }} · {{ a.doctor?.display_name }}</span>
          <StatusBadge entity="appointment" :value="a.status" :label="t(`status.appointment.${a.status}`)" />
        </li>
      </ul>
    </section>
  </div>
</template>
