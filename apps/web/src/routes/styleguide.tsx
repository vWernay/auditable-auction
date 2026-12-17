import {
  Alert,
  Badge,
  Button,
  Grid,
  Group,
  NumberInput,
  Paper,
  PasswordInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from "@mantine/core"
import {
  IconAlertCircle,
  IconCheck,
  IconInfoCircle,
  IconSearch,
} from "@tabler/icons-react"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { EmptyState } from "../components/EmptyState"
import { LotCard, type LotCardData } from "../components/LotCard"
import { Money } from "../components/Money"
import { PageHeader } from "../components/PageHeader"
import { StatusBadge } from "../components/StatusBadge"
import { bidStateColor } from "../theme"

// Theme reference page. Only exists in development.
// Written by Claude to speed up creating the style guide.
export const Route = createFileRoute("/styleguide")({
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw redirect({ to: "/" })
  },
  component: StyleGuide,
})

const image =
  "https://cards.scryfall.io/normal/front/6/9/6904ea20-e504-47da-95a0-08739fdde260.jpg"

const now = Date.now()
const hours = (n: number) => new Date(now + n * 3_600_000).toISOString()

const sample: LotCardData[] = [
  {
    title: "Delver of Secrets // Insectile Aberration",
    imageUrl: image,
    status: "live",
    set: "Innistrad",
    rarity: "common",
    startingBidCents: 10_000,
    currentBidCents: 12_500,
    bidCount: 3,
    startsAt: hours(-2),
    endsAt: hours(5.25),
  },
  {
    title: "Black Lotus",
    imageUrl: image,
    status: "scheduled",
    set: "Alpha",
    rarity: "rare",
    startingBidCents: 5_000_000,
    currentBidCents: null,
    bidCount: 0,
    startsAt: hours(30),
    endsAt: hours(54),
  },
  {
    title: "Lightning Bolt",
    imageUrl: image,
    status: "ended",
    set: "Beta",
    rarity: "common",
    startingBidCents: 8_000,
    currentBidCents: 21_000,
    bidCount: 1,
    startsAt: hours(-30),
    endsAt: hours(-6),
  },
]

function Section({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <Stack gap="sm">
      <Title order={3}>{title}</Title>
      {children}
    </Stack>
  )
}

function StyleGuide() {
  return (
    <Stack gap="xl">
      <PageHeader
        title="Style guide"
        description="Visual reference for the theme. Only shown in development."
        actions={<Button>Primary action</Button>}
      />

      <Section title="Typography">
        <Title order={1}>Heading 1: lot catalog</Title>
        <Title order={2}>Heading 2: lot room</Title>
        <Title order={3}>Heading 3: bid history</Title>
        <Text>
          Body text. Amounts are simulated and nothing is actually charged.
        </Text>
        <Text c="dimmed" size="sm">
          Secondary text, for dates, labels and short explanations.
        </Text>
      </Section>

      <Section title="Buttons">
        <Group>
          <Button>Place bid</Button>
          <Button variant="light">Secondary</Button>
          <Button variant="default">Neutral</Button>
          <Button variant="subtle">Subtle</Button>
          <Button color="red" variant="light">
            Cancel lot
          </Button>
          <Button loading>Sending</Button>
          <Button disabled>Disabled</Button>
        </Group>
      </Section>

      <Section title="Statuses and colors">
        <Group>
          <StatusBadge status="live" />
          <StatusBadge status="scheduled" />
          <StatusBadge status="ended" />
          <StatusBadge status="cancelled" />
        </Group>
        <Group>
          <Badge color={bidStateColor.leading}>You're winning</Badge>
          <Badge color={bidStateColor.outbid}>You've been outbid</Badge>
          <Badge color={bidStateColor.won}>Won</Badge>
          <Badge color={bidStateColor.lost}>Lost</Badge>
        </Group>
        <Stack gap="xs">
          <Alert
            color="green"
            icon={<IconCheck size={18} />}
            title="Bid accepted"
          >
            Your bid of $125.00 is winning.
          </Alert>
          <Alert
            color="orange"
            icon={<IconInfoCircle size={18} />}
            title="You've been outbid"
          >
            Another bidder outbid you. The amount is back in your available
            balance.
          </Alert>
          <Alert
            color="red"
            icon={<IconAlertCircle size={18} />}
            title="Bid rejected"
          >
            The minimum bid is now $130.00.
          </Alert>
        </Stack>
      </Section>

      <Section title="Amounts">
        <Group gap="xl">
          <Money cents={12_500} fz="xl" fw={700} />
          <Money cents={5_000_000} fz="xl" fw={700} />
          <Money cents={99} />
        </Group>
      </Section>

      <Section title="Form">
        <Paper p="md" maw={420}>
          <Stack>
            <TextInput label="Email" placeholder="you@example.com" />
            <PasswordInput
              label="Password"
              placeholder="Minimum 8 characters"
            />
            <NumberInput
              label="Bid amount"
              prefix="$"
              decimalSeparator="."
              thousandSeparator=","
              decimalScale={2}
              fixedDecimalScale
            />
            <Select
              label="Role"
              data={["Bidder", "Auctioneer"]}
              defaultValue="Bidder"
            />
            <TextInput
              label="Search"
              leftSection={<IconSearch size={16} />}
              placeholder="Name or set"
            />
            <TextInput label="With error" error="Enter a valid value" />
          </Stack>
        </Paper>
      </Section>

      <Section title="Lot card">
        <Grid>
          {sample.map((lot) => (
            <Grid.Col key={lot.title} span={{ base: 12, xs: 6, md: 4 }}>
              <LotCard
                lot={lot}
                now={now}
                action={
                  <Button variant="light" fullWidth>
                    View lot
                  </Button>
                }
              />
            </Grid.Col>
          ))}
        </Grid>
      </Section>

      <Section title="Table">
        <Paper>
          <Table>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>#</Table.Th>
                <Table.Th>Bidder</Table.Th>
                <Table.Th ta="right">Amount</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {[3, 2, 1].map((seq) => (
                <Table.Tr key={seq}>
                  <Table.Td>{seq}</Table.Td>
                  <Table.Td>Bidder #a3f9c{seq}</Table.Td>
                  <Table.Td ta="right">
                    <Money cents={10_000 + seq * 500} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Paper>
      </Section>

      <Section title="Empty state">
        <Paper>
          <EmptyState
            icon={IconSearch}
            title="No lots found"
            description="Try another search or come back later."
            action={<Button variant="default">Clear search</Button>}
          />
        </Paper>
      </Section>
    </Stack>
  )
}
