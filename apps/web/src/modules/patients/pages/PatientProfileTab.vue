<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { formatPhone } from '@tisi/ui'
import type { Patient } from '@tisi/contracts'

/** SCR-314 «Профиль» — просмотр. Редактирование — следующая итерация. */
defineProps<{ patient: Patient }>()
const { t } = useI18n()
</script>

<template>
  <dl class="grid max-w-3xl gap-x-8 gap-y-4 rounded-lg border border-line-subtle bg-surface p-5 tablet:grid-cols-2">
    <div><dt class="text-caption text-fg-muted">{{ t('patients.birthDate') }}</dt><dd class="text-body-lg text-fg">{{ patient.birth_date ?? '—' }}</dd></div>
    <div><dt class="text-caption text-fg-muted">{{ t('patients.sex') }}</dt><dd class="text-body-lg text-fg">{{ patient.sex ? t(`enums.sex.${patient.sex}`) : '—' }}</dd></div>
    <div><dt class="text-caption text-fg-muted">{{ t('patients.iin') }}</dt><dd class="text-body-lg tabular text-fg">{{ patient.iin_masked ?? '—' }}</dd></div>
    <div><dt class="text-caption text-fg-muted">{{ t('patients.phone') }}</dt><dd class="text-body-lg tabular text-fg">{{ formatPhone(patient.phone_primary) }}</dd></div>
    <div><dt class="text-caption text-fg-muted">{{ t('patients.email') }}</dt><dd class="text-body-lg text-fg">{{ patient.email ?? '—' }}</dd></div>
    <div><dt class="text-caption text-fg-muted">{{ t('patients.channel') }}</dt><dd class="text-body-lg text-fg">{{ patient.preferred_channel ? t(`enums.channel.${patient.preferred_channel}`) : '—' }}</dd></div>
    <div><dt class="text-caption text-fg-muted">{{ t('patients.language') }}</dt><dd class="text-body-lg text-fg">{{ patient.preferred_locale ? t(`enums.locale.${patient.preferred_locale}`) : '—' }}</dd></div>
    <div><dt class="text-caption text-fg-muted">{{ t('patients.doctor') }}</dt><dd class="text-body-lg text-fg">{{ patient.primary_doctor?.display_name ?? '—' }}</dd></div>
    <div class="tablet:col-span-2"><dt class="text-caption text-fg-muted">{{ t('patients.notes') }}</dt><dd class="text-body-lg whitespace-pre-line text-fg">{{ patient.notes ?? '—' }}</dd></div>
  </dl>
</template>
