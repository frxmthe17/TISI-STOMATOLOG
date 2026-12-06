import { watchEffect, type MaybeRefOrGetter, toValue } from 'vue'

export function usePageTitle(title: MaybeRefOrGetter<string | null | undefined>) {
  watchEffect(() => { const v = toValue(title); document.title = v ? `${v} · Tisi` : 'Tisi' })
}
