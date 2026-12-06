<script setup lang="ts">
/**
 * Зубной ряд: 32 зуба по FDI (верхняя и нижняя дуги), как на зубной формуле Tisi.
 * Один раз при загрузке зубы «загораются» по порядку от центра к краям. При reduced motion — сразу статично.
 */
interface Tooth { n: number; x: number; y: number; w: number; h: number; rot: number; delay: number; tone?: 'plan' | 'done' }
const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28]
const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38]
const size = (n: number) => { const k = n % 10; return k >= 6 ? [30, 26] : k >= 4 ? [22, 22] : k === 3 ? [18, 24] : [16, 22] }
const TONES: Record<number, 'plan' | 'done'> = { 16: 'done', 36: 'plan', 46: 'done', 25: 'plan', 11: 'done' }

function arch(nums: number[], cy: number, ry: number, upper: boolean): Tooth[] {
  const cx = 220, rx = 168
  return nums.map((n, i) => {
    const t = (i + 0.5) / nums.length
    const ang = upper ? Math.PI + t * Math.PI : Math.PI - t * Math.PI
    const x = cx + rx * Math.cos(ang) * (0.82 + 0.18 * Math.abs(Math.cos(ang)))
    const y = cy + ry * Math.sin(ang)
    const rot = (Math.atan2(ry * Math.cos(ang), -rx * Math.sin(ang)) * 180) / Math.PI + (upper ? 0 : 180)
    const [w, h] = size(n)
    return { n, x, y, w: w!, h: h!, rot, delay: 120 + Math.abs(i - 7.5) * 45 + (upper ? 0 : 30), tone: TONES[n] }
  })
}
const teeth = [...arch(UPPER, 176, 140, true), ...arch(LOWER, 204, 140, false)]
</script>

<template>
  <svg viewBox="0 0 440 380" class="h-auto w-full" role="img" aria-label="Зубная формула">
    <g v-for="tt in teeth" :key="tt.n" :transform="`translate(${tt.x} ${tt.y}) rotate(${tt.rot})`">
      <rect
        class="tooth" :style="{ animationDelay: `${tt.delay}ms` }"
        :x="-tt.w / 2" :y="-tt.h / 2" :width="tt.w" :height="tt.h" :rx="Math.min(tt.w, tt.h) * 0.42"
        :fill="tt.tone === 'plan' ? '#F5C451' : '#F4FBFA'" :fill-opacity="tt.tone ? 1 : 0.92"
        :stroke="tt.tone === 'done' ? '#7FD3C8' : 'none'" stroke-width="2.5"
      />
    </g>
    <g v-for="tt in teeth" :key="`l${tt.n}`" class="label" :style="{ animationDelay: `${tt.delay + 200}ms` }">
      <text
        :x="220 + (tt.x - 220) * 1.2" :y="190 + (tt.y - 190) * 1.2 + 4"
        text-anchor="middle" font-size="10" fill="#BFE5E0" fill-opacity="0.7" font-family="inherit" style="font-variant-numeric: tabular-nums"
      >{{ tt.n }}</text>
    </g>
  </svg>
</template>

<style scoped>
.tooth { transform-box: fill-box; transform-origin: center; animation: tooth-in 520ms var(--ease-enter) both; }
.label { animation: tisi-fade-in 400ms var(--ease-enter) both; }
@keyframes tooth-in { from { opacity: 0; transform: scale(0.4) } to { opacity: 1; transform: none } }
@media (prefers-reduced-motion: reduce) { .tooth, .label { animation: none } }
</style>
