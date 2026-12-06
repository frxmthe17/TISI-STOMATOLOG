<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { FileQuestion } from 'lucide-vue-next'
import { AppButton, EmptyState } from '@tisi/ui'
const { t } = useI18n()
</script>
<template>
  <EmptyState :icon="FileQuestion" :title="t('pages.notFound')" :description="t('pages.notFoundText')">
    <RouterLink to="/"><AppButton variant="primary">{{ t('pages.toHome') }}</AppButton></RouterLink>
  </EmptyState>
</template>
