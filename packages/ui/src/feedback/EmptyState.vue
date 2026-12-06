<script setup lang="ts">
import type { Component } from 'vue'
defineProps<{ title: string; description?: string; icon?: Component }>()
</script>

<template>
  <div class="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
    <component :is="icon" v-if="icon" class="size-10 text-fg-muted" aria-hidden="true" />
    <p class="text-h3 font-semibold text-fg">{{ title }}</p>
    <p v-if="description" class="max-w-md text-body text-fg-secondary">{{ description }}</p>
    <div v-if="$slots.default" class="mt-2 flex gap-2"><slot /></div>
  </div>
</template>
