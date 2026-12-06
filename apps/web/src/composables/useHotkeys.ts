import { onBeforeUnmount, onMounted } from 'vue'

/** Клавиша вне полей ввода (navigation-map §7.4): в input/textarea/select/contenteditable не срабатывает. */
export function isTypingTarget(e: Event) {
  const el = e.target as HTMLElement | null
  if (!el) return false
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
}

/** Есть ли открытый модальный слой (dialog/drawer/палитра) — тогда «экранные» клавиши молчат. */
export function hasOpenLayer() {
  return !!document.querySelector('[role="dialog"][aria-modal="true"], [data-palette-open]')
}

/** Подписка на keydown окна на время жизни компонента. */
export function useKeydown(handler: (e: KeyboardEvent) => void) {
  onMounted(() => window.addEventListener('keydown', handler))
  onBeforeUnmount(() => window.removeEventListener('keydown', handler))
}
