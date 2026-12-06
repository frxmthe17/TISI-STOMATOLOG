<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Info } from 'lucide-vue-next'
import AppSidebar from '@/components/shell/AppSidebar.vue'
import AppHeader from '@/components/shell/AppHeader.vue'
import { useUiStore } from '@/stores/ui'

const { t } = useI18n()
const ui = useUiStore()
const isMock = import.meta.env.VITE_API_MOCK === 'true'
</script>

<template>
  <div class="flex h-dvh bg-canvas">
    <aside class="hidden shrink-0 laptop:block"><AppSidebar /></aside>
    <Transition
      enter-from-class="opacity-0 [&>aside]:-translate-x-full" enter-active-class="transition-opacity duration-(--duration-slow) ease-(--ease-enter) [&>aside]:transition-transform [&>aside]:duration-(--duration-slow) [&>aside]:ease-(--ease-enter)"
      leave-active-class="transition-opacity duration-(--duration-base) ease-(--ease-exit) [&>aside]:transition-transform [&>aside]:duration-(--duration-base) [&>aside]:ease-(--ease-exit)" leave-to-class="opacity-0 [&>aside]:-translate-x-full"
    >
      <div v-if="ui.mobileNavOpen" class="fixed inset-0 z-overlay laptop:hidden" @keydown.esc="ui.mobileNavOpen = false">
        <div class="absolute inset-0 bg-scrim" @click="ui.mobileNavOpen = false" />
        <aside class="relative h-full w-fit shadow-lg"><AppSidebar @navigate="ui.mobileNavOpen = false" /></aside>
      </div>
    </Transition>
    <div class="flex min-w-0 flex-1 flex-col">
      <div v-if="isMock" class="flex items-center justify-center gap-2 bg-status-info-bg px-4 py-1 text-caption text-status-info-fg">
        <Info class="size-3.5" aria-hidden="true" />{{ t('shell.mockBanner') }}
      </div>
      <AppHeader />
      <main id="main" class="min-h-0 flex-1 overflow-auto"><slot /></main>
    </div>
  </div>
</template>
