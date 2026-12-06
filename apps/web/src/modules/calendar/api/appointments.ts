import { computed, type MaybeRefOrGetter, toValue } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { Appointment, AppointmentCreateRequest, AppointmentStatus, CalendarResponse, CancelReasonCode, Employee, ListResponse, ServiceItem, Chair } from '@tisi/contracts'
import { api } from '@/api/client'

export const appointmentKeys = {
  all: ['appointments'] as const,
  calendar: (branchId: string, from: string, to: string, resource: string, cancelled: boolean) => ['appointments', 'calendar', branchId, from, to, resource, cancelled] as const,
  list: (params: Record<string, unknown>) => ['appointments', 'list', params] as const,
  detail: (id: string) => ['appointments', 'detail', id] as const,
}

export function useCalendarQuery(params: MaybeRefOrGetter<{ branchId: string | null; from: string; to: string; resource: 'doctors' | 'chairs'; includeCancelled: boolean }>) {
  return useQuery({
    queryKey: computed(() => { const p = toValue(params); return appointmentKeys.calendar(p.branchId ?? '-', p.from, p.to, p.resource, p.includeCancelled) }),
    queryFn: ({ signal }) => { const p = toValue(params); return api.get<CalendarResponse>('/appointments/calendar', { branch_id: p.branchId, date_from: p.from, date_to: p.to, resource: p.resource, include_cancelled: p.includeCancelled }, signal) },
    enabled: computed(() => !!toValue(params).branchId),
    placeholderData: (prev) => prev,
  })
}

export function useAppointmentsQuery(params: MaybeRefOrGetter<Record<string, string | number | boolean | undefined>>) {
  return useQuery({
    queryKey: computed(() => appointmentKeys.list(toValue(params))),
    queryFn: ({ signal }) => api.get<ListResponse<Appointment>>('/appointments', toValue(params), signal),
  })
}

export function useAppointmentQuery(id: MaybeRefOrGetter<string | null>) {
  return useQuery({
    queryKey: computed(() => appointmentKeys.detail(toValue(id) ?? '-')),
    queryFn: ({ signal }) => api.get<Appointment>(`/appointments/${toValue(id)}`, undefined, signal),
    enabled: computed(() => !!toValue(id)),
  })
}

function useInvalidateAppointments() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: appointmentKeys.all })
}

export function useCreateAppointment() {
  const invalidate = useInvalidateAppointments()
  return useMutation({ mutationFn: (body: AppointmentCreateRequest) => api.post<Appointment>('/appointments', body, { idempotent: true }), onSuccess: invalidate })
}

export function useChangeStatus() {
  const invalidate = useInvalidateAppointments()
  return useMutation({ mutationFn: (v: { id: string; status: AppointmentStatus; version: number }) => api.post<Appointment>(`/appointments/${v.id}/status`, { status: v.status, version: v.version }), onSettled: invalidate })
}

export function useCancelAppointment() {
  const invalidate = useInvalidateAppointments()
  return useMutation({ mutationFn: (v: { id: string; reason_code: CancelReasonCode; comment: string | null; version: number }) => api.post<Appointment>(`/appointments/${v.id}/cancel`, { reason_code: v.reason_code, comment: v.comment, version: v.version }), onSettled: invalidate })
}

export function useMoveAppointment() {
  const invalidate = useInvalidateAppointments()
  return useMutation({ mutationFn: (v: { id: string; start: string; end: string; doctor_id?: string; chair_id?: string | null; version: number }) => api.post<Appointment>(`/appointments/${v.id}/move`, v), onSettled: invalidate })
}

// Справочники — живут долго.
export function useDoctorsQuery() {
  return useQuery({ queryKey: ['employees', 'doctors'], queryFn: () => api.get<ListResponse<Employee>>('/employees', { is_doctor: true }), staleTime: 10 * 60_000, select: (r) => r.data })
}
export function useServicesQuery() {
  return useQuery({ queryKey: ['services'], queryFn: () => api.get<ListResponse<ServiceItem>>('/services'), staleTime: 10 * 60_000, select: (r) => r.data })
}
export function useChairsQuery() {
  return useQuery({ queryKey: ['chairs'], queryFn: () => api.get<ListResponse<Chair>>('/chairs'), staleTime: 10 * 60_000, select: (r) => r.data })
}
