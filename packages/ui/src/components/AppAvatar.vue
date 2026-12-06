<script setup lang="ts">
import { cn } from '../utils/cn'
defineProps<{ text: string; color?: string | null; size?: 'sm' | 'md' | 'lg' }>()
</script>

<template>
  <span
    :class="cn('inline-flex shrink-0 items-center justify-center rounded-full bg-subtle font-semibold text-fg-secondary',
      size === 'sm' ? 'size-7 text-caption' : size === 'lg' ? 'size-12 text-h3' : 'size-9 text-body')"
    :style="color ? { boxShadow: `inset 0 0 0 2px ${color}` } : undefined"
    aria-hidden="true"
  >{{ text }}</span>
</template>
