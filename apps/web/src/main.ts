import { createApp } from 'vue'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import { autoAnimatePlugin } from '@formkit/auto-animate/vue'
import { VueQueryPlugin } from '@tanstack/vue-query'
import { createTisiPrimeVueOptions } from '@tisi/ui'
import 'vue-sonner/style.css'
import './assets.css'
import App from './app/App.vue'
import { i18n } from './app/plugins/i18n'
import { queryClient } from './app/plugins/query'
import { configureApiClient } from './api/client'

async function bootstrap() {
  // Бэкенда пока нет: в dev MSW перехватывает /api/v1/* (решение 07.12.2026).
  if (import.meta.env.VITE_API_MOCK === 'true') {
    const { worker } = await import('./mocks/browser')
    await worker.start({ onUnhandledRequest: 'bypass', quiet: true })
  }

  const app = createApp(App)
  const pinia = createPinia()
  app.use(pinia)

  const { useSessionStore } = await import('./stores/session')
  const { router } = await import('./router')
  configureApiClient({
    context: () => {
      const s = useSessionStore()
      return { ...(s.branchId ? { 'X-Branch-Id': s.branchId } : {}), 'Accept-Language': 'ru' }
    },
    onUnauthenticated: () => {
      useSessionStore().clear()
      queryClient.clear()
      router.push({ name: 'auth.login', query: { redirect: router.currentRoute.value.fullPath } })
    },
  })

  app.use(i18n)
  app.use(VueQueryPlugin, { queryClient })
  app.use(PrimeVue, createTisiPrimeVueOptions('ru'))
  app.use(autoAnimatePlugin)
  app.use(router)
  await router.isReady()
  app.mount('#app')
}

bootstrap()
