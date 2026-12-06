import { http, HttpResponse } from 'msw'
import type { PatientFileItem, UploadUrlRequest } from '@tisi/contracts'
import { getDb, newId } from '../db'
import { API, guard, latency, problem } from '../http'

/**
 * Файлы (мок presigned-потока, api/03 §9): метаданные — в localStorage, сами байты — в IndexedDB браузера.
 * upload-url → PUT по «подписанной» ссылке → complete → view-url.
 */
const KEY = 'tisi:mock-files'
type Meta = PatientFileItem & { patient_id: string }
let meta: Meta[] | null = null
const load = () => (meta ??= JSON.parse(localStorage.getItem(KEY) ?? '[]') as Meta[])
const save = () => localStorage.setItem(KEY, JSON.stringify(load()))

const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
const MAX = 50 * 1024 * 1024

function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open('tisi-mock-files', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('blobs')
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error)
  })
}
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await idb()
  return new Promise((res, rej) => { const q = fn(db.transaction('blobs', mode).objectStore('blobs')); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error) })
}

export const hasFiles = (pid: string, tooth: number) => load().some((f) => f.patient_id === pid && f.tooth === tooth && f.status === 'ready')
export async function resetFiles() { meta = null; localStorage.removeItem(KEY); await tx('readwrite', (s) => s.clear()).catch(() => {}) }

export const fileHandlers = [
  http.post(`${API}/files/upload-url`, async ({ request }) => {
    await latency()
    const g = guard(request, 'patients.file.upload'); if (g instanceof Response) return g
    const b = (await request.json()) as UploadUrlRequest
    if (!ALLOWED.includes(b.mime_type)) return problem(422, 'FILE_TYPE_NOT_ALLOWED', 'Допустимы JPG, PNG, WEBP и PDF')
    if (b.size_bytes > MAX) return problem(422, 'FILE_TOO_LARGE', 'Файл больше 50 МБ')
    const id = newId()
    const e = getDb().employees.find((x) => x.id === g.user.employee_id)
    load().push({
      file_id: id, patient_id: b.patient_id, category: b.category ?? 'other', kind: b.kind, mime_type: b.mime_type, original_name: b.original_name,
      size_bytes: b.size_bytes, taken_at: new Date().toISOString(), tooth: b.tooth ?? null, caption: b.caption ?? null, status: 'uploading',
      created_by: { name: e ? `${e.last_name} ${e.first_name[0]}.` : g.user.last_name },
    })
    save()
    return HttpResponse.json({ file_id: id, upload_url: `${API}/__storage/${id}`, fields: {}, expires_at: new Date(Date.now() + 600_000).toISOString() })
  }),
  // «Объектное хранилище»
  http.put(`${API}/__storage/:id`, async ({ request, params }) => {
    const blob = await request.blob()
    await tx('readwrite', (s) => s.put(blob, String(params.id)))
    return new HttpResponse(null, { status: 200 })
  }),
  http.get(`${API}/__storage/:id`, async ({ params }) => {
    const blob = await tx<Blob | undefined>('readonly', (s) => s.get(String(params.id)))
    if (!blob) return new HttpResponse(null, { status: 404 })
    return new HttpResponse(blob, { headers: { 'Content-Type': blob.type || 'application/octet-stream', 'Cache-Control': 'private, max-age=600' } })
  }),
  http.post(`${API}/files/:id/complete`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'patients.file.upload'); if (g instanceof Response) return g
    const f = load().find((x) => x.file_id === params.id)
    if (!f) return problem(404, 'NOT_FOUND', 'Файл не найден')
    f.status = 'ready'; save()
    const { patient_id: _p, ...item } = f
    return HttpResponse.json(item)
  }),
  http.get(`${API}/patients/:id/files`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'patients.file.read'); if (g instanceof Response) return g
    const tooth = new URL(request.url).searchParams.get('tooth')
    const data = load().filter((f) => f.patient_id === params.id && f.status === 'ready' && (!tooth || f.tooth === Number(tooth)))
      .sort((a, b) => b.taken_at.localeCompare(a.taken_at)).map(({ patient_id: _p, ...f }) => f)
    return HttpResponse.json({ data, next_cursor: null })
  }),
  http.get(`${API}/files/:id/view-url`, async ({ request, params }) => {
    const g = guard(request, 'patients.file.read'); if (g instanceof Response) return g
    return HttpResponse.json({ url: `${API}/__storage/${params.id}`, expires_at: new Date(Date.now() + 600_000).toISOString() })
  }),
  http.delete(`${API}/files/:id`, async ({ request, params }) => {
    await latency()
    const g = guard(request, 'patients.file.upload'); if (g instanceof Response) return g
    meta = load().filter((f) => f.file_id !== params.id); save()
    await tx('readwrite', (s) => s.delete(String(params.id)))
    return new HttpResponse(null, { status: 204 })
  }),
]
