<script setup lang="ts">
import { computed } from 'vue'
import Big from 'big.js'
import { formatMoney } from '../format'
import { cn } from '../utils/cn'

const props = defineProps<{ value: string | number | null | undefined; locale?: string; signed?: boolean; debtIsNegative?: boolean }>()
const negative = computed(() => props.value !== null && props.value !== undefined && props.value !== '' && new Big(props.value).lt(0))
</script>

<template>
  <span :class="cn('tabular whitespace-nowrap', negative && 'text-fg-danger')">{{ formatMoney(value, locale) }}</span>
</template>
