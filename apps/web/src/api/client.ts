import type { ProblemDetails } from '@tisi/contracts'
import { ApiError } from './errors'
import { tokenStore } from './token'

const BASE = import.meta.env.VITE_API_BASE ?? '/api/v1'

type Query = Record<string, string | number | boolean | null | undefined | string[]>
interface RequestOptions { query?: Query; body?: unknown; headers?: Record<string, string>; signal?: AbortSignal; idempotent?: boolean; ifMatch?: number }

let refreshing: Promise<boolean> | null = null
let onUnauthenticated: (() => void) | null = null
let contextHeaders: () => Record<string, string> = () => ({})

export function configureApiClient(opts: { onUnauthenticated: () => void; context: () => Record<string, string> }) {
  onUnauthenticated = opts.onUnauthenticated
  contextHeaders = opts.context
}

function buildUrl(path: string, query?: Query): string {
  const url = new URL(BASE + path, window.location.origin)
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null || v === '') continue
    url.searchParams.set(k, Array.isArray(v) ? v.join(',') : String(v))
  }
  return url.pathname + url.search
}

/** Обновить access-токен; параллельные 401 ждут один refresh. */
export async function refreshAccessToken(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch(BASE + '/auth/refresh', { method: 'POST', credentials: 'include', headers: { 'X-Requested-With': 'tisi-web' } })
      if (!res.ok) return false
      const data = (await res.json()) as { access_token: string }
      tokenStore.set(data.access_token)
      return true
    } catch { return false } finally { setTimeout(() => { refreshing = null }, 0) }
  })()
  return refreshing
}

async function request<T>(method: string, path: string, opts: RequestOptions = {}, retried = false): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', 'X-Requested-With': 'tisi-web', ...contextHeaders(), ...opts.headers }
  const token = tokenStore.get()
  if (token) headers.Authorization = `Bearer ${token}`
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  if (opts.idempotent) headers['Idempotency-Key'] = crypto.randomUUID()
  if (opts.ifMatch !== undefined) headers['If-Match'] = `"${opts.ifMatch}"`

  let res: Response
  try {
    res = await fetch(buildUrl(path, opts.query), { method, headers, credentials: 'include', signal: opts.signal, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e
    throw new ApiError(0, null)
  }

  if (res.status === 401 && !retried && !path.startsWith('/auth/')) {
    if (await refreshAccessToken()) return request<T>(method, path, opts, true)
    onUnauthenticated?.()
  }
  if (res.status === 204) return undefined as T
  const isJson = res.headers.get('Content-Type')?.includes('json')
  const data = isJson ? await res.json() : null
  if (!res.ok) throw new ApiError(res.status, data as ProblemDetails | null)
  return data as T
}

export const api = {
  get: <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>('GET', path, { query, signal }),
  post: <T>(path: string, body?: unknown, opts: Omit<RequestOptions, 'body'> = {}) => request<T>('POST', path, { ...opts, body: body ?? {} }),
  patch: <T>(path: string, body: unknown, opts: Omit<RequestOptions, 'body'> = {}) => request<T>('PATCH', path, { ...opts, body }),
  delete: <T>(path: string) => request<T>('DELETE', path),
}
