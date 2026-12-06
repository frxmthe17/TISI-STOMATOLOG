import type { Component } from 'vue'
import { Ban, Calendar, Check, CheckCheck, ArrowRightLeft, UserRoundCheck, UserX, X, Armchair, PencilLine, Signature, FilePenLine, FileX, FileText, CircleDollarSign, CircleCheck, Clock, AlertCircle } from 'lucide-vue-next'

export type StatusTone = 'neutral' | 'info' | 'warning' | 'accent' | 'success' | 'danger' | 'muted'
export interface StatusMeta { tone: StatusTone; icon: Component; strike?: boolean }

/** entity × value → тон и иконка (design-system §3.6). Подпись — i18n `status.{entity}.{value}`. */
export const STATUS_REGISTRY: Record<string, Record<string, StatusMeta>> = {
  appointment: {
    scheduled: { tone: 'neutral', icon: Calendar },
    confirmed: { tone: 'info', icon: Check },
    arrived: { tone: 'warning', icon: UserRoundCheck },
    in_progress: { tone: 'accent', icon: Armchair },
    completed: { tone: 'success', icon: CheckCheck },
    no_show: { tone: 'danger', icon: UserX, strike: true },
    cancelled: { tone: 'muted', icon: X, strike: true },
    rescheduled: { tone: 'muted', icon: ArrowRightLeft },
  },
  medical_record: {
    draft: { tone: 'neutral', icon: PencilLine },
    signed: { tone: 'success', icon: Signature },
    amended: { tone: 'info', icon: FilePenLine },
    entered_in_error: { tone: 'muted', icon: FileX, strike: true },
  },
  invoice: {
    draft: { tone: 'neutral', icon: FileText },
    issued: { tone: 'info', icon: Clock },
    partially_paid: { tone: 'warning', icon: CircleDollarSign },
    paid: { tone: 'success', icon: CircleCheck },
    cancelled: { tone: 'muted', icon: Ban, strike: true },
  },
}

export function statusMeta(entity: string, value: string): StatusMeta {
  return STATUS_REGISTRY[entity]?.[value] ?? { tone: 'neutral', icon: AlertCircle }
}

export const TONE_CLASSES: Record<StatusTone, string> = {
  neutral: 'bg-status-neutral-bg text-status-neutral-fg',
  info: 'bg-status-info-bg text-status-info-fg',
  warning: 'bg-status-warning-bg text-status-warning-fg',
  accent: 'bg-status-accent-bg text-status-accent-fg',
  success: 'bg-status-success-bg text-status-success-fg',
  danger: 'bg-status-danger-bg text-status-danger-fg',
  muted: 'bg-status-muted-bg text-status-muted-fg',
}
