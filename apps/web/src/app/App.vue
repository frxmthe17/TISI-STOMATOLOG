<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { Toaster } from 'vue-sonner'
import AppLayout from '@/layouts/AppLayout.vue'
import AuthLayout from '@/layouts/AuthLayout.vue'
import BlankLayout from '@/layouts/BlankLayout.vue'
import GlobalProgress from '@/components/shell/GlobalProgress.vue'
import CommandPalette from '@/components/shell/CommandPalette.vue'
import { useUiStore } from '@/stores/ui'

const route = useRoute()
const ui = useUiStore()
const layout = computed(() => ({ app: AppLayout, auth: AuthLayout, blank: BlankLayout, focus: BlankLayout })[route.meta.layout ?? 'blank'])
const toasterTheme = computed(() => (ui.theme === 'system' ? 'system' : ui.theme))
/** Ключ перехода — верхний уровень маршрута: вкладки внутри карточки пациента не перерисовывают весь экран. */
const pageKey = (r: typeof route) => r.matched[0]?.path ?? r.path
</script>

<template>
  <a href="#main" class="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-tooltip focus:rounded-md focus:bg-surface focus:p-2">Перейти к содержимому</a>
  <GlobalProgress />
  <RouterView v-slot="{ Component, route: r }">
    <component :is="layout">
      <Transition name="page" mode="out-in">
        <component :is="Component" :key="pageKey(r)" />
      </Transition>
    </component>
  </RouterView>
  <CommandPalette v-if="route.meta.layout === 'app'" />
  <Toaster position="bottom-center" :theme="toasterTheme" rich-colors close-button :visible-toasts="4" :gap="8" :offset="24" />
</template>

<style>
/* vue-sonner → токены Tisi (design-system §3, §6.5). */
[data-sonner-toaster] {
  --normal-bg: var(--color-bg-raised);
  --normal-border: var(--color-border-subtle);
  --normal-text: var(--color-text-primary);
  --success-bg: var(--status-success-bg);
  --success-border: var(--status-success-stripe);
  --success-text: var(--status-success-fg);
  --error-bg: var(--status-danger-bg);
  --error-border: var(--status-danger-stripe);
  --error-text: var(--status-danger-fg);
  --info-bg: var(--status-info-bg);
  --info-border: var(--status-info-stripe);
  --info-text: var(--status-info-fg);
  --warning-bg: var(--status-warning-bg);
  --warning-border: var(--status-warning-stripe);
  --warning-text: var(--status-warning-fg);
  --border-radius: var(--radius-lg);
  font-family: var(--font-sans);
}
[data-sonner-toast] [data-title] { font-weight: 600; font-size: var(--text-body); }
[data-sonner-toast] [data-description] { font-size: var(--text-body); opacity: 0.9; }
[data-sonner-toast] [data-button] { font-weight: 600; border-radius: var(--radius-md); }
</style>
