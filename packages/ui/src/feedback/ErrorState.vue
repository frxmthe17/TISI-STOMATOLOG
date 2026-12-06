<script setup lang="ts">
import { AlertTriangle, RotateCw } from 'lucide-vue-next'
import AppButton from '../components/AppButton.vue'
defineProps<{ title: string; description?: string; retryLabel?: string; requestId?: string }>()
defineEmits<{ retry: [] }>()
</script>

<template>
  <div class="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center" role="alert">
    <AlertTriangle class="size-10 text-fg-danger" aria-hidden="true" />
    <p class="text-h3 font-semibold text-fg">{{ title }}</p>
    <p v-if="description" class="max-w-md text-body text-fg-secondary">{{ description }}</p>
    <p v-if="requestId" class="text-caption text-fg-muted">ID: {{ requestId }}</p>
    <AppButton v-if="retryLabel" :icon="RotateCw" @click="$emit('retry')">{{ retryLabel }}</AppButton>
  </div>
</template>
