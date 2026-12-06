<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { ShieldOff } from 'lucide-vue-next'
import { AppButton, EmptyState } from '@tisi/ui'
const { t } = useI18n()
</script>
<template>
  <EmptyState :icon="ShieldOff" :title="t('pages.forbidden')" :description="t('pages.forbiddenText')">
    <RouterLink to="/"><AppButton variant="primary">{{ t('pages.toHome') }}</AppButton></RouterLink>
  </EmptyState>
</template>
