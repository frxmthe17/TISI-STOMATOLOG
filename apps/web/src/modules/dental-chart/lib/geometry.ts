import { LOWER_PERMANENT, LOWER_PRIMARY, UPPER_PERMANENT, UPPER_PRIMARY, isPrimary, isUpper, rootsFor, type DentitionView, type RootCode } from '@tisi/contracts'

/**
 * Собственная геометрия зубов Tisi (вестибулярный вид, PRD 03 §1.4.1): коронка + корни.
 * Координаты — для верхнего зуба (корни вверх, коронка внизу), высота 112. Нижние зеркалятся по вертикали.
 * Число корней — по DENT-BR-04; ширина — по типу зуба.
 */
export const H = 112
export const CROWN_TOP = 60

export interface RootShape { code: RootCode | 'all'; d: string; axis: [number, number, number, number]; apex: [number, number] }
export interface ToothShape { w: number; crown: string; roots: RootShape[]; pulp: [number, number] }

export function width(t: number): number {
  const k = t % 10, up = isUpper(t)
  // Молочные: моляры (х4, х5) мельче постоянных, резцы и клыки — заметно уже.
  if (isPrimary(t)) return k >= 4 ? (up ? 36 : 38) : k === 3 ? 27 : k === 2 ? (up ? 23 : 21) : up ? 27 : 21
  if (k >= 6) return up ? 46 : 48
  if (k >= 4) return 34
  if (k === 3) return 33
  if (k === 2) return up ? 29 : 27
  return up ? 34 : 26
}

function crownPath(k: number, w: number): string {
  const y = CROWN_TOP
  if (k >= 6) return `M3 ${y} C1 ${y + 14} 1.5 ${y + 32} 5 ${y + 40} Q${w * 0.25} ${y + 47} ${w * 0.37} ${y + 41} Q${w * 0.5} ${y + 46} ${w * 0.63} ${y + 41} Q${w * 0.75} ${y + 47} ${w - 5} ${y + 40} C${w - 1.5} ${y + 32} ${w - 1} ${y + 14} ${w - 3} ${y} Z`
  if (k >= 4) return `M3.5 ${y} C1.5 ${y + 16} 2.5 ${y + 32} 6 ${y + 39} Q${w * 0.32} ${y + 46} ${w * 0.5} ${y + 40} Q${w * 0.68} ${y + 46} ${w - 6} ${y + 39} C${w - 2.5} ${y + 32} ${w - 1.5} ${y + 16} ${w - 3.5} ${y} Z`
  if (k === 3) return `M3.5 ${y} C1.5 ${y + 16} 4 ${y + 31} 9 ${y + 38} L${w / 2} ${y + 47} L${w - 9} ${y + 38} C${w - 4} ${y + 31} ${w - 1.5} ${y + 16} ${w - 3.5} ${y} Z`
  return `M3.5 ${y} C1.5 ${y + 18} 2.5 ${y + 34} 4.5 ${y + 43} Q${w / 2} ${y + 46.5} ${w - 4.5} ${y + 43} C${w - 2.5} ${y + 34} ${w - 1.5} ${y + 18} ${w - 3.5} ${y} Z`
}

/** Корень от основания [x0..x1] к верхушке (ax, ay). */
function root(code: RootCode | 'all', x0: number, x1: number, ax: number, ay: number): RootShape {
  const y = CROWN_TOP + 1, m = (x0 + x1) / 2
  const d = `M${x0} ${y} C${x0 - 0.5} ${y - 22} ${ax - 3.5} ${ay + 16} ${ax - 1.2} ${ay + 1.5} Q${ax} ${ay - 1} ${ax + 1.2} ${ay + 1.5} C${ax + 3.5} ${ay + 16} ${x1 + 0.5} ${y - 22} ${x1} ${y} Z`
  return { code, d, axis: [m, y - 4, ax, ay + 5], apex: [ax, ay] }
}

const cache = new Map<number, ToothShape>()
export function toothShape(t: number): ToothShape {
  let s = cache.get(t)
  if (!s) cache.set(t, (s = build(t)))
  return s
}
function build(t: number): ToothShape {
  // Корни молочного зуба короче (≈ 2/3 длины).
  const R = (code: RootCode | 'all', x0: number, x1: number, ax: number, ay: number) => root(code, x0, x1, ax, ay + (isPrimary(t) ? 18 : 0))
  // Молочные моляры рисуем формой моляра (k = 6), корни у них короче и шире расходятся.
  const k = isPrimary(t) && t % 10 >= 4 ? 6 : t % 10, w = width(t), codes = rootsFor(t)
  // Мезиальная сторона — к средней линии: у зубов слева на экране (кв. 1, 4, 5, 8) это правый край.
  const mesialRight = [1, 4, 5, 8].includes(Math.floor(t / 10))
  const order = (a: RootCode, b: RootCode): [RootCode, RootCode] => (mesialRight ? [b, a] : [a, b])
  let roots: RootShape[]
  if (codes.length === 3) {
    const [l, r] = order('MB', 'DB')
    roots = w >= 40 ? [R(l, 4, 17, 10, 12), R('P', 16, w - 16, w / 2, 4), R(r, w - 17, w - 4, w - 10, 12)]
      : [R(l, 4, w * 0.42, 6, 14), R('P', w * 0.36, w * 0.64, w / 2, 6), R(r, w * 0.58, w - 4, w - 6, 14)] // молочный: корни расходятся шире
  } else if (codes.length === 2) {
    const [l, r] = codes[0] === 'B' ? (['B', 'P'] as [RootCode, RootCode]) : order('M', 'D')
    roots = k >= 6 ? [R(l, 5, w / 2 - 1, 12, 10), R(r, w / 2 + 1, w - 5, w - 12, 10)] : [R(l, 5, w / 2 - 0.5, w / 2 - 5, 12), R(r, w / 2 + 0.5, w - 5, w / 2 + 5, 12)]
  } else {
    const apexY = k === 3 ? 0 : k >= 6 ? 10 : k >= 4 ? 8 : 6
    roots = [R('all', 5.5, w - 5.5, w / 2, apexY)]
  }
  return { w, crown: crownPath(k, w), roots, pulp: [w / 2, CROWN_TOP + 17] }
}

/** Ряды формулы для вида прикуса. `pad` — пустое место (в единицах ширины зуба) слева/справа, чтобы молочные стояли под своими постоянными. */
export interface ChartRow { key: string; labelKey: string; jaw: 'upper' | 'lower'; primary: boolean; teeth: number[]; padL: number; padR: number }
const sum = (ts: number[]) => ts.reduce((a, t) => a + width(t), 0)
export function chartRows(view: DentitionView, quadrants: boolean): ChartRow[] {
  const perm = (key: string, jaw: 'upper' | 'lower', teeth: number[]): ChartRow => ({ key, labelKey: key, jaw, primary: false, teeth, padL: 0, padR: 0 })
  const prim = (key: string, jaw: 'upper' | 'lower', teeth: number[], padL: number, padR: number): ChartRow => ({ key, labelKey: key, jaw, primary: true, teeth, padL, padR })
  if (!quadrants) {
    const up = [perm('upper', 'upper', [...UPPER_PERMANENT])], lo = [perm('lower', 'lower', [...LOWER_PERMANENT])]
    const upP = prim('upperPrimary', 'upper', [...UPPER_PRIMARY], sum([18, 17, 16]), sum([26, 27, 28]))
    const loP = prim('lowerPrimary', 'lower', [...LOWER_PRIMARY], sum([48, 47, 46]), sum([36, 37, 38]))
    if (view === 'primary') return [upP, loP]
    if (view === 'mixed') return [...up, upP, loP, ...lo]
    return [...up, ...lo]
  }
  const Q = {
    q1: perm('q1', 'upper', [18, 17, 16, 15, 14, 13, 12, 11]), q2: perm('q2', 'upper', [21, 22, 23, 24, 25, 26, 27, 28]),
    q4: perm('q4', 'lower', [48, 47, 46, 45, 44, 43, 42, 41]), q3: perm('q3', 'lower', [31, 32, 33, 34, 35, 36, 37, 38]),
    q5: prim('q5', 'upper', [55, 54, 53, 52, 51], sum([18, 17, 16]), 0), q6: prim('q6', 'upper', [61, 62, 63, 64, 65], 0, sum([26, 27, 28])),
    q8: prim('q8', 'lower', [85, 84, 83, 82, 81], sum([48, 47, 46]), 0), q7: prim('q7', 'lower', [71, 72, 73, 74, 75], 0, sum([36, 37, 38])),
  }
  if (view === 'primary') return [Q.q5, Q.q6, Q.q8, Q.q7]
  if (view === 'mixed') return [Q.q1, Q.q5, Q.q2, Q.q6, Q.q8, Q.q4, Q.q7, Q.q3]
  return [Q.q1, Q.q2, Q.q4, Q.q3]
}

/** Диапазон по дуге между двумя зубами одного ряда (Shift-выбор, мост); null — если в разных рядах/челюстях. */
const SEQUENCES = [UPPER_PERMANENT, LOWER_PERMANENT, UPPER_PRIMARY, LOWER_PRIMARY].map((x) => [...x] as number[])
export function archRange(a: number, b: number): number[] | null {
  const seq = SEQUENCES.find((s) => s.includes(a) && s.includes(b))
  if (!seq) return null
  const i = seq.indexOf(a), j = seq.indexOf(b)
  return seq.slice(Math.min(i, j), Math.max(i, j) + 1)
}

/** Порядок FDI по дуге (для Shift-диапазона и стрелок): верх слева направо, затем низ слева направо. */
export const ARCH_ORDER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38]
export const QUADRANTS = [
  { q: 1, key: 'q1', teeth: [18, 17, 16, 15, 14, 13, 12, 11] },
  { q: 2, key: 'q2', teeth: [21, 22, 23, 24, 25, 26, 27, 28] },
  { q: 4, key: 'q4', teeth: [48, 47, 46, 45, 44, 43, 42, 41] },
  { q: 3, key: 'q3', teeth: [31, 32, 33, 34, 35, 36, 37, 38] },
] as const
