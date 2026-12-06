<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { LogIn, Check, ChevronRight } from 'lucide-vue-next'
import { AppAvatar, AppButton, AppInput, FormField } from '@tisi/ui'
import ToothArch from '../components/ToothArch.vue'
import { isApiError } from '@/api/errors'
import { useSessionStore } from '@/stores/session'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { usePageTitle } from '@/composables/usePageTitle'

/** SCR-001 (AUTH-003…005). */
const { t } = useI18n()
const router = useRouter()
const route = useRoute()
const session = useSessionStore()
const errMsg = useApiErrorMessage()
usePageTitle(() => t('auth.title'))

const LAST_EMAIL = 'tisi:last-email'
const email = ref(localStorage.getItem(LAST_EMAIL) ?? '')
const password = ref('')
const error = ref<string | null>(null)
const loading = ref(false)
const passwordInput = ref<HTMLInputElement>()
const isMock = import.meta.env.VITE_API_MOCK === 'true'

async function submit() {
  error.value = null
  if (!email.value.trim() || !password.value) { error.value = t('validation.required'); return }
  loading.value = true
  try {
    await session.login(email.value.trim().toLowerCase(), password.value)
    localStorage.setItem(LAST_EMAIL, email.value.trim().toLowerCase())
    const redirect = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/') ? route.query.redirect : null
    await router.replace(redirect ?? session.startRoute)
  } catch (e) {
    // AC-SCR-001-2: единый текст для неверного пароля и неизвестного email; email не очищается.
    error.value = isApiError(e, 'UNAUTHENTICATED') ? t('auth.invalid') : isApiError(e, 'LOCKED') ? t('auth.locked') : errMsg(e)
    password.value = ''
    passwordInput.value?.focus()
  } finally { loading.value = false }
}

const DEMO = [
  { role: 'owner', initials: 'АС' },
  { role: 'admin', initials: 'ДК' },
  { role: 'doctor', initials: 'ЕТ' },
] as const
/** Демо: один клик — вход под ролью. */
function loginAs(role: 'owner' | 'admin' | 'doctor') { email.value = `${role}@demo.kz`; password.value = 'demo'; void submit() }
</script>

<template>
  <div class="grid min-h-dvh laptop:grid-cols-[minmax(0,1.1fr)_minmax(420px,1fr)]">
    <aside class="relative hidden flex-col justify-between overflow-hidden bg-[#0E4B47] p-10 text-[#E6F4F2] laptop:flex">
      <div class="flex items-center gap-2.5">
        <img src="/favicon.svg" alt="" class="size-8" />
        <span class="text-h2 font-bold tracking-tight">Tisi</span>
      </div>
      <div class="mx-auto w-full max-w-[520px]"><ToothArch /></div>
      <div class="max-w-md">
        <p class="text-[1.75rem] leading-tight font-semibold tracking-tight text-white">{{ t('auth.tagline') }}</p>
        <ul class="mt-5 flex flex-col gap-2 text-body-lg text-[#BFE5E0]">
          <li v-for="(p, i) in ($tm('auth.points') as string[])" :key="i" class="flex items-start gap-2.5"><Check class="mt-1 size-4 shrink-0 text-[#7FD3C8]" aria-hidden="true" />{{ $rt(p) }}</li>
        </ul>
      </div>
    </aside>

    <main class="flex items-center justify-center p-6 tablet:p-10">
      <div class="w-full max-w-sm">
        <div class="mb-8 flex items-center gap-2.5 laptop:hidden">
          <img src="/favicon.svg" alt="" class="size-8" />
          <span class="text-h2 font-bold tracking-tight text-fg">Tisi</span>
        </div>
        <h1 class="text-h1 font-bold tracking-tight text-fg">{{ t('auth.hello') }}</h1>
        <p class="mt-1 text-body-lg text-fg-secondary">{{ t('auth.subtitle') }}</p>

        <form class="mt-8 flex flex-col gap-4" novalidate @submit.prevent="submit">
          <FormField v-slot="{ id }" :label="t('auth.email')" required>
            <AppInput :id="id" v-model="email" type="email" autocomplete="username" inputmode="email" autofocus />
          </FormField>
          <FormField v-slot="{ id }" :label="t('auth.password')" required>
            <input
              :id="id" ref="passwordInput" v-model="password" type="password" autocomplete="current-password"
              class="h-(--control-h) w-full rounded-md border border-line-input bg-surface px-3 text-body-lg text-fg transition-[border-color] duration-(--duration-fast) hover:border-fg-muted focus-visible:focus-ring"
            />
          </FormField>
          <Transition enter-from-class="opacity-0 -translate-y-1" enter-active-class="transition duration-(--duration-base) ease-(--ease-enter)">
            <p v-if="error" class="rounded-md bg-status-danger-bg px-3 py-2 text-body text-status-danger-fg" role="alert">{{ error }}</p>
          </Transition>
          <AppButton type="submit" variant="primary" size="lg" block :icon="LogIn" :loading="loading">{{ t('auth.submit') }}</AppButton>
          <span class="text-center text-body text-fg-disabled" :title="t('nav.soon')">{{ t('auth.forgot') }}</span>
        </form>

        <section v-if="isMock" class="mt-8 border-t border-line-subtle pt-6">
          <h2 class="text-body font-semibold text-fg">{{ t('auth.demoUse') }}</h2>
          <p class="text-caption text-fg-muted">{{ t('auth.demoHint') }}</p>
          <div class="mt-3 flex flex-col gap-1">
            <button
              v-for="d in DEMO" :key="d.role" type="button" :disabled="loading"
              class="group flex items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors duration-(--duration-fast) hover:bg-subtle focus-visible:focus-ring disabled:opacity-60"
              @click="loginAs(d.role)"
            >
              <AppAvatar :text="d.initials" size="sm" />
              <span class="flex-1">
                <span class="block text-body font-medium text-fg">{{ t(`auth.demo.${d.role}`) }}</span>
                <span class="block text-caption text-fg-muted">{{ d.role }}@demo.kz</span>
              </span>
              <ChevronRight class="size-4 text-fg-muted transition-transform duration-(--duration-fast) group-hover:translate-x-0.5" aria-hidden="true" />
            </button>
          </div>
        </section>
      </div>
    </main>
  </div>
</template>
