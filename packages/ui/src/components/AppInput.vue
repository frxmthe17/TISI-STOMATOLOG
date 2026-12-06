<script setup lang="ts">
import { computed, ref, useSlots, type Component } from 'vue'
import { X } from 'lucide-vue-next'
import { vMaska } from 'maska/vue'
import type { MaskInputOptions } from 'maska'
import { cn } from '../utils/cn'

/**
 * Базовое поле ввода.
 * - `mask` — маска maska (строка `#` = цифра или объект с preProcess/number), см. PhoneInput, IinInput.
 * - `icon` — иконка слева; `clearable` — крестик очистки (Esc тоже очищает).
 * - Слот `suffix` — справа (единицы, «₸», подсказка).
 */
defineOptions({ inheritAttrs: false })
const model = defineModel<string | null>()
const props = defineProps<{ invalid?: boolean; mask?: MaskInputOptions | string; icon?: Component; clearable?: boolean; clearLabel?: string }>()
const emit = defineEmits<{ clear: [] }>()
const slots = useSlots()
const el = ref<HTMLInputElement>()
const hasValue = computed(() => !!model.value)
function clear() { model.value = ''; emit('clear'); el.value?.focus() }
function onKeydown(e: KeyboardEvent) { if (e.key === 'Escape' && props.clearable && hasValue.value) { e.stopPropagation(); clear() } }
defineExpose({ focus: () => el.value?.focus(), el })
</script>

<template>
  <div class="relative w-full">
    <component :is="icon" v-if="icon" class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted" aria-hidden="true" />
    <input
      ref="el"
      v-maska="mask"
      v-bind="$attrs"
      :value="model ?? ''"
      :aria-invalid="invalid || undefined"
      :class="cn(
        'h-(--control-h) w-full rounded-md border bg-surface px-3 text-body-lg text-fg placeholder:text-fg-muted',
        'border-line-input transition-[border-color,box-shadow] duration-(--duration-fast) hover:border-fg-muted focus-visible:focus-ring',
        'disabled:cursor-not-allowed disabled:border-line-subtle disabled:bg-muted disabled:text-fg-disabled',
        icon && 'pl-9',
        (clearable || slots.suffix) && 'pr-9',
        invalid && 'border-line-danger hover:border-line-danger',
      )"
      @input="model = ($event.target as HTMLInputElement).value"
      @keydown="onKeydown"
    >
    <span v-if="slots.suffix && !(clearable && hasValue)" class="absolute top-1/2 right-3 -translate-y-1/2 text-body text-fg-muted"><slot name="suffix" /></span>
    <Transition enter-from-class="opacity-0 scale-75" enter-active-class="transition duration-(--duration-fast)" leave-active-class="transition duration-(--duration-fast)" leave-to-class="opacity-0 scale-75">
      <button
        v-if="clearable && hasValue"
        type="button"
        tabindex="-1"
        class="absolute top-1/2 right-2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-sm text-fg-muted hover:bg-subtle hover:text-fg"
        :aria-label="clearLabel ?? 'Очистить'"
        @click="clear"
      ><X class="size-4" aria-hidden="true" /></button>
    </Transition>
  </div>
</template>
