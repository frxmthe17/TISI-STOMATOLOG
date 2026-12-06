<script setup lang="ts">
import { computed, nextTick, ref, watch, type Component } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { refDebounced } from '@vueuse/core'
import { Search, UserPlus, CalendarPlus, SunMoon, PanelLeft, CornerDownLeft, User, Loader2 } from 'lucide-vue-next'
import { cn, formatPhone } from '@tisi/ui'
import { useSessionStore } from '@/stores/session'
import { useUiStore } from '@/stores/ui'
import { usePatientSearch } from '@/modules/patients/api/patients'
import { dashboardLabelKey, visibleNav } from './navigation'
import { hasOpenLayer, isTypingTarget, useKeydown } from '@/composables/useHotkeys'

/**
 * SCR-1501 «Поиск и палитра» (упрощённо для Пилота-0): Ctrl/⌘+K или «/».
 * Пациенты (поиск по API) + переходы по меню + команды. Также последовательности G→D/C/P, «[», Alt+N (navigation-map §7.1).
 */
const { t } = useI18n()
const router = useRouter()
const session = useSessionStore()
const ui = useUiStore()

const open = computed({ get: () => ui.paletteOpen, set: (v: boolean) => { ui.paletteOpen = v } })
const q = ref('')
const dq = refDebounced(q, 200)
const active = ref(0)
const input = ref<HTMLInputElement>()
const listEl = ref<HTMLElement>()
let returnFocus: HTMLElement | null = null

const search = usePatientSearch(dq)

interface Item { id: string; group: 'patients' | 'navigate' | 'commands'; label: string; hint?: string; icon: Component; run: () => void }
const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е')
const match = (s: string) => !q.value.trim() || norm(s).includes(norm(q.value.trim()))

const navItems = computed<Item[]>(() => visibleNav(session.roles, session.canAny).filter((n) => n.to).map((n) => {
  const label = n.id === 'M01' ? t(dashboardLabelKey(session.roles)) : t(n.labelKey)
  return { id: `nav-${n.id}`, group: 'navigate' as const, label, icon: n.icon, run: () => router.push(n.to!) }
}))
const commands = computed<Item[]>(() => [
  ...(session.can('patients.patient.create') ? [{ id: 'cmd-new-patient', group: 'commands' as const, label: t('palette.cmd.newPatient'), hint: 'Alt+N', icon: UserPlus, run: () => router.push({ name: 'patients.list', query: { new: '1' } }) }] : []),
  ...(session.can('appointments.appointment.create') ? [{ id: 'cmd-new-appt', group: 'commands' as const, label: t('palette.cmd.newAppointment'), icon: CalendarPlus, run: () => router.push({ name: 'calendar', query: { create: '1' } }) }] : []),
  { id: 'cmd-theme', group: 'commands' as const, label: t('palette.cmd.toggleTheme'), icon: SunMoon, run: () => { ui.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' } },
  { id: 'cmd-sidebar', group: 'commands' as const, label: t('palette.cmd.toggleSidebar'), hint: '[', icon: PanelLeft, run: () => { ui.sidebarCollapsed = !ui.sidebarCollapsed } },
])
const patientItems = computed<Item[]>(() => (dq.value.trim().length >= 2 ? (search.data.value ?? []) : []).map((p) => ({
  id: `p-${p.id}`, group: 'patients' as const, label: p.display_name,
  hint: [p.card_number ? `№ ${p.card_number}` : '', p.phone_primary ? formatPhone(p.phone_primary) : ''].filter(Boolean).join(' · '),
  icon: User, run: () => router.push({ name: 'patients.detail.overview', params: { id: p.id } }),
})))
const items = computed<Item[]>(() => [...patientItems.value, ...navItems.value.filter((i) => match(i.label)), ...commands.value.filter((i) => match(i.label))])
const groups = computed(() => (['patients', 'navigate', 'commands'] as const).map((g) => ({ g, list: items.value.filter((i) => i.group === g) })).filter((x) => x.list.length))
const searching = computed(() => q.value.trim().length >= 2 && (search.isFetching.value || q.value !== dq.value))

watch(items, () => { active.value = 0 })
watch(active, async (i) => { await nextTick(); listEl.value?.querySelector(`[data-idx="${i}"]`)?.scrollIntoView({ block: 'nearest' }) })

function show() { returnFocus = document.activeElement as HTMLElement; open.value = true }
watch(open, (o) => { if (o) { q.value = ''; active.value = 0; nextTick(() => input.value?.focus()) } })
function hide() { open.value = false; nextTick(() => returnFocus?.focus?.()) }
function run(i?: Item) { if (!i) return; hide(); i.run() }
function onKey(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') { e.preventDefault(); active.value = Math.min(items.value.length - 1, active.value + 1) }
  else if (e.key === 'ArrowUp') { e.preventDefault(); active.value = Math.max(0, active.value - 1) }
  else if (e.key === 'Enter') { e.preventDefault(); run(items.value[active.value]) }
  else if (e.key === 'Escape') { e.preventDefault(); hide() }
}

// Глобальные клавиши каркаса app (navigation-map §7.1). Привязка по e.code — работает на ru/kk раскладке.
const GOTO: Record<string, string> = { KeyD: 'dashboard', KeyC: 'calendar', KeyP: 'patients.list' }
let gPressedAt = 0
useKeydown((e) => {
  const mod = e.ctrlKey || e.metaKey
  if (mod && e.code === 'KeyK') { e.preventDefault(); if (open.value) hide(); else show(); return }
  if (open.value || isTypingTarget(e) || hasOpenLayer() || mod) return
  if (e.code === 'Slash' && !e.shiftKey) { e.preventDefault(); show(); return }
  if (e.altKey && e.code === 'KeyN' && session.can('patients.patient.create')) { e.preventDefault(); router.push({ name: 'patients.list', query: { new: '1' } }); return }
  if (e.altKey) return
  if (e.code === 'BracketLeft') { ui.sidebarCollapsed = !ui.sidebarCollapsed; return }
  if (e.code === 'KeyG') { gPressedAt = Date.now(); return }
  if (gPressedAt && Date.now() - gPressedAt < 1000 && GOTO[e.code]) { gPressedAt = 0; router.push({ name: GOTO[e.code] }) }
})
defineExpose({ show })
const activeId = computed(() => { const i = items.value[active.value]; return i ? `pal-${i.id}` : undefined })
const indexOf = (i: Item) => items.value.indexOf(i)
</script>

<template>
  <Teleport to="body">
    <Transition enter-from-class="opacity-0" enter-active-class="transition-opacity duration-(--duration-base) ease-(--ease-enter)" leave-active-class="transition-opacity duration-(--duration-fast) ease-(--ease-exit)" leave-to-class="opacity-0">
      <div v-if="open" data-palette-open class="fixed inset-0 z-modal flex items-start justify-center bg-scrim px-3 pt-[12vh]" @mousedown.self="hide">
        <div role="dialog" aria-modal="true" :aria-label="t('shell.search')" class="palette-panel flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-line-subtle bg-raised text-fg shadow-lg">
          <div class="flex items-center gap-3 border-b border-line-subtle px-4">
            <Search class="size-5 shrink-0 text-fg-muted" aria-hidden="true" />
            <input
              ref="input" v-model="q" type="text" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list"
              :aria-activedescendant="activeId"
              :placeholder="t('palette.placeholder')" class="h-14 flex-1 bg-transparent text-body-lg outline-none placeholder:text-fg-muted" @keydown="onKey"
            />
            <Loader2 v-if="searching" class="size-4 animate-spin text-fg-muted" aria-hidden="true" />
            <kbd class="rounded-sm border border-line-subtle px-1.5 text-caption text-fg-muted">Esc</kbd>
          </div>
          <div id="palette-list" ref="listEl" role="listbox" class="flex-1 overflow-y-auto p-2">
            <p v-if="q.trim().length === 1" class="px-3 py-2 text-caption text-fg-muted">{{ t('palette.typeMore') }}</p>
            <template v-for="grp in groups" :key="grp.g">
              <p class="px-3 pt-2 pb-1 text-caption font-semibold tracking-wide text-fg-muted uppercase">{{ t(`palette.${grp.g}`) }}</p>
              <div
                v-for="i in grp.list" :id="`pal-${i.id}`" :key="i.id" role="option" :data-idx="indexOf(i)" :aria-selected="indexOf(i) === active"
                :class="cn('flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-body transition-colors duration-(--duration-fast)', indexOf(i) === active ? 'bg-selected text-fg' : 'text-fg-secondary')"
                @mousemove="active = indexOf(i)" @click="run(i)"
              >
                <component :is="i.icon" class="size-4 shrink-0" aria-hidden="true" />
                <span class="flex-1 truncate font-medium text-fg">{{ i.label }}</span>
                <span v-if="i.hint" class="text-caption text-fg-muted tabular">{{ i.hint }}</span>
                <CornerDownLeft v-if="indexOf(i) === active" class="size-3.5 text-fg-muted" aria-hidden="true" />
              </div>
            </template>
            <p v-if="!groups.length && !searching" class="px-3 py-6 text-center text-body text-fg-muted">{{ t('palette.noResults') }}</p>
          </div>
          <p class="border-t border-line-subtle px-4 py-2 text-caption text-fg-muted">{{ t('palette.hint') }}</p>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.palette-panel { animation: tisi-rise-in var(--duration-base) var(--ease-enter) both; }
</style>
