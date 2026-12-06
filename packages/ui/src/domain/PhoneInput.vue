<script setup lang="ts">
import { ref, watch } from 'vue'
import type { MaskInputOptions } from 'maska'
import { formatPhone, normalizePhone } from '../format'
import AppInput from '../components/AppInput.vue'

/**
 * v-model — E.164 или null. Маска «+7 7XX XXX XX XX» (D-010).
 * Принимает ввод и вставку в любом виде: 8 701…, 701…, +7 701…, 7 701… — лишняя «8»/«7» в начале срезается.
 */
const model = defineModel<string | null>()
defineProps<{ invalid?: boolean }>()
const text = ref(model.value ? formatPhone(model.value) : '')
watch(model, (v) => { if (normalizePhone(text.value) !== v) text.value = v ? formatPhone(v) : '' })

const mask: MaskInputOptions = {
  mask: '+7 ### ### ## ##',
  eager: true,
  preProcess: (v: string) => {
    let d = v.replace(/\D/g, '')
    if (v.trim().startsWith('+7')) d = d.slice(1)
    if (d.length > 10 && /^[78]/.test(d)) d = d.slice(1)
    d = d.slice(0, 10)
    // Возвращаем с префиксом: иначе первая «7» номера (70x/77x) совпадёт с литералом «7» маски и пропадёт.
    return d ? `+7${d}` : ''
  },
}
function onInput(v: string | null | undefined) {
  text.value = v ?? ''
  model.value = normalizePhone(text.value)
}
</script>

<template>
  <AppInput :model-value="text" :mask="mask" type="tel" inputmode="tel" autocomplete="tel" placeholder="+7 7__ ___ __ __" :invalid="invalid" @update:model-value="onInput" />
</template>
