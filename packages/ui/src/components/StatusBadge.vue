<script setup lang="ts">
import { computed } from 'vue'
import { statusMeta, TONE_CLASSES } from '../status/registry'
import { cn } from '../utils/cn'

const props = defineProps<{ entity: string; value: string; label: string; compact?: boolean }>()
const meta = computed(() => statusMeta(props.entity, props.value))
</script>

<template>
  <span :class="cn('inline-flex items-center gap-1 rounded-sm px-2 py-0.5 text-caption font-medium', TONE_CLASSES[meta.tone])">
    <component :is="meta.icon" class="size-3.5 shrink-0" aria-hidden="true" />
    <span :class="cn(meta.strike && 'line-through', compact && 'sr-only')">{{ label }}</span>
  </span>
</template>
