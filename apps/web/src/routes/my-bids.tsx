import {
  Badge,
  Group,
  Image,
  Pagination,
  Paper,
  SegmentedControl,
  Skeleton,
  Stack,
  Table,
  Text,
} from "@mantine/core"
import { IconGavel } from "@tabler/icons-react"
import { keepPreviousData } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { useGetApiBidderLots } from "../api/generated/api"
import { requireRole } from "../auth/session"
import { EmptyState } from "../components/EmptyState"
import { ErrorState } from "../components/ErrorState"
import { Money } from "../components/Money"
import { PageHeader } from "../components/PageHeader"
import { RouterButton } from "../components/RouterButton"
import { formatDateTime } from "../lib/format"
import { bidStateColor } from "../theme"

export const Route = createFileRoute("/my-bids")({
  beforeLoad: requireRole("bidder"),
  component: MyBidsPage,
})

const stateLabel = {
  leading: "Winning",
  outbid: "Outbid",
  won: "Won",
  lost: "Lost",
  cancelled: "Cancelled",
} as const

const filters = {
  all: "All",
  ongoing: "Active",
  won: "Won",
  lost: "Lost",
} as const

type Filter = keyof typeof filters

const PAGE_SIZE = 10

function MyBidsPage() {
  const [filter, setFilter] = useState<Filter>("all")
  const [page, setPage] = useState(1)
  // Filter and page are handled by the server; the counts cover all lots
  const bids = useGetApiBidderLots(
    { filter, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
    { query: { refetchInterval: 15_000, placeholderData: keepPreviousData } },
  )

  const lots = bids.data?.data.lots ?? []
  const counts = bids.data?.data.counts
  const pages = Math.max(1, Math.ceil((bids.data?.data.total ?? 0) / PAGE_SIZE))

  return (
    <Stack gap="lg">
      <PageHeader
        title="My bids"
        description="The lots you bid on and the ones you won."
      />

      <SegmentedControl
        value={filter}
        onChange={(value) => {
          setFilter(value as Filter)
          setPage(1)
        }}
        data={Object.entries(filters).map(([value, label]) => ({
          value,
          label: counts ? `${label} (${counts[value as Filter]})` : label,
        }))}
        w="fit-content"
        maw="100%"
      />

      {bids.isPending ? (
        <Skeleton h={220} />
      ) : bids.isError ? (
        <ErrorState error={bids.error} onRetry={() => bids.refetch()} />
      ) : lots.length === 0 ? (
        <Paper>
          <EmptyState
            icon={IconGavel}
            title={
              filter === "all"
                ? "You haven't placed any bids yet"
                : "Nothing here for this filter"
            }
            description="When you place bids, the lots show up here."
            action={
              <RouterButton to="/" variant="default">
                View the catalog
              </RouterButton>
            }
          />
        </Paper>
      ) : (
        <Paper>
          <Table.ScrollContainer minWidth={760}>
            <Table verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Lot</Table.Th>
                  <Table.Th>Status</Table.Th>
                  <Table.Th ta="right">My highest bid</Table.Th>
                  <Table.Th ta="right">Current bid</Table.Th>
                  <Table.Th>Ends</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {lots.map((lot) => (
                  <Table.Tr key={lot.id}>
                    <Table.Td>
                      <Group gap="sm" wrap="nowrap">
                        <Image
                          src={lot.imageUrl}
                          alt=""
                          w={36}
                          h={50}
                          fit="contain"
                        />
                        <div>
                          <Text size="sm" fw={600} lineClamp={1}>
                            {lot.title}
                          </Text>
                          <Text size="xs" c="dimmed" lineClamp={1}>
                            {lot.attributes.set}
                          </Text>
                        </div>
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Badge color={bidStateColor[lot.state]}>
                        {stateLabel[lot.state]}
                      </Badge>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Money cents={lot.myHighestBidCents} />
                    </Table.Td>
                    <Table.Td ta="right">
                      <Money
                        cents={lot.currentBidCents ?? lot.startingBidCents}
                      />
                    </Table.Td>
                    <Table.Td c="dimmed">{formatDateTime(lot.endsAt)}</Table.Td>
                    <Table.Td>
                      <Group gap="xs" justify="flex-end" wrap="nowrap">
                        <RouterButton
                          to="/lots/$id"
                          params={{ id: lot.id }}
                          variant="default"
                          size="compact-sm"
                        >
                          View lot
                        </RouterButton>
                        {lot.receiptId && (
                          <RouterButton
                            to="/receipts/$id"
                            params={{ id: lot.receiptId }}
                            size="compact-sm"
                          >
                            Receipt
                          </RouterButton>
                        )}
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Paper>
      )}

      {pages > 1 && (
        <Group justify="center">
          <Pagination total={pages} value={page} onChange={setPage} />
        </Group>
      )}
    </Stack>
  )
}
