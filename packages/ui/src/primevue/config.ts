import type { PrimeVueConfiguration } from 'primevue/config'
import { tisiPt } from './pt'

const MONTHS: Record<string, string[]> = {
  ru: ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'],
  kk: ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
}
const DAYS_MIN: Record<string, string[]> = {
  ru: ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'],
  kk: ['Жс', 'Дс', 'Сс', 'Ср', 'Бс', 'Жм', 'Сн'],
  en: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
}

/** design-system §13.4: PrimeVue в unstyled-режиме + наш pass-through. */
export function createTisiPrimeVueOptions(locale: 'ru' | 'kk' | 'en'): PrimeVueConfiguration {
  return {
    unstyled: true,
    pt: tisiPt,
    ptOptions: { mergeSections: true, mergeProps: true },
    zIndex: { overlay: 1000, menu: 1000, modal: 1100, tooltip: 1200 },
    locale: {
      firstDayOfWeek: 1,
      dateFormat: 'dd.mm.yy',
      monthNames: MONTHS[locale],
      monthNamesShort: MONTHS[locale]!.map((m) => m.slice(0, 3)),
      dayNamesMin: DAYS_MIN[locale],
    } as PrimeVueConfiguration['locale'],
  }
}
