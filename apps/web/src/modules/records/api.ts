import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { ListResponse, MedicalRecordListItem } from '@tisi/contracts'
import { api } from '@/api/client'

export const recordKeys = { list: (pid: string) => ['medical-records', pid] as const }

export function useMedicalRecords(pid: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => recordKeys.list(toValue(pid))),
    queryFn: ({ signal }) => api.get<ListResponse<MedicalRecordListItem>>('/medical-records', { patient_id: toValue(pid) }, signal),
    enabled: computed(() => !!toValue(pid)),
    select: (r) => r.data,
  })
}

export function useSignRecord(pid: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post<MedicalRecordListItem>(`/medical-records/${id}/sign`, {}),
    onSettled: () => qc.invalidateQueries({ queryKey: recordKeys.list(toValue(pid)) }),
  })
}
