import { createI18n } from 'vue-i18n'
import ru from '@/locales/ru.json'

export type MessageSchema = typeof ru

/** Русская плюрализация: 0 → форма 0, далее 1 / 2–4 / 5+ (ключ вида «{n} лет | {n} год | {n} года | {n} лет»). */
function ruPlural(choice: number, choicesLength: number) {
  if (choice === 0 && choicesLength === 4) return 0
  const n = Math.abs(choice) % 100, n1 = n % 10
  const offset = choicesLength === 4 ? 1 : 0
  if (n > 10 && n < 20) return 2 + offset
  if (n1 === 1) return 0 + offset
  if (n1 >= 2 && n1 <= 4) return 1 + offset
  return 2 + offset
}

/** Пилот-0: только ru (D-017, development-estimation §11.1). kk/en подгружаются лениво, fallback — ru. */
export const i18n = createI18n<[MessageSchema], 'ru' | 'kk' | 'en'>({
  legacy: false,
  locale: 'ru',
  fallbackLocale: 'ru',
  messages: { ru } as never,
  pluralRules: { ru: ruPlural },
  missingWarn: import.meta.env.DEV,
  fallbackWarn: false,
})
