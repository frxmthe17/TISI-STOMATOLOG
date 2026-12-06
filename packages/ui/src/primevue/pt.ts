import type { PrimeVuePTOptions } from 'primevue/config'

/** PT-пресет: Dialog, Drawer, Select, Menu. Тосты — vue-sonner (apps/web), не PrimeVue Toast.
 * Анимации — design-system §6.5: modal/drawer — slow (280 ms), меню/выпадающие — base (200 ms), выход = 0,75 × вход. */
const overlayTransition = {
  enterFromClass: 'opacity-0 -translate-y-1 scale-[0.98]',
  enterActiveClass: 'transition duration-(--duration-base) ease-(--ease-enter) origin-top',
  leaveActiveClass: 'transition duration-(--duration-fast) ease-(--ease-exit)',
  leaveToClass: 'opacity-0',
}
export const tisiPt: PrimeVuePTOptions = {
  dialog: {
    root: { class: 'flex max-h-[90vh] w-[min(560px,calc(100vw-24px))] flex-col rounded-xl bg-raised text-fg shadow-lg' },
    header: { class: 'flex items-center justify-between gap-4 border-b border-line-subtle px-6 py-4' },
    title: { class: 'text-h3 font-semibold' },
    headerActions: { class: 'flex items-center gap-1' },
    pcCloseButton: { root: { class: 'inline-flex size-9 items-center justify-center rounded-md text-fg-secondary hover:bg-subtle focus-visible:focus-ring' } },
    content: { class: 'overflow-y-auto px-6 py-5' },
    footer: { class: 'flex justify-end gap-2 border-t border-line-subtle px-6 py-4' },
    mask: { class: 'fixed inset-0 flex items-center justify-center bg-scrim animate-fade-in' },
    transition: {
      enterFromClass: 'opacity-0 scale-95 translate-y-2',
      enterActiveClass: 'transition duration-(--duration-slow) ease-(--ease-enter)',
      leaveActiveClass: 'transition duration-(--duration-base) ease-(--ease-exit)',
      leaveToClass: 'opacity-0 scale-95',
    },
  },
  drawer: {
    root: { class: 'flex h-full w-[min(480px,100vw)] flex-col bg-raised text-fg shadow-lg' },
    header: { class: 'flex items-center justify-between gap-4 border-b border-line-subtle px-6 py-4' },
    title: { class: 'text-h3 font-semibold' },
    pcCloseButton: { root: { class: 'inline-flex size-9 items-center justify-center rounded-md text-fg-secondary hover:bg-subtle focus-visible:focus-ring' } },
    content: { class: 'flex-1 overflow-y-auto px-6 py-5' },
    footer: { class: 'flex justify-end gap-2 border-t border-line-subtle px-6 py-4' },
    mask: { class: 'fixed inset-0 flex justify-end bg-scrim animate-fade-in' },
    transition: {
      enterFromClass: 'translate-x-full',
      enterActiveClass: 'transition-transform duration-(--duration-slow) ease-(--ease-enter)',
      leaveActiveClass: 'transition-transform duration-(--duration-base) ease-(--ease-exit)',
      leaveToClass: 'translate-x-full',
    },
  },
  select: {
    root: { class: 'relative inline-flex h-(--control-h) w-full cursor-pointer items-center rounded-md border border-line-input bg-surface text-body-lg text-fg' },
    label: { class: 'flex-1 truncate px-3' },
    dropdown: { class: 'flex w-10 items-center justify-center text-fg-secondary' },
    overlay: { class: 'mt-1 rounded-lg border border-line-subtle bg-raised shadow-md' },
    transition: overlayTransition,
    listContainer: { class: 'max-h-72 overflow-auto py-1' },
    option: { class: 'flex min-h-(--control-h) cursor-pointer items-center px-3 text-body transition-colors duration-(--duration-fast) hover:bg-subtle aria-selected:bg-selected aria-selected:font-medium' },
  },
  menu: {
    root: { class: 'min-w-48 rounded-lg border border-line-subtle bg-raised py-1 text-fg shadow-md' },
    itemContent: { class: 'flex cursor-pointer items-center gap-2 px-3 py-2 text-body transition-colors duration-(--duration-fast) hover:bg-subtle' },
    itemLink: { class: 'flex items-center gap-2' },
    separator: { class: 'my-1 border-t border-line-subtle' },
    transition: overlayTransition,
  },
}
