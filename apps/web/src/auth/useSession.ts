import { useQuery } from "@tanstack/react-query"
import { sessionQuery } from "./session"

// user is null when logged out. isLoading is true only until the first response (success or error); it never comes back, even if the fetch repeats.
export function useSession() {
  const { data, isFetched } = useQuery(sessionQuery)
  return { user: data ?? null, isLoading: !isFetched }
}
