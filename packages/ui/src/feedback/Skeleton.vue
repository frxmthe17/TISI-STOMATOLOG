<script setup lang="ts">
defineProps<{ lines?: number }>()
</script>

<template>
  <div class="flex flex-col gap-3" aria-hidden="true">
    <div v-for="i in (lines ?? 3)" :key="i" class="h-4 rounded-sm bg-[linear-gradient(90deg,var(--color-bg-muted)_25%,var(--color-bg-subtle)_50%,var(--color-bg-muted)_75%)] bg-[length:200%_100%] animate-shimmer" :style="{ width: `${100 - ((i * 17) % 40)}%` }" />
  </div>
</template>
