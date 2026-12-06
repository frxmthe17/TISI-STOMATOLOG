<script setup lang="ts">
import { useCountUp } from '@/composables/useCountUp'

/** Число, которое плавно «досчитывается» при изменении (≤ 280 ms). */
const props = defineProps<{ value: number }>()
const shown = useCountUp(() => props.value)
</script>

<template><span>{{ shown }}</span></template>
