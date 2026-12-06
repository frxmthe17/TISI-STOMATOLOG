import { QueryClient } from '@tanstack/vue-query'
import { isApiError } from '@/api/errors'

/** frontend-architecture §8.2: ретраи только сетевых/5xx, не 4xx. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: true,
      retry: (count, err) => count < 2 && !(isApiError(err) && err.status >= 400 && err.status < 500),
    },
    mutations: { retry: false },
  },
})
