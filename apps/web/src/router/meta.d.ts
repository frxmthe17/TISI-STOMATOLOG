import 'vue-router'
import type { PermissionCode } from '@tisi/contracts'

declare module 'vue-router' {
  interface RouteMeta {
    /** Каркас страницы (navigation-map §8). */
    layout?: 'app' | 'auth' | 'blank' | 'focus'
    public?: boolean
    guestOnly?: boolean
    /** Любое из прав (OR). */
    permission?: PermissionCode[]
    titleKey?: string
  }
}
