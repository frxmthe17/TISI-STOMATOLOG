<script setup lang="ts">
import { computed, type Component } from 'vue'
import { Loader2 } from 'lucide-vue-next'
import { cn } from '../utils/cn'

export interface AppButtonProps {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md' | 'lg'
  type?: 'button' | 'submit' | 'reset'
  icon?: Component
  iconOnly?: boolean
  loading?: boolean
  disabled?: boolean
  block?: boolean
}
const props = withDefaults(defineProps<AppButtonProps>(), { variant: 'secondary', size: 'md', type: 'button' })

const classes = computed(() => cn(
  'relative inline-flex items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap select-none',
  'transition-[background-color,border-color,color,box-shadow,transform] duration-(--duration-fast) ease-(--ease-standard) focus-visible:focus-ring disabled:cursor-not-allowed',
  'enabled:active:scale-[0.97]',
  props.size === 'sm' && 'h-(--control-h-sm) px-3 text-body',
  props.size === 'md' && 'h-(--control-h) px-4 text-body',
  props.size === 'lg' && 'h-(--control-h-lg) px-5 text-body-lg',
  props.iconOnly && 'aspect-square px-0',
  props.block && 'w-full',
  props.variant === 'primary' && 'bg-action-primary text-fg-on-accent hover:bg-action-primary-hover active:bg-action-primary-active disabled:bg-muted disabled:text-fg-disabled',
  props.variant === 'secondary' && 'border border-line-input bg-action-secondary text-fg shadow-xs hover:bg-action-secondary-hover disabled:bg-muted disabled:text-fg-disabled disabled:border-line-subtle',
  props.variant === 'ghost' && 'text-action-ghost hover:bg-action-ghost-hover disabled:text-fg-disabled',
  props.variant === 'danger' && 'bg-action-danger text-fg-on-accent hover:bg-action-danger-hover disabled:bg-muted disabled:text-fg-disabled',
))
</script>

<template>
  <button :type="type" :class="classes" :disabled="disabled || loading" :aria-busy="loading || undefined">
    <Loader2 v-if="loading" class="size-(--icon-size) animate-spin" aria-hidden="true" />
    <component :is="icon" v-else-if="icon" class="size-(--icon-size) shrink-0" aria-hidden="true" />
    <span v-if="!iconOnly"><slot /></span>
    <span v-else class="sr-only"><slot /></span>
  </button>
</template>
