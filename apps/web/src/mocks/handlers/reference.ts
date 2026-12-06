import { http, HttpResponse } from 'msw'
import { getDb } from '../db'
import { API, guard, latency } from '../http'

export const referenceHandlers = [
  http.get(`${API}/employees`, async ({ request }) => {
    await latency()
    const g = guard(request); if (g instanceof Response) return g
    const url = new URL(request.url)
    let list = getDb().employees.filter((e) => !e.archived_at)
    if (url.searchParams.get('is_doctor') === 'true') list = list.filter((e) => e.is_doctor)
    return HttpResponse.json({ data: list, page: { next_cursor: null, has_more: false, limit: list.length } })
  }),
  http.get(`${API}/chairs`, async ({ request }) => {
    await latency()
    const g = guard(request); if (g instanceof Response) return g
    const list = getDb().chairs
    return HttpResponse.json({ data: list, page: { next_cursor: null, has_more: false, limit: list.length } })
  }),
  http.get(`${API}/services`, async ({ request }) => {
    await latency()
    const g = guard(request, 'services.price.read'); if (g instanceof Response) return g
    const list = getDb().services
    return HttpResponse.json({ data: list, page: { next_cursor: null, has_more: false, limit: list.length } })
  }),
]
