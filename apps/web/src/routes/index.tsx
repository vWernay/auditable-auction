import {
  Button,
  CloseButton,
  Group,
  Pagination,
  Paper,
  Tabs,
  TextInput,
} from "@mantine/core"
import { useDebouncedCallback } from "@mantine/hooks"
import { IconGavel, IconSearch } from "@tabler/icons-react"
import { createFileRoute } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { z } from "zod"
import { useGetApiLots } from "../api/generated/api"
import { EmptyState } from "../components/EmptyState"
import { ErrorState } from "../components/ErrorState"
import { LotsGrid, LotsSkeleton } from "../components/lots/LotsGrid"
import { PageHeader } from "../components/PageHeader"
import { useNow } from "../lib/useNow"

const PAGE_SIZE = 12

// Tab, search and page live in the URL, so it can be shared and back works.
// Everything is optional. The default (live, page 1) keeps the URL clean.
const searchSchema = z.object({
  status: z.enum(["live", "scheduled", "ended"]).optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  page: z.number().int().min(1).optional().catch(undefined),
})

export const Route = createFileRoute("/")({
  validateSearch: searchSchema,
  component: Showcase,
})

type Search = z.infer<typeof searchSchema>

// Defaults (live, page 1) are dropped from the URL to keep it clean
const normalize = (s: Search): Search => ({
  status: s.status === "live" ? undefined : s.status,
  q: s.q || undefined,
  page: s.page === 1 ? undefined : s.page,
})

const tabs = {
  live: "Live",
  scheduled: "Scheduled",
  ended: "Ended",
} as const

const emptyTitle = {
  live: "No live lots right now",
  scheduled: "No scheduled lots",
  ended: "No ended lots yet",
} as const

function Showcase() {
  const { status = "live", q, page = 1 } = Route.useSearch()
  const navigate = Route.useNavigate()
  const [text, setText] = useState(q ?? "")

  const lots = useGetApiLots(
    { status, q, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
    // Open lots change with every bid; ended ones do not
    { query: { refetchInterval: status === "ended" ? false : 15_000 } },
  )
  const now = useNow(status === "ended" ? null : 1_000)

  const go = (change: Search, replace = false) =>
    navigate({ search: (prev) => normalize({ ...prev, ...change }), replace })

  const pushQuery = useDebouncedCallback((value: string) => {
    go({ q: value.trim() || undefined, page: 1 }, true)
  }, 350)

  const items = lots.data?.data.items ?? []
  const total = lots.data?.data.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  // When a live lot expires, reload right away instead of waiting for the next cycle
  const hasExpired =
    status === "live" && items.some((lot) => Date.parse(lot.endsAt) <= now)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when an expired lot appears
  useEffect(() => {
    if (hasExpired) lots.refetch()
  }, [hasExpired])

  // If the requested page no longer exists (lots left the list), go back to the first
  useEffect(() => {
    if (lots.isSuccess && items.length === 0 && page > 1) {
      navigate({
        search: (prev) => normalize({ ...prev, page: 1 }),
        replace: true,
      })
    }
  }, [lots.isSuccess, items.length, page, navigate])

  const clearSearch = () => {
    setText("")
    go({ q: undefined, page: 1 })
  }

  return (
    <>
      <PageHeader
        title="Lot catalog"
        description="Magic: The Gathering cards up for auction. All amounts are simulated."
      />

      <Group justify="space-between" align="flex-end" mb="lg" gap="md">
        <Tabs
          value={status}
          onChange={(value) =>
            go({ status: value as keyof typeof tabs, page: 1 })
          }
        >
          <Tabs.List>
            {Object.entries(tabs).map(([value, label]) => (
              <Tabs.Tab key={value} value={value}>
                {label}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs>

        <TextInput
          aria-label="Search lots"
          placeholder="Search by name or set"
          leftSection={<IconSearch size={16} />}
          rightSection={
            text ? (
              <CloseButton
                size="sm"
                aria-label="Clear search"
                onClick={clearSearch}
              />
            ) : null
          }
          value={text}
          onChange={(event) => {
            setText(event.currentTarget.value)
            pushQuery(event.currentTarget.value)
          }}
          w={{ base: "100%", sm: 320 }}
        />
      </Group>

      {lots.isPending ? (
        <LotsSkeleton />
      ) : lots.isError ? (
        <ErrorState error={lots.error} onRetry={() => lots.refetch()} />
      ) : items.length === 0 ? (
        <Paper>
          <EmptyState
            icon={q ? IconSearch : IconGavel}
            title={q ? "No lots found" : emptyTitle[status]}
            description={
              q
                ? `Nothing matches "${q}" in the ${tabs[status].toLowerCase()} tab. Try another search.`
                : "Check the other tabs or come back later."
            }
            action={
              q ? (
                <Button variant="default" onClick={clearSearch}>
                  Clear search
                </Button>
              ) : undefined
            }
          />
        </Paper>
      ) : (
        <>
          <LotsGrid items={items} now={now} />
          {pages > 1 && (
            <Group justify="center" mt="xl">
              <Pagination
                total={pages}
                value={page}
                onChange={(value) => {
                  go({ page: value })
                  window.scrollTo({ top: 0 })
                }}
              />
            </Group>
          )}
        </>
      )}
    </>
  )
}
