<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import { cn } from '@tisi/ui'
import { useSessionStore } from '@/stores/session'
import { useUiStore } from '@/stores/ui'
import { dashboardLabelKey, visibleNav } from './navigation'

const { t } = useI18n()
const session = useSessionStore()
const ui = useUiStore()
const items = computed(() => visibleNav(session.roles, session.canAny))
const label = (id: string, key: string) => (id === 'M01' ? t(dashboardLabelKey(session.roles)) : t(key))
const emit = defineEmits<{ navigate: [] }>()
</script>

<template>
  <nav :aria-label="t('shell.openMenu')" :class="cn('flex h-full flex-col overflow-hidden border-r border-line-subtle bg-surface transition-[width] duration-(--duration-slow) ease-(--ease-standard)', ui.sidebarCollapsed ? 'w-16' : 'w-60')">
    <div class="flex h-14 items-center gap-2 px-4">
      <img src="/favicon.svg" alt="" class="size-7" />
      <Transition enter-from-class="opacity-0" enter-active-class="transition-opacity duration-(--duration-base) delay-75"><span v-if="!ui.sidebarCollapsed" class="text-h3 font-bold tracking-tight text-fg">Tisi</span></Transition>
    </div>
    <ul class="flex flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-2">
      <li v-for="item in items" :key="item.id">
        <RouterLink
          v-if="item.to"
          :to="item.to"
          custom
          v-slot="{ href, navigate, isActive }"
        >
          <a
            :href="href"
            :aria-current="isActive ? 'page' : undefined"
            :title="ui.sidebarCollapsed ? label(item.id, item.labelKey) : undefined"
            :class="cn('group relative flex h-10 items-center gap-3 rounded-md px-3 text-body font-medium transition-colors duration-(--duration-fast) focus-visible:focus-ring',
              isActive ? 'bg-selected text-fg-link' : 'text-fg-secondary hover:bg-subtle hover:text-fg')"
            @click="(e) => { navigate(e); emit('navigate') }"
          >
            <span :class="cn('absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-action-primary transition-transform duration-(--duration-base) ease-(--ease-standard)', isActive ? 'scale-y-100' : 'scale-y-0')" aria-hidden="true" />
            <component :is="item.icon" class="size-5 shrink-0 transition-transform duration-(--duration-fast) group-hover:scale-110" aria-hidden="true" />
            <span v-if="!ui.sidebarCollapsed" class="truncate">{{ label(item.id, item.labelKey) }}</span>
          </a>
        </RouterLink>
        <span
          v-else
          :title="t('nav.soon')"
          class="flex h-10 cursor-default items-center gap-3 rounded-md px-3 text-body text-fg-disabled"
          aria-disabled="true"
        >
          <component :is="item.icon" class="size-5 shrink-0" aria-hidden="true" />
          <template v-if="!ui.sidebarCollapsed">
            <span class="flex-1 truncate">{{ label(item.id, item.labelKey) }}</span>
            <span class="rounded-sm bg-subtle px-1.5 text-caption">{{ t('nav.soon') }}</span>
          </template>
        </span>
      </li>
    </ul>
    <button
      type="button"
      class="m-2 hidden h-10 items-center gap-3 rounded-md px-3 text-body text-fg-secondary hover:bg-subtle focus-visible:focus-ring laptop:flex"
      @click="ui.sidebarCollapsed = !ui.sidebarCollapsed"
    >
      <component :is="ui.sidebarCollapsed ? PanelLeftOpen : PanelLeftClose" class="size-5 shrink-0" aria-hidden="true" />
      <span v-if="!ui.sidebarCollapsed">{{ t('shell.collapse') }}</span>
      <span v-else class="sr-only">{{ t('shell.expand') }}</span>
    </button>
  </nav>
</template>
