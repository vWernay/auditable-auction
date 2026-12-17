import type { QueryClient } from "@tanstack/react-query"
import { redirect } from "@tanstack/react-router"
import { ApiError } from "../api/fetcher"
import { getApiAuthMe } from "../api/generated/api"

export type SessionUser = Awaited<ReturnType<typeof getApiAuthMe>>["data"]
export type Role = SessionUser["role"]

type GuardArgs = {
  context: { queryClient: QueryClient }
  location: { href: string }
}

// "No session" is a normal result (null), not an error
export const sessionQuery = {
  queryKey: ["session"],
  queryFn: async (): Promise<SessionUser | null> => {
    try {
      return (await getApiAuthMe()).data
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null
      throw err
    }
  },
  staleTime: 30_000,
  // No retries. With the API down, the screen has to settle right away
  retry: false,
} as const

export const fetchSession = (queryClient: QueryClient) =>
  queryClient.fetchQuery(sessionQuery)

// Without a session, goes to the login screen and comes back here afterwards
export function requireRole(role: Role) {
  return async ({ context, location }: GuardArgs) => {
    const user = await fetchSession(context.queryClient)
    if (!user) {
      throw redirect({ to: "/login", search: { redirect: location.href } })
    }
    if (user.role !== role) throw redirect({ to: "/" })
    return { user }
  }
}

// Login and signup screens make no sense for someone already logged in
export async function requireGuest({ context }: Pick<GuardArgs, "context">) {
  const user = await fetchSession(context.queryClient).catch(() => null)
  if (user) throw redirect({ to: "/" })
}

// Only accepts paths on this site, so the parameter cannot become an open redirect
export function safeRedirect(target: string | undefined) {
  if (target?.startsWith("/") && !target.startsWith("//")) return target
  return "/"
}

// After login or signup, stores the user and drops the rest of the cache
export function setSession(queryClient: QueryClient, user: SessionUser) {
  queryClient.removeQueries({
    predicate: (q) => q.queryKey[0] !== sessionQuery.queryKey[0],
  })
  queryClient.setQueryData(sessionQuery.queryKey, user)
}

// After logout, everything goes back to the initial state; the session reloads as null
export function clearSession(queryClient: QueryClient) {
  return queryClient.resetQueries()
}
