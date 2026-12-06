<script setup lang="ts">
import { useId } from 'vue'

const props = defineProps<{ label: string; error?: string | null; hint?: string; required?: boolean; id?: string }>()
const autoId = useId()
const fieldId = props.id ?? `f-${autoId}`
</script>

<template>
  <div class="flex flex-col gap-2">
    <label :for="fieldId" class="text-body font-medium text-fg-secondary">
      {{ label }}<span v-if="required" class="text-fg-danger" aria-hidden="true"> *</span>
    </label>
    <slot :id="fieldId" :invalid="!!error" :describedby="error ? `${fieldId}-err` : hint ? `${fieldId}-hint` : undefined" />
    <p v-if="error" :id="`${fieldId}-err`" class="text-caption text-fg-danger" role="alert">{{ error }}</p>
    <p v-else-if="hint" :id="`${fieldId}-hint`" class="text-caption text-fg-muted">{{ hint }}</p>
  </div>
</template>
