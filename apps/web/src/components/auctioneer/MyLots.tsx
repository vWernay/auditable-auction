import {
  Alert,
  Button,
  Group,
  Image,
  Modal,
  Pagination,
  Paper,
  Skeleton,
  Stack,
  Table,
  Text,
} from "@mantine/core"
import { notifications } from "@mantine/notifications"
import { IconAlertTriangle, IconGavel } from "@tabler/icons-react"
import { keepPreviousData, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { ApiError } from "../../api/fetcher"
import {
  type GetApiAuctioneerLots200LotsItem,
  getGetApiAuctioneerLotsQueryKey,
  getGetApiLotsQueryKey,
  useGetApiAuctioneerLots,
  usePostApiLotsIdCancel,
} from "../../api/generated/api"
import { formatDateTime } from "../../lib/format"
import { EmptyState } from "../EmptyState"
import { ErrorState } from "../ErrorState"
import { Money } from "../Money"
import { RouterButton } from "../RouterButton"
import { StatusBadge } from "../StatusBadge"

type Lot = GetApiAuctioneerLots200LotsItem

const PAGE_SIZE = 10

function Result({ lot }: { lot: Lot }) {
  const { outcome, finalAmountCents } = lot.result
  if (outcome === "sold" && finalAmountCents !== null) {
    return (
      <Text size="sm">
        Sold for <Money cents={finalAmountCents} fw={600} />
      </Text>
    )
  }
  if (outcome === "unsold")
    return (
      <Text size="sm" c="dimmed">
        No bids
      </Text>
    )
  if (outcome === "settling")
    return (
      <Text size="sm" c="dimmed">
        Tallying…
      </Text>
    )
  if (lot.status === "cancelled")
    return (
      <Text size="sm" c="dimmed">
        Cancelled
      </Text>
    )
  return (
    <Text size="sm" c="dimmed">
      In progress
    </Text>
  )
}

const canCancel = (lot: Lot) =>
  lot.status === "live" || lot.status === "scheduled"

export function Stats({
  open,
  sold,
  totalReceivedCents,
}: {
  open: number
  sold: number
  totalReceivedCents: number
}) {
  const items = [
    {
      label: "Total received",
      value: <Money cents={totalReceivedCents} fz={26} fw={700} />,
    },
    {
      label: "Lots in progress",
      value: (
        <Text fz={26} fw={700}>
          {open}
        </Text>
      ),
    },
    {
      label: "Lots sold",
      value: (
        <Text fz={26} fw={700}>
          {sold}
        </Text>
      ),
    },
  ]
  return (
    <Group grow align="stretch">
      {items.map((item) => (
        <Paper key={item.label} p="md">
          <Text size="xs" c="dimmed">
            {item.label}
          </Text>
          {item.value}
        </Paper>
      ))}
    </Group>
  )
}

export function MyLots() {
  const queryClient = useQueryClient()
  const [page, setPage] = useState(1)
  const lots = useGetApiAuctioneerLots(
    { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
    // Keeps the previous page on screen while the next one loads
    { query: { refetchInterval: 15_000, placeholderData: keepPreviousData } },
  )
  const cancel = usePostApiLotsIdCancel()
  const [toCancel, setToCancel] = useState<Lot | null>(null)

  const confirmCancel = () => {
    if (!toCancel) return
    cancel.mutate(
      // With bids, the modal button is the confirmation the API requires
      { id: toCancel.id, data: { confirmBids: toCancel.bidCount > 0 } },
      {
        onSuccess: () => {
          notifications.show({
            color: "green",
            title: "Lot cancelled",
            message: toCancel.title,
          })
        },
        onError: (err) => {
          notifications.show({
            color: "red",
            title: "Could not cancel",
            message: err instanceof ApiError ? err.message : "Try again.",
          })
        },
        onSettled: () => {
          setToCancel(null)
          queryClient.invalidateQueries({
            queryKey: getGetApiAuctioneerLotsQueryKey(),
          })
          queryClient.invalidateQueries({ queryKey: getGetApiLotsQueryKey() })
        },
      },
    )
  }

  if (lots.isPending) return <Skeleton h={200} />
  if (lots.isError)
    return <ErrorState error={lots.error} onRetry={() => lots.refetch()} />

  const { lots: items, total, counts, totalReceivedCents } = lots.data.data
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  return (
    <Stack gap="md">
      <Stats
        open={counts.open}
        sold={counts.sold}
        totalReceivedCents={totalReceivedCents}
      />

      {items.length === 0 ? (
        <Paper>
          <EmptyState
            icon={IconGavel}
            title="You haven't created any lots yet"
            description="Search for a card above to publish your first one."
          />
        </Paper>
      ) : (
        <Paper>
          <Table.ScrollContainer minWidth={780}>
            <Table verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Lot</Table.Th>
                  <Table.Th>Status</Table.Th>
                  <Table.Th ta="right">Bid</Table.Th>
                  <Table.Th ta="right">Bids</Table.Th>
                  <Table.Th>Ends</Table.Th>
                  <Table.Th>Result</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {items.map((lot) => (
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
                      <StatusBadge status={lot.status} />
                    </Table.Td>
                    <Table.Td ta="right">
                      <Money
                        cents={lot.currentBidCents ?? lot.startingBidCents}
                      />
                    </Table.Td>
                    <Table.Td ta="right">{lot.bidCount}</Table.Td>
                    <Table.Td c="dimmed">{formatDateTime(lot.endsAt)}</Table.Td>
                    <Table.Td>
                      <Result lot={lot} />
                    </Table.Td>
                    <Table.Td>
                      <Group gap="xs" justify="flex-end" wrap="nowrap">
                        <RouterButton
                          to="/lots/$id"
                          params={{ id: lot.id }}
                          variant="default"
                          size="compact-sm"
                        >
                          View
                        </RouterButton>
                        {canCancel(lot) && (
                          <Button
                            variant="light"
                            color="red"
                            size="compact-sm"
                            onClick={() => setToCancel(lot)}
                          >
                            Cancel
                          </Button>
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

      <Modal
        opened={toCancel !== null}
        onClose={() => setToCancel(null)}
        title="Cancel lot?"
        centered
      >
        <Stack>
          <Text size="sm">
            {toCancel?.title} will be removed from the catalog.
          </Text>
          {toCancel && toCancel.bidCount > 0 && (
            <Alert
              color="orange"
              icon={<IconAlertTriangle size={18} />}
              title={`This lot has ${toCancel.bidCount} ${toCancel.bidCount === 1 ? "bid" : "bids"}`}
            >
              Cancelling cannot be undone. The bids no longer count and the
              amount held for the leading bidder is released immediately. The
              history stays available for audit.
            </Alert>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setToCancel(null)}>
              Back
            </Button>
            <Button
              color="red"
              loading={cancel.isPending}
              onClick={confirmCancel}
            >
              Cancel lot
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  )
}
