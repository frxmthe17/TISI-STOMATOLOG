import { CONDITION_BY_CODE, type ChartConditionRef, type ChartState, type RootCode, type Surface, type ToothState } from '@tisi/contracts'

/** Слои отображения (PRD 03 §1.4.1): «Уже было» (existing), «План» (planned), «Выполнено у нас» (completed). */
export interface Layers { existing: boolean; planned: boolean; completed: boolean }
export const ALL_LAYERS: Layers = { existing: true, planned: true, completed: true }
export const visibleState = (s: ChartState, l: Layers) => (s === 'existing' ? l.existing : s === 'completed' ? l.completed : s === 'planned' ? l.planned : false)

/** Сводная запись о состоянии на зубе (одно событие может покрывать несколько поверхностей). */
export interface ToothEntry { event_id: string; code: string; state: ChartState; surfaces: Surface[]; root: RootCode | 'all' | null; observed_at?: string }

export function entriesOf(t: ToothState | undefined): ToothEntry[] {
  if (!t) return []
  const map = new Map<string, ToothEntry>()
  const add = (r: ChartConditionRef, surface?: Surface, root?: RootCode | 'all') => {
    const e = map.get(r.event_id) ?? { event_id: r.event_id, code: r.code, state: r.state, surfaces: [], root: root ?? null, observed_at: r.observed_at }
    if (surface) e.surfaces.push(surface)
    map.set(r.event_id, e)
  }
  t.whole_conditions.forEach((r) => add(r))
  for (const [s, list] of Object.entries(t.surface_conditions)) list?.forEach((r) => add(r, s as Surface))
  for (const [root, list] of Object.entries(t.root_conditions)) list?.forEach((r) => add(r, undefined, root as RootCode | 'all'))
  t.planned.forEach((p) => map.set(p.event_id, { event_id: p.event_id, code: p.code, state: 'planned', surfaces: p.surfaces ?? [], root: p.root }))
  return [...map.values()].sort((a, b) => (CONDITION_BY_CODE[a.code]?.sort ?? 99) - (CONDITION_BY_CODE[b.code]?.sort ?? 99))
}

/** Отпечаток зуба для сравнения «на дату» и «сейчас». */
export function signature(t: ToothState | undefined): string {
  return entriesOf(t).map((e) => `${e.code}:${e.state}:${[...e.surfaces].sort().join('')}:${e.root ?? ''}`).sort().join('|') + (t?.is_present ? '' : '#missing')
}

export function describe(e: ToothEntry): string {
  const c = CONDITION_BY_CODE[e.code]
  const where = e.surfaces.length ? ` ${e.surfaces.join(', ')}` : e.root && e.root !== 'all' ? ` (корень ${e.root})` : ''
  return `${c?.title.ru ?? e.code}${where}`
}
