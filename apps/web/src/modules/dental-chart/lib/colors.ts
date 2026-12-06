import type { ConditionCategory } from '@tisi/contracts'

/** Цвет категории (PRD 03 §1.4.3, палитра Okabe–Ito — различима при дальтонизме). Значения — в CSS-переменных `--chart-*`. */
export const CATEGORY_VAR: Record<ConditionCategory, string> = {
  pathology: 'var(--chart-pathology)',
  restoration: 'var(--chart-restoration)',
  prosthetic: 'var(--chart-prosthetic)',
  endo: 'var(--chart-endo)',
  surgical: 'var(--chart-surgical)',
  missing: 'var(--chart-missing)',
  other: 'var(--chart-other)',
}
