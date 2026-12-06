<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useIsFetching, useIsMutating } from '@tanstack/vue-query'
import { useI18n } from 'vue-i18n'

/** Тонкая полоса сверху (design-system ProgressBar, 2 px): переходы между экранами и фоновые запросы. Показ — через 150 мс. */
const { t } = useI18n()
const router = useRouter()
const navigating = ref(false)
router.beforeEach(() => { navigating.value = true })
router.afterEach(() => { navigating.value = false })
router.onError(() => { navigating.value = false })
const fetching = useIsFetching()
const mutating = useIsMutating()
const busy = computed(() => navigating.value || fetching.value > 0 || mutating.value > 0)
const visible = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
watch(busy, (b) => {
  clearTimeout(timer)
  if (b) timer = setTimeout(() => { visible.value = true }, 150)
  else visible.value = false
})
</script>

<template>
  <Transition leave-active-class="transition-opacity duration-(--duration-base)" leave-to-class="opacity-0">
    <div v-if="visible" class="pointer-events-none fixed inset-x-0 top-0 z-tooltip h-0.5 overflow-hidden" role="progressbar" :aria-label="t('shell.progress')">
      <div class="h-full w-full origin-left animate-progress bg-action-primary" />
    </div>
  </Transition>
</template>
