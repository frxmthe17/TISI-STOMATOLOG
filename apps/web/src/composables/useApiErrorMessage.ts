import { useI18n } from 'vue-i18n'
import { isApiError } from '@/api/errors'

/** ApiError → текст для пользователя по коду (locales errors.*). */
export function useApiErrorMessage() {
  const { t, te } = useI18n()
  return (e: unknown): string => {
    if (isApiError(e)) {
      const key = `errors.${e.code}`
      if (te(key)) return t(key)
      if (e.problem?.title) return e.problem.title
    }
    return t('errors.default')
  }
}
