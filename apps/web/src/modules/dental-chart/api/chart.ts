import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { DentalChartEvent, DentalChartEventsRequest, DentalChartEventsResponse, DentalChartResponse, ListResponse } from '@tisi/contracts'
import { api } from '@/api/client'

export const chartKeys = {
  all: (pid: string) => ['dental-chart', pid] as const,
  chart: (pid: string, at: string | null) => ['dental-chart', pid, 'chart', at ?? 'now'] as const,
  events: (pid: string, tooth: number | null) => ['dental-chart', pid, 'events', tooth ?? 'all'] as const,
}

/** Формула на сейчас (`at = null`) или на момент (DENT-010). Прошлые снимки неизменны — кэшируем дольше. */
export function useDentalChart(pid: MaybeRefOrGetter<string>, at: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => chartKeys.chart(toValue(pid), toValue(at))),
    queryFn: ({ signal }) => api.get<DentalChartResponse>(`/patients/${toValue(pid)}/dental-chart`, toValue(at) ? { at: toValue(at)! } : undefined, signal),
    enabled: computed(() => !!toValue(pid)),
    placeholderData: (prev) => prev,
    staleTime: computed(() => (toValue(at) ? 5 * 60_000 : 0)),
  })
}

/** Журнал событий (DENT-009): по зубу или весь. */
export function useChartEvents(pid: MaybeRefOrGetter<string>, tooth: MaybeRefOrGetter<number | null>, enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: computed(() => chartKeys.events(toValue(pid), toValue(tooth))),
    queryFn: ({ signal }) => api.get<ListResponse<DentalChartEvent>>(`/patients/${toValue(pid)}/dental-chart/events`, toValue(tooth) ? { tooth: toValue(tooth)! } : undefined, signal),
    enabled: computed(() => !!toValue(pid) && toValue(enabled)),
    select: (r) => r.data,
  })
}

function useInvalidate(pid: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  // Диагнозы с формулы попадают в черновик медзаписи — обновляем и её.
  return () => Promise.all([qc.invalidateQueries({ queryKey: chartKeys.all(toValue(pid)) }), qc.invalidateQueries({ queryKey: ['medical-records', toValue(pid)] })])
}

export function useAddChartEvents(pid: MaybeRefOrGetter<string>) {
  const invalidate = useInvalidate(pid)
  return useMutation({
    mutationFn: (body: DentalChartEventsRequest) => api.post<DentalChartEventsResponse>(`/patients/${toValue(pid)}/dental-chart/events`, body, { idempotent: true }),
    onSettled: invalidate,
  })
}
export function useVoidChartEvent(pid: MaybeRefOrGetter<string>) {
  const invalidate = useInvalidate(pid)
  return useMutation({
    mutationFn: (v: { id: string; reason_code: string; reason_text?: string }) => api.post(`/dental-chart/events/${v.id}/void`, { reason_code: v.reason_code, reason_text: v.reason_text, scope: 'event' }),
    onSettled: invalidate,
  })
}
export function useUndoChartBatch(pid: MaybeRefOrGetter<string>) {
  const invalidate = useInvalidate(pid)
  return useMutation({ mutationFn: (batchId: string) => api.post(`/dental-chart/events/batches/${batchId}/undo`), onSettled: invalidate })
}
