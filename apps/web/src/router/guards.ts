import type { Router } from 'vue-router'
import { useSessionStore } from '@/stores/session'

let restored = false

/** Цепочка guards (frontend-architecture §13.2, упрощено для Пилота-0): сессия → гость → право. */
export function installGuards(router: Router) {
  router.beforeEach(async (to) => {
    const session = useSessionStore()
    if (!restored) { restored = true; if (!session.isAuthenticated) await session.restore() }

    if (to.meta.public) {
      if (to.meta.guestOnly && session.isAuthenticated) return session.startRoute
      return true
    }
    if (!session.isAuthenticated) return { name: 'auth.login', query: to.fullPath !== '/' ? { redirect: to.fullPath } : {} }
    if (to.name === 'home') return session.startRoute
    if (to.meta.permission?.length && !session.canAny(to.meta.permission)) return { name: 'error.403' }
    return true
  })

  router.afterEach((to) => {
    // Заголовок вкладки ставит страница через useTitle; здесь — фолбэк.
    if (!to.meta.titleKey) document.title = 'Tisi'
  })
}
