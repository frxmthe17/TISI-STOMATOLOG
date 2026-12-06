<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import Menu from 'primevue/menu'
import { Menu as MenuIcon, Building2, ChevronDown, Search } from 'lucide-vue-next'
import { AppAvatar, AppButton, initials } from '@tisi/ui'
import { useSessionStore } from '@/stores/session'
import { useUiStore } from '@/stores/ui'
import { queryClient } from '@/app/plugins/query'

const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const ui = useUiStore()
const menu = ref<InstanceType<typeof Menu>>()
const isMock = import.meta.env.VITE_API_MOCK === 'true'

const items = [
  { label: t('shell.themeSystem'), command: () => { ui.theme = 'system' } },
  { label: t('shell.themeLight'), command: () => { ui.theme = 'light' } },
  { label: t('shell.themeDark'), command: () => { ui.theme = 'dark' } },
  { separator: true },
  { label: t('shell.tabletMode'), command: () => { ui.tablet = !ui.tablet } },
  ...(isMock ? [{ separator: true }, { label: t('shell.resetDemo'), command: async () => { (await import('@/mocks/db')).resetDb(); location.reload() } }] : []),
  { separator: true },
  { label: t('shell.logout'), command: async () => { await session.logout(); queryClient.clear(); router.push({ name: 'auth.login' }) } },
]
</script>

<template>
  <header class="sticky top-0 z-header flex h-14 items-center gap-3 border-b border-line-subtle bg-surface px-(--space-page-x)">
    <AppButton class="laptop:hidden" variant="ghost" icon-only :icon="MenuIcon" @click="ui.mobileNavOpen = true">{{ t('shell.openMenu') }}</AppButton>
    <div class="flex min-w-0 items-center gap-2 text-body text-fg-secondary">
      <Building2 class="size-4 shrink-0" aria-hidden="true" />
      <span class="truncate font-medium text-fg">{{ session.me?.organization.name }}</span>
      <span aria-hidden="true">·</span>
      <span class="truncate">{{ session.branch?.name }}</span>
    </div>
    <div class="flex-1" />
    <button
      type="button"
      class="group flex h-9 items-center gap-2 rounded-md border border-line-input bg-canvas px-3 text-body text-fg-muted transition-colors duration-(--duration-fast) hover:border-fg-muted hover:text-fg-secondary focus-visible:focus-ring tablet:w-72"
      :aria-label="t('shell.search')"
      aria-keyshortcuts="Control+K"
      @click="ui.paletteOpen = true"
    >
      <Search class="size-4 shrink-0" aria-hidden="true" />
      <span class="hidden flex-1 truncate text-left whitespace-nowrap tablet:inline">{{ t('shell.searchHint') }}</span>
      <kbd class="hidden rounded-sm border border-line-subtle bg-surface px-1.5 text-caption tablet:inline">Ctrl K</kbd>
    </button>
    <button
      type="button"
      class="flex items-center gap-2 rounded-md px-2 py-1 transition-colors duration-(--duration-fast) hover:bg-subtle focus-visible:focus-ring"
      :aria-label="t('shell.userMenu')"
      aria-haspopup="menu"
      @click="(e) => menu?.toggle(e)"
    >
      <AppAvatar v-if="session.me" :text="initials(session.me.user)" size="sm" />
      <span class="hidden text-left tablet:block">
        <span class="block text-body font-medium text-fg">{{ session.me?.user.first_name }} {{ session.me?.user.last_name }}</span>
        <span class="block text-caption text-fg-muted">{{ session.me?.membership.roles.map((r) => r.name).join(', ') }}</span>
      </span>
      <ChevronDown class="size-4 text-fg-muted" aria-hidden="true" />
    </button>
    <Menu ref="menu" :model="items" popup />
  </header>
</template>
