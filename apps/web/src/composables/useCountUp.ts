import { ref, watch, type Ref } from 'vue'

/** Плавный пересчёт числа (≤ 280 ms, design-system §6.5); при reduced motion — сразу итоговое значение. */
export function useCountUp(source: () => number, duration = 280): Ref<number> {
  const out = ref(source())
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let raf = 0
  watch(source, (to, from) => {
    cancelAnimationFrame(raf)
    if (reduce.matches || from === undefined) { out.value = to; return }
    const start = performance.now(), a = out.value
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / duration)
      out.value = Math.round(a + (to - a) * (1 - Math.pow(1 - k, 3)))
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  })
  return out
}
