import {
  Alert,
  Button,
  Code,
  Container,
  Divider,
  Group,
  Image,
  Paper,
  Skeleton,
  Stack,
  Text,
  Title,
} from "@mantine/core"
import { IconCheck, IconPrinter, IconShieldX } from "@tabler/icons-react"
import { createFileRoute } from "@tanstack/react-router"
import { ApiError } from "../api/fetcher"
import { useGetApiReceiptsId } from "../api/generated/api"
import { ErrorState, NotFound } from "../components/ErrorState"
import { Money } from "../components/Money"
import { RouterButton } from "../components/RouterButton"
import { bidderLabel } from "../components/room/BidHistory"
import { ShareLink } from "../components/ShareLink"
import { formatDateTime, rarityLabel } from "../lib/format"

export const Route = createFileRoute("/receipts/$id")({
  component: ReceiptPage,
})

function Row({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <Group justify="space-between" wrap="nowrap" align="flex-start">
      <Text size="sm" c="dimmed">
        {label}
      </Text>
      <Text size="sm" ta="right">
        {children}
      </Text>
    </Group>
  )
}

function ReceiptPage() {
  const { id } = Route.useParams()
  const receipt = useGetApiReceiptsId(id)

  if (
    receipt.error instanceof ApiError &&
    (receipt.error.status === 404 || receipt.error.status === 400)
  ) {
    return <NotFound />
  }
  if (receipt.isError) {
    return (
      <ErrorState error={receipt.error} onRetry={() => receipt.refetch()} />
    )
  }
  if (receipt.isPending) {
    return (
      <Container size="sm">
        <Skeleton h={420} />
      </Container>
    )
  }

  const r = receipt.data.data

  return (
    <Container size="sm">
      <Stack gap="lg">
        <div>
          <Title order={1}>Purchase receipt</Title>
          <Text c="dimmed">
            Issued {formatDateTime(r.issuedAt)}. Anyone with the link can verify
            it.
          </Text>
        </div>

        <Paper p="lg">
          <Stack gap="md">
            <Group wrap="nowrap" align="flex-start">
              <Image
                src={r.lot.imageUrl}
                alt={r.lot.title}
                w={120}
                fit="contain"
              />
              <Stack gap={4}>
                <Title order={3}>{r.lot.title}</Title>
                <Text size="sm" c="dimmed">
                  {[
                    r.lot.attributes.set,
                    r.lot.attributes.rarity &&
                      rarityLabel(r.lot.attributes.rarity),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                {r.lot.attributes.artist && (
                  <Text size="sm" c="dimmed">
                    Artist: {r.lot.attributes.artist}
                  </Text>
                )}
              </Stack>
            </Group>

            <Divider />

            <Stack gap="xs">
              <Row label="Winning amount">
                <Money cents={r.amountCents} fw={700} fz="lg" />
              </Row>
              <Row label="Winner">{bidderLabel(r.winnerPseudonym)}</Row>
              <Row label="Chain fingerprint">
                <Code>{r.fingerprint}</Code>
              </Row>
            </Stack>

            {r.chainValid ? (
              <Alert
                color="green"
                icon={<IconCheck size={18} />}
                title="History intact"
              >
                The receipt matches the bid history, which has not been changed.
              </Alert>
            ) : (
              <Alert
                color="red"
                icon={<IconShieldX size={18} />}
                title="Does not match"
              >
                This receipt does not match the bid history. See the lot audit.
              </Alert>
            )}
          </Stack>
        </Paper>

        <ShareLink label="Share link" path={`/receipts/${r.id}`} />

        <Group>
          <RouterButton
            to="/lots/$id/audit"
            params={{ id: r.lot.id }}
            variant="default"
          >
            Audit the bid history
          </RouterButton>
          <Button
            variant="subtle"
            leftSection={<IconPrinter size={16} />}
            onClick={() => window.print()}
          >
            Print
          </Button>
        </Group>
      </Stack>
    </Container>
  )
}
