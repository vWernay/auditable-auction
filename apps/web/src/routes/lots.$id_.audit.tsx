import {
  Alert,
  Code,
  Group,
  Paper,
  Skeleton,
  Stack,
  Table,
  Text,
  ThemeIcon,
  Title,
} from "@mantine/core"
import {
  IconAlertTriangle,
  IconArrowLeft,
  IconCheck,
  IconShieldCheck,
  IconX,
} from "@tabler/icons-react"
import { createFileRoute } from "@tanstack/react-router"
import { ApiError } from "../api/fetcher"
import {
  type GetApiLotsIdAudit200,
  useGetApiLotsIdAudit,
} from "../api/generated/api"
import { EmptyState } from "../components/EmptyState"
import { ErrorState, NotFound } from "../components/ErrorState"
import { Money } from "../components/Money"
import { RouterAnchor } from "../components/RouterAnchor"
import { bidderLabel } from "../components/room/BidHistory"
import { StatusBadge } from "../components/StatusBadge"
import { formatDateTime, formatTime } from "../lib/format"

// The "_" after $id takes this page out of the lot room layout.
export const Route = createFileRoute("/lots/$id_/audit")({
  component: AuditPage,
})

const issueText: Record<GetApiLotsIdAudit200["issues"][number], string> = {
  COUNT_MISMATCH:
    "The number of bids does not match the number recorded on the lot.",
  HEAD_MISMATCH: "The head of the bid chain does not match.",
  LOT_STATE_MISMATCH:
    "The current bid or the lot leader does not match the last bid.",
  ENDS_AT_MISMATCH:
    "The lot end time does not match the one recorded in the last bid.",
}

function Verdict({ audit }: { audit: GetApiLotsIdAudit200 }) {
  if (audit.verdict === "intact") {
    return (
      <Alert color="green" icon={<IconShieldCheck size={20} />} title="Intact">
        No bid was changed, removed or inserted after it was recorded.
      </Alert>
    )
  }
  if (audit.verdict === "truncated") {
    return (
      <Alert
        color="red"
        icon={<IconAlertTriangle size={20} />}
        title="Bids removed from the end"
      >
        The bids shown are authentic, but some recorded bids are missing from
        the end of the history.
      </Alert>
    )
  }
  return (
    <Alert
      color="red"
      icon={<IconAlertTriangle size={20} />}
      title={
        audit.firstInvalidSeq !== null
          ? `Tampered at bid #${audit.firstInvalidSeq}`
          : "Tampered"
      }
    >
      The history was modified outside the system.
    </Alert>
  )
}

function AuditPage() {
  const { id } = Route.useParams()
  const audit = useGetApiLotsIdAudit(id)

  if (
    audit.error instanceof ApiError &&
    (audit.error.status === 404 || audit.error.status === 400)
  ) {
    return <NotFound />
  }
  if (audit.isError) {
    return <ErrorState error={audit.error} onRetry={() => audit.refetch()} />
  }
  if (audit.isPending) return <Skeleton h={360} />

  const a = audit.data.data

  return (
    <Stack gap="lg">
      <RouterAnchor to="/lots/$id" params={{ id }} size="sm" c="dimmed">
        <Group gap={4}>
          <IconArrowLeft size={14} />
          Back to the lot
        </Group>
      </RouterAnchor>

      <div>
        <Title order={1}>History audit</Title>
        <Group gap="xs" mt={4}>
          <Text c="dimmed">{a.title}</Text>
          <StatusBadge status={a.status} />
        </Group>
      </div>

      <Verdict audit={a} />

      {a.issues.length > 0 && (
        <Stack gap={4}>
          {a.issues.map((issue) => (
            <Text key={issue} size="sm" c="red">
              • {issueText[issue]}
            </Text>
          ))}
        </Stack>
      )}

      <Paper p="md">
        <Stack gap="xs">
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="sm" c="dimmed">
              Chain fingerprint (same as on the receipt)
            </Text>
            <Code>{a.fingerprint}</Code>
          </Group>
          <Group justify="space-between" wrap="wrap" gap="xs">
            <Text size="sm" c="dimmed">
              Lot end
            </Text>
            <Text size="sm">
              {formatDateTime(a.endsAt)}
              {a.endsAt !== a.originalEndsAt &&
                ` (originally ${formatDateTime(a.originalEndsAt)})`}
            </Text>
          </Group>
          {a.chainVersion < 2 && (
            <Text size="xs" c="dimmed">
              This lot uses the old chain (v1): it protects the bids, but not
              the end time, the cancellation or the settlement.
            </Text>
          )}
        </Stack>
      </Paper>

      {a.bids.length === 0 ? (
        <Paper>
          <EmptyState icon={IconShieldCheck} title="No bids on this lot" />
        </Paper>
      ) : (
        <Paper>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={60}>#</Table.Th>
                <Table.Th>Bidder</Table.Th>
                <Table.Th ta="right">Amount</Table.Th>
                <Table.Th ta="right" visibleFrom="xs">
                  Time
                </Table.Th>
                <Table.Th ta="center">Valid</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {a.bids.map((bid) => (
                <Table.Tr
                  key={bid.seq}
                  bg={bid.valid ? undefined : "var(--mantine-color-red-light)"}
                >
                  <Table.Td>{bid.seq}</Table.Td>
                  <Table.Td>
                    {bidderLabel(bid.pseudonym)}
                    {bid.extendedEndsAt && (
                      <Text size="xs" c="dimmed">
                        Extended the end to {formatTime(bid.extendedEndsAt)}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td ta="right">
                    <Money cents={bid.amountCents} />
                  </Table.Td>
                  <Table.Td ta="right" c="dimmed" visibleFrom="xs">
                    {formatTime(bid.createdAt)}
                  </Table.Td>
                  <Table.Td ta="center">
                    <ThemeIcon
                      size="sm"
                      radius="xl"
                      variant="light"
                      color={bid.valid ? "green" : "red"}
                      aria-label={bid.valid ? "Valid" : "Invalid"}
                    >
                      {bid.valid ? (
                        <IconCheck size={12} />
                      ) : (
                        <IconX size={12} />
                      )}
                    </ThemeIcon>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Paper>
      )}

      <Paper p="md">
        <Stack gap={6}>
          <Text fw={600}>How the verification works</Text>
          <Text size="sm" c="dimmed">
            Each bid gets a code computed from the amount, the bidder, the time,
            the lot's new end time and the code of the previous bid, using a key
            only the server knows. The head of the chain also ties in the lot
            end, the cancellation and the settlement. If someone changes,
            deletes or inserts something directly in the database, the chain no
            longer matches and this page points to the first affected bid.
          </Text>
          <Text size="sm" c="dimmed">
            The fingerprint summarizes the whole chain. Keep the one from your
            receipt: if it changes, the history changed.
          </Text>
        </Stack>
      </Paper>
    </Stack>
  )
}
