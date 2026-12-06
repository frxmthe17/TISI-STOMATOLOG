import { computed, type MaybeRefOrGetter, toValue } from 'vue'
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { DuplicateCandidate, ListResponse, Patient, PatientCreateRequest, PatientListItem } from '@tisi/contracts'
import { api } from '@/api/client'

export const patientKeys = {
  all: ['patients'] as const,
  list: (f: Record<string, unknown>) => ['patients', 'list', f] as const,
  detail: (id: string) => ['patients', 'detail', id] as const,
}

export function usePatientsInfiniteQuery(filters: MaybeRefOrGetter<{ q?: string; has_debt?: boolean }>) {
  return useInfiniteQuery({
    queryKey: computed(() => patientKeys.list(toValue(filters))),
    queryFn: ({ pageParam, signal }) => api.get<ListResponse<PatientListItem>>('/patients', { ...toValue(filters), limit: 50, cursor: pageParam ?? undefined, include_total: true }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.page.has_more ? last.page.next_cursor : null),
    placeholderData: (prev) => prev,
  })
}

/** Поиск для пикеров (запись, план): первые 10 совпадений. */
export function usePatientSearch(q: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => ['patients', 'search', toValue(q)]),
    queryFn: ({ signal }) => api.get<ListResponse<PatientListItem>>('/patients', { q: toValue(q), limit: 10 }, signal),
    enabled: computed(() => toValue(q).trim().length >= 2),
    select: (r) => r.data,
    staleTime: 15_000,
  })
}

export function usePatientQuery(id: MaybeRefOrGetter<string>) {
  return useQuery({
    queryKey: computed(() => patientKeys.detail(toValue(id))),
    queryFn: ({ signal }) => api.get<Patient>(`/patients/${toValue(id)}`, undefined, signal),
    enabled: computed(() => !!toValue(id)),
  })
}

export function useCreatePatient() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (body: PatientCreateRequest) => api.post<Patient>('/patients', body, { idempotent: true }),
    onSuccess: (p) => { qc.invalidateQueries({ queryKey: patientKeys.all }); qc.setQueryData(patientKeys.detail(p.id), p) },
  })
}

export function useUpdatePatient(id: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (v: { body: Partial<PatientCreateRequest>; version: number }) => api.patch<Patient>(`/patients/${toValue(id)}`, v.body, { ifMatch: v.version }),
    onSuccess: (p) => { qc.setQueryData(patientKeys.detail(p.id), p); qc.invalidateQueries({ queryKey: ['patients', 'list'] }) },
  })
}

export function checkDuplicates(body: Partial<PatientCreateRequest>) {
  return api.post<{ candidates: DuplicateCandidate[] }>('/patients/duplicates/check', body)
}
