import Big from 'big.js'
import { parsePhoneNumberFromString } from 'libphonenumber-js/min'

const LOCALE_TAG: Record<string, string> = { ru: 'ru-RU', kk: 'kk-KZ', en: 'en-US' }

/** Деньги приходят строкой "15000.00" (api-spec §1.5). Отображение: «15 000 ₸», копейки — только если не ноль. */
export function formatMoney(value: string | number | null | undefined, locale = 'ru', currency = 'KZT'): string {
  if (value === null || value === undefined || value === '') return '—'
  const b = new Big(value)
  const hasFraction = !b.mod(1).eq(0)
  const n = Number(b.toFixed(2))
  return new Intl.NumberFormat(LOCALE_TAG[locale] ?? 'ru-RU', {
    style: 'currency', currency, currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: hasFraction ? 2 : 0, maximumFractionDigits: 2,
  }).format(n)
}

/** E.164 → «+7 701 123 45 67». */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return '—'
  const p = parsePhoneNumberFromString(e164)
  if (!p) return e164
  if (p.countryCallingCode === '7') {
    const n = p.nationalNumber
    return `+7 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6, 8)} ${n.slice(8, 10)}`
  }
  return p.formatInternational()
}

/** Ввод пользователя → E.164 (по умолчанию +7, D-010). null, если номер невалиден. */
export function normalizePhone(input: string): string | null {
  const raw = input.trim()
  if (!raw) return null
  let s = raw.replace(/[^\d+]/g, '')
  if (/^8\d{10}$/.test(s)) s = '+7' + s.slice(1)
  if (/^7\d{10}$/.test(s)) s = '+' + s
  if (/^\d{10}$/.test(s)) s = '+7' + s
  const p = parsePhoneNumberFromString(s, 'KZ')
  return p && p.isValid() ? p.number : null
}

export function maskIin(iin: string | null | undefined): string {
  if (!iin) return '—'
  return iin.length === 12 ? `${iin.slice(0, 2)}••••••${iin.slice(8)}` : iin
}

export function fullName(p: { last_name: string; first_name: string; middle_name?: string | null }, short = false): string {
  if (short) return `${p.last_name} ${p.first_name.charAt(0)}.${p.middle_name ? ` ${p.middle_name.charAt(0)}.` : ''}`
  return [p.last_name, p.first_name, p.middle_name].filter(Boolean).join(' ')
}

export function initials(p: { last_name: string; first_name: string }): string {
  return `${p.last_name.charAt(0)}${p.first_name.charAt(0)}`.toUpperCase()
}

/** Возраст в полных годах на дату. */
export function ageAt(birthDate: string | null | undefined, at: Date = new Date()): number | null {
  if (!birthDate) return null
  const b = new Date(birthDate + 'T00:00:00')
  let age = at.getFullYear() - b.getFullYear()
  const m = at.getMonth() - b.getMonth()
  if (m < 0 || (m === 0 && at.getDate() < b.getDate())) age--
  return age
}
