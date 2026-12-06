import { TZDate } from '@date-fns/tz'
import { addDays, format } from 'date-fns'
import { ru } from 'date-fns/locale'

/** Все даты интерфейса — в поясе филиала (D-010), а не устройства. */
export const DEFAULT_TZ = 'Asia/Almaty'

export function todayIn(tz = DEFAULT_TZ): string { return format(new TZDate(Date.now(), tz), 'yyyy-MM-dd') }
export function shiftDate(date: string, days: number): string { return format(addDays(new Date(`${date}T12:00:00`), days), 'yyyy-MM-dd') }
export function timeIn(iso: string, tz = DEFAULT_TZ): string { return format(new TZDate(iso, tz), 'HH:mm') }
export function dateIn(iso: string, tz = DEFAULT_TZ, pattern = 'd MMM yyyy'): string { return format(new TZDate(iso, tz), pattern, { locale: ru }) }
export function humanDate(date: string, pattern = 'EEEE, d MMMM'): string { return format(new Date(`${date}T12:00:00`), pattern, { locale: ru }) }
/** Локальные дата+время филиала → ISO UTC. */
export function zonedToIso(date: string, time: string, tz = DEFAULT_TZ): string {
  const [y, m, d] = date.split('-').map(Number); const [hh, mm] = time.split(':').map(Number)
  return new TZDate(y!, m! - 1, d!, hh!, mm!, tz).toISOString()
}
export function minutesBetween(a: string, b: string): number { return Math.round((Date.parse(b) - Date.parse(a)) / 60000) }

/** Минуты от полуночи в часовом поясе филиала. */
export function minutesOfDay(iso: string, tz = DEFAULT_TZ): number { const [h = 0, m = 0] = timeIn(iso, tz).split(':').map(Number); return h * 60 + m }
/** Ключ приветствия по времени суток в филиале. */
export function greetingKey(tz = DEFAULT_TZ): 'morning' | 'day' | 'evening' | 'night' {
  const h = Math.floor(minutesOfDay(new Date().toISOString(), tz) / 60)
  return h >= 5 && h < 12 ? 'morning' : h >= 12 && h < 18 ? 'day' : h >= 18 && h < 23 ? 'evening' : 'night'
}
