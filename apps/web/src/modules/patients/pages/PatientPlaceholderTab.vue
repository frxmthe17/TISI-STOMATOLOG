<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Hammer } from 'lucide-vue-next'
import { EmptyState } from '@tisi/ui'
const { t } = useI18n()
</script>
<template>
  <EmptyState :icon="Hammer" :title="t('nav.soon')" :description="t('patients.comingSoon')" />
</template>
