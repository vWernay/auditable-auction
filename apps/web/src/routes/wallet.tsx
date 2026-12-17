import {
  Alert,
  Button,
  Group,
  NumberInput,
  Paper,
  Skeleton,
  Stack,
  Tabs,
  Text,
  Title,
} from "@mantine/core"
import { notifications } from "@mantine/notifications"
import { IconAlertCircle } from "@tabler/icons-react"
import { useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { ApiError } from "../api/fetcher"
import {
  getGetApiWalletEntriesQueryKey,
  getGetApiWalletQueryKey,
  useGetApiWallet,
  usePostApiWalletDeposits,
} from "../api/generated/api"
import { requireRole } from "../auth/session"
import { ErrorState } from "../components/ErrorState"
import { Money } from "../components/Money"
import { PageHeader } from "../components/PageHeader"
import { Ledger } from "../components/wallet/Ledger"
import { formatCents } from "../lib/format"

export const Route = createFileRoute("/wallet")({
  beforeLoad: requireRole("bidder"),
  component: WalletPage,
})

// Same cap as the API (in cents).
const MAX_DEPOSIT = 100_000
const quick = [50, 100, 500, 1_000]

function Balance({
  label,
  hint,
  cents,
  strong,
}: {
  label: string
  hint: string
  cents: number
  strong?: boolean
}) {
  return (
    <Paper p="md">
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Money cents={cents} fz={28} fw={700} c={strong ? undefined : "dimmed"} />
      <Text size="xs" c="dimmed" mt={4}>
        {hint}
      </Text>
    </Paper>
  )
}

function DepositForm() {
  const queryClient = useQueryClient()
  const deposit = usePostApiWalletDeposits()
  const [amount, setAmount] = useState<number | string>(100)
  const [error, setError] = useState<string | null>(null)

  const submit = () => {
    const value = Number(amount)
    if (!Number.isFinite(value) || value <= 0) {
      setError("Enter a value greater than zero.")
      return
    }
    if (value > MAX_DEPOSIT) {
      setError(
        `The maximum deposit is ${formatCents(MAX_DEPOSIT * 100)} at a time.`,
      )
      return
    }
    setError(null)
    const cents = Math.round(value * 100)
    deposit.mutate(
      { data: { amountCents: cents } },
      {
        onSuccess: () => {
          queryClient.invalidateQueries({ queryKey: getGetApiWalletQueryKey() })
          queryClient.invalidateQueries({
            queryKey: getGetApiWalletEntriesQueryKey(),
          })
          notifications.show({
            color: "green",
            title: "Deposit completed",
            message: `${formatCents(cents)} added to your balance.`,
          })
        },
        onError: (err) =>
          setError(
            err instanceof ApiError
              ? err.message
              : "Could not reach the server. Try again.",
          ),
      },
    )
  }

  return (
    <Paper p="md">
      <Stack gap="sm">
        <Title order={3}>Deposit</Title>
        <Text size="sm" c="dimmed">
          Deposits are simulated: no real money is charged. Limit of{" "}
          {formatCents(MAX_DEPOSIT * 100)} at a time.
        </Text>
        <NumberInput
          label="Deposit amount"
          prefix="$"
          decimalScale={2}
          fixedDecimalScale
          decimalSeparator="."
          thousandSeparator=","
          allowNegative={false}
          value={amount}
          onChange={setAmount}
          onKeyDown={(event) => {
            if (event.key === "Enter") submit()
          }}
          maw={320}
        />
        <Group gap="xs">
          {quick.map((value) => (
            <Button
              key={value}
              variant="light"
              size="compact-sm"
              onClick={() => setAmount(value)}
            >
              {formatCents(value * 100)}
            </Button>
          ))}
        </Group>
        {error && (
          <Alert
            color="red"
            icon={<IconAlertCircle size={18} />}
            title="Could not deposit"
          >
            {error}
          </Alert>
        )}
        <Group>
          <Button onClick={submit} loading={deposit.isPending}>
            Deposit
          </Button>
        </Group>
      </Stack>
    </Paper>
  )
}

function WalletPage() {
  const wallet = useGetApiWallet()

  return (
    <Stack gap="lg">
      <PageHeader
        title="Wallet"
        description="Your balance for placing bids. All amounts are simulated."
      />

      <Tabs defaultValue="balance" keepMounted={false}>
        <Tabs.List mb="lg">
          <Tabs.Tab value="balance">Balance</Tabs.Tab>
          <Tabs.Tab value="statement">Statement</Tabs.Tab>
        </Tabs.List>

        <Tabs.Panel value="balance">
          <Stack gap="lg">
            {wallet.isPending ? (
              <Skeleton h={130} />
            ) : wallet.isError ? (
              <ErrorState
                error={wallet.error}
                onRetry={() => wallet.refetch()}
              />
            ) : (
              <Group grow align="stretch">
                <Balance
                  label="Total balance"
                  hint="Everything you deposited, minus what you already paid."
                  cents={wallet.data.data.balanceCents}
                />
                <Balance
                  label="Committed"
                  hint="Sum of the bids you are currently winning."
                  cents={wallet.data.data.committedCents}
                />
                <Balance
                  label="Available"
                  hint="What you can still use on new bids."
                  cents={wallet.data.data.availableCents}
                  strong
                />
              </Group>
            )}

            <DepositForm />
          </Stack>
        </Tabs.Panel>

        <Tabs.Panel value="statement">
          <Ledger />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  )
}
