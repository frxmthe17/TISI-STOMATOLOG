<script setup lang="ts">
import { computed } from 'vue'
import { CheckCircle2 } from 'lucide-vue-next'
import AppInput from '../components/AppInput.vue'

defineOptions({ inheritAttrs: false })
/** ИИН: только 12 цифр (маска), галочка, когда контрольная сумма верна (`valid` передаёт родитель — проверка в @tisi/contracts). */
const model = defineModel<string | null>()
const props = defineProps<{ invalid?: boolean; valid?: boolean }>()
const showOk = computed(() => props.valid && (model.value?.length ?? 0) === 12)
</script>

<template>
  <div class="relative">
    <AppInput v-bind="$attrs" v-model="model" mask="############" inputmode="numeric" autocomplete="off" placeholder="____________" class="tabular tracking-wider" :invalid="invalid" />
    <Transition enter-from-class="opacity-0 scale-50" enter-active-class="transition duration-(--duration-base) ease-(--ease-enter)" leave-active-class="transition duration-(--duration-fast)" leave-to-class="opacity-0">
      <CheckCircle2 v-if="showOk" class="pointer-events-none absolute top-1/2 right-3 size-5 -translate-y-1/2 text-fg-success" aria-hidden="true" />
    </Transition>
  </div>
</template>
