<script setup lang="ts">
import Skeleton from './Skeleton.vue'
import ErrorState from './ErrorState.vue'

/** Единое отображение загрузки/ошибки/пустоты блока (frontend-architecture §14.2). */
defineProps<{ loading: boolean; error?: unknown; empty?: boolean; errorTitle: string; retryLabel: string; skeletonLines?: number }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="loading" class="skeleton-delay p-(--space-panel)" aria-busy="true"><Skeleton :lines="skeletonLines ?? 5" /></div>
  <ErrorState v-else-if="error" :title="errorTitle" :retry-label="retryLabel" @retry="$emit('retry')" />
  <slot v-else-if="empty" name="empty" />
  <div v-else class="animate-fade-in"><slot /></div>
</template>
