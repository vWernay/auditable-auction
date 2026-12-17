import { QueryClient } from "@tanstack/react-query"
import { ApiError } from "./api/fetcher"

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // a 4xx error does not improve with a retry
      retry: (count, error) =>
        !(error instanceof ApiError && error.status < 500) && count < 2,
      refetchOnWindowFocus: false,
    },
  },
})
