import { computed, toValue, type MaybeRefOrGetter } from 'vue'
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query'
import type { FileCategory, FileKind, ListResponse, PatientFileItem, UploadUrlResponse } from '@tisi/contracts'
import { api } from '@/api/client'

/** Файлы пациента (FILE-001…005): presigned-загрузка, список по зубу, ссылка на просмотр. */
export const fileKeys = {
  all: (pid: string) => ['files', pid] as const,
  list: (pid: string, tooth: number | null) => ['files', pid, tooth ?? 'all'] as const,
}

export function usePatientFiles(pid: MaybeRefOrGetter<string>, tooth: MaybeRefOrGetter<number | null>, enabled: MaybeRefOrGetter<boolean> = true) {
  return useQuery({
    queryKey: computed(() => fileKeys.list(toValue(pid), toValue(tooth))),
    queryFn: ({ signal }) => api.get<ListResponse<PatientFileItem>>(`/patients/${toValue(pid)}/files`, { tooth: toValue(tooth) ?? undefined }, signal),
    enabled: computed(() => !!toValue(pid) && toValue(enabled)),
    select: (r) => r.data,
  })
}

export const viewUrl = (fileId: string) => api.get<{ url: string; expires_at: string }>(`/files/${fileId}/view-url`)

/** PUT по подписанной ссылке через XHR — ради прогресса загрузки. */
function put(url: string, file: File, onProgress: (p: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const x = new XMLHttpRequest()
    x.open('PUT', url)
    x.setRequestHeader('Content-Type', file.type)
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total)
    x.onload = () => (x.status < 300 ? resolve() : reject(new Error(String(x.status))))
    x.onerror = () => reject(new Error('network'))
    x.send(file)
  })
}

export function kindOf(file: File): FileKind { return file.type === 'application/pdf' ? 'document' : 'xray' }

export function useUploadFile(pid: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (v: { file: File; tooth: number | null; category: FileCategory; caption?: string; onProgress?: (p: number) => void }) => {
      const kind: FileKind = v.category === 'intraoral_photo' ? 'photo' : v.category === 'document' ? 'document' : kindOf(v.file)
      const up = await api.post<UploadUrlResponse>('/files/upload-url', {
        original_name: v.file.name, mime_type: v.file.type, size_bytes: v.file.size, kind, patient_id: toValue(pid), tooth: v.tooth, category: v.category, caption: v.caption ?? null,
      })
      await put(up.upload_url, v.file, v.onProgress ?? (() => {}))
      return api.post<PatientFileItem>(`/files/${up.file_id}/complete`, {})
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: fileKeys.all(toValue(pid)) }), qc.invalidateQueries({ queryKey: ['dental-chart', toValue(pid)] })]),
  })
}

export function useDeleteFile(pid: MaybeRefOrGetter<string>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.delete(`/files/${id}`),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: fileKeys.all(toValue(pid)) }), qc.invalidateQueries({ queryKey: ['dental-chart', toValue(pid)] })]),
  })
}
