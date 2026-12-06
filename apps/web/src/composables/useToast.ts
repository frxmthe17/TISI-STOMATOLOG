import { toast } from 'vue-sonner'

/**
 * Тосты — vue-sonner (снизу по центру, стопкой, с паузой при наведении).
 * Время показа — design-system §6.5: 5 с обычный, 8 с с «Отменить», ошибки — 8 с.
 */
export function useNotify() {
  return {
    success: (title: string, description?: string) => toast.success(title, { description, duration: 5000 }),
    error: (title: string, description?: string) => toast.error(title, { description, duration: 8000 }),
    info: (title: string, description?: string) => toast.info(title, { description, duration: 5000 }),
    warning: (title: string, description?: string) => toast.warning(title, { description, duration: 6000 }),
    /** Тост с кнопкой «Отменить» (ux-ui-concept §4.9). */
    undo: (title: string, opts: { description?: string; label: string; onUndo: () => unknown }) =>
      toast.success(title, { description: opts.description, duration: 8000, action: { label: opts.label, onClick: () => { void opts.onUndo() } } }),
    /** Тост со ссылкой-действием («Открыть медзапись»). */
    action: (title: string, opts: { description?: string; label: string; onClick: () => unknown }) =>
      toast.success(title, { description: opts.description, duration: 8000, action: { label: opts.label, onClick: () => { void opts.onClick() } } }),
    /** Загрузка → успех/ошибка в одном тосте. */
    promise: toast.promise,
    dismiss: toast.dismiss,
  }
}
