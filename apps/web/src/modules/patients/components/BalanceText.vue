<script setup lang="ts">
import { computed } from 'vue'
import Big from 'big.js'
import { useI18n } from 'vue-i18n'
import { formatMoney } from '@tisi/ui'

/** FIN-BR-04: «+» — долг пациента, «−» — депозит (аванс). Знак не показываем, показываем подпись. */
const props = defineProps<{ amount: string | null | undefined }>()
const { t } = useI18n()
const b = computed(() => (props.amount ? new Big(props.amount) : new Big(0)))
</script>

<template>
  <span v-if="b.gt(0)" class="tabular whitespace-nowrap font-medium text-fg-danger">{{ formatMoney(b.toFixed(2)) }} <span class="text-caption font-normal">{{ t('patients.debt').toLowerCase() }}</span></span>
  <span v-else-if="b.lt(0)" class="tabular whitespace-nowrap text-fg-success">{{ formatMoney(b.abs().toFixed(2)) }} <span class="text-caption">{{ t('patients.deposit').toLowerCase() }}</span></span>
  <span v-else class="text-fg-muted">—</span>
</template>
