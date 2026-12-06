import type { AppointmentStatus } from '@tisi/contracts'

/** Машина состояний записи (PRD 02 §1) — допустимые переходы. */
export const NEXT_STATUS: Record<AppointmentStatus, AppointmentStatus[]> = {
  scheduled: ['confirmed', 'arrived', 'no_show'], confirmed: ['arrived', 'scheduled', 'no_show'], arrived: ['in_progress', 'no_show'],
  in_progress: ['completed'], no_show: ['scheduled'], completed: [], cancelled: [], rescheduled: [],
}
/** Главное действие для статуса — одна кнопка в строке/карточке. Для ресепшена «Пришёл» важнее «Подтвердить» в день приёма. */
export const PRIMARY_NEXT: Partial<Record<AppointmentStatus, AppointmentStatus>> = {
  scheduled: 'arrived', confirmed: 'arrived', arrived: 'in_progress', in_progress: 'completed',
}

/**
 * Главное действие с учётом времени: «Пришёл» имеет смысл ближе к приёму (за 60 мин и позже);
 * раньше для неподтверждённой записи главное — «Подтвердить», для подтверждённой — ничего.
 */
export function primaryActionAt(status: AppointmentStatus, minutesToStart: number): AppointmentStatus | undefined {
  if (minutesToStart > 60) return status === 'scheduled' ? 'confirmed' : undefined
  return PRIMARY_NEXT[status]
}
