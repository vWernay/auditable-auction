import {
  Alert,
  Badge,
  Button,
  Group,
  Loader,
  NumberInput,
  Paper,
  Stack,
  Text,
} from "@mantine/core"
import { notifications } from "@mantine/notifications"
import {
  IconAlertCircle,
  IconCheck,
  IconInfoCircle,
  IconTrophy,
} from "@tabler/icons-react"
import { useQueryClient } from "@tanstack/react-query"
import { useLocation } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import { ApiError } from "../../api/fetcher"
import {
  type GetApiLotsId200,
  getGetApiLotsIdQueryKey,
  getGetApiWalletQueryKey,
  useGetApiWallet,
  usePostApiLotsIdBids,
} from "../../api/generated/api"
import type { SessionUser } from "../../auth/session"
import { formatCents, formatCountdown, formatDateTime } from "../../lib/format"
import { Money } from "../Money"
import { RouterAnchor } from "../RouterAnchor"
import { RouterButton } from "../RouterButton"
import { StatusBadge } from "../StatusBadge"
import { bidderLabel } from "./BidHistory"
import { applyBid, type Phase, phaseOf } from "./useLotRoom"

type Props = { lot: GetApiLotsId200; now: number; user: SessionUser | null }

// Last 2 minutes: a bid extends the auction
const EXTENSION_MS = 2 * 60 * 1000

function Countdown({
  lot,
  phase,
  now,
}: {
  lot: GetApiLotsId200
  phase: Phase
  now: number
}) {
  if (phase === "cancelled") return null
  if (phase === "ended") {
    return (
      <Text size="sm" c="dimmed">
        Ended {formatDateTime(lot.endsAt)}
      </Text>
    )
  }

  const target = Date.parse(phase === "scheduled" ? lot.startsAt : lot.endsAt)
  const left = target - now
  const urgent = phase === "live" && left < EXTENSION_MS

  return (
    <div>
      <Text size="xs" c="dimmed">
        {phase === "scheduled" ? "Starts in" : "Ends in"}
      </Text>
      <Text
        fz={32}
        fw={700}
        lh={1.1}
        c={urgent ? "orange" : undefined}
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {formatCountdown(left)}
      </Text>
      {phase === "scheduled" && (
        <Text size="sm" c="dimmed">
          Starts: {formatDateTime(lot.startsAt)}
        </Text>
      )}
      {urgent && (
        <Text size="xs" c="dimmed" mt={2}>
          In the last 2 minutes, each bid extends the end to 2 minutes after
          that bid.
        </Text>
      )}
    </div>
  )
}

function Standing({ lot, mine }: { lot: GetApiLotsId200; mine: string }) {
  const myBids = lot.bids.filter((b) => b.pseudonym === mine)
  if (myBids.length === 0) return null

  const best = Math.max(...myBids.map((b) => b.amountCents))
  const leading = lot.bids[lot.bids.length - 1]?.pseudonym === mine

  return leading ? (
    <Alert color="green" icon={<IconCheck size={18} />} title="You're winning">
      Your bid of {formatCents(best)} is the highest so far.
    </Alert>
  ) : (
    <Alert
      color="orange"
      icon={<IconInfoCircle size={18} />}
      title="You've been outbid"
    >
      Your highest bid was {formatCents(best)}. The amount is already back in
      your available balance.
    </Alert>
  )
}

function BidForm({ lot }: { lot: GetApiLotsId200 }) {
  const queryClient = useQueryClient()
  const wallet = useGetApiWallet()
  const bid = usePostApiLotsIdBids()
  const min = lot.minNextBidCents
  const [amount, setAmount] = useState<number | string>(min / 100)
  const [error, setError] = useState<string | null>(null)

  // When someone outbids, the minimum goes up and the field follows
  useEffect(() => {
    setAmount((current) =>
      typeof current === "number" && current >= min / 100 ? current : min / 100,
    )
  }, [min])

  const refreshLot = () =>
    queryClient.invalidateQueries({ queryKey: getGetApiLotsIdQueryKey(lot.id) })

  const submit = () => {
    const cents = Math.round(Number(amount) * 100)
    if (!Number.isFinite(cents) || cents <= 0) {
      setError("Enter the bid amount.")
      return
    }
    setError(null)
    bid.mutate(
      { id: lot.id, data: { amountCents: cents } },
      {
        onSuccess: (res) => {
          applyBid(queryClient, lot.id, {
            ...res.data.bid,
            minNextBidCents: res.data.lot.minNextBidCents,
            endsAt: res.data.lot.endsAt,
          })
          queryClient.invalidateQueries({ queryKey: getGetApiWalletQueryKey() })
          notifications.show({
            color: "green",
            title: "Bid accepted",
            message: `Your bid of ${formatCents(cents)} is winning.`,
          })
        },
        onError: (err) => {
          if (!(err instanceof ApiError)) {
            setError("Could not reach the server. Try again.")
            return
          }
          setError(err.message)
          const minimum = err.details?.minimumCents
          if (err.code === "BID_BELOW_MINIMUM" && typeof minimum === "number") {
            setAmount(minimum / 100)
          }
          // The lot may have changed (new minimum, start, end or cancellation)
          refreshLot()
        },
      },
    )
  }

  return (
    <Stack gap="xs">
      <NumberInput
        label="Your bid"
        prefix="$"
        decimalScale={2}
        fixedDecimalScale
        decimalSeparator="."
        thousandSeparator=","
        allowNegative={false}
        step={lot.minIncrementCents / 100}
        value={amount}
        onChange={setAmount}
        onKeyDown={(event) => {
          if (event.key === "Enter") submit()
        }}
        description={`Minimum: ${formatCents(min)}`}
      />
      {wallet.data && (
        <Text size="xs" c="dimmed">
          Available balance:{" "}
          <Money cents={wallet.data.data.availableCents} fw={600} />
        </Text>
      )}
      {error && (
        <Alert
          color="red"
          icon={<IconAlertCircle size={18} />}
          title="Bid rejected"
        >
          {error}
        </Alert>
      )}
      <Button onClick={submit} loading={bid.isPending}>
        Place bid
      </Button>
    </Stack>
  )
}

function Action({
  lot,
  phase,
  user,
}: {
  lot: GetApiLotsId200
  phase: Phase
  user: SessionUser | null
}) {
  const href = useLocation({ select: (l) => l.href })

  if (phase === "scheduled") {
    return (
      <Alert color="blue" icon={<IconInfoCircle size={18} />}>
        Bidding opens {formatDateTime(lot.startsAt)}.
      </Alert>
    )
  }
  if (phase !== "live") return null

  if (!user) {
    return (
      <Stack gap="xs">
        <Text size="sm" c="dimmed">
          Log in with a bidder account to place bids.
        </Text>
        <Group grow>
          <RouterButton
            to="/login"
            search={{ redirect: href }}
            variant="default"
          >
            Log in
          </RouterButton>
          <RouterButton to="/signup" search={{ redirect: href }}>
            Create account
          </RouterButton>
        </Group>
      </Stack>
    )
  }
  if (user.role === "auctioneer") {
    return (
      <Alert color="gray" icon={<IconInfoCircle size={18} />}>
        Auctioneers cannot place bids.
      </Alert>
    )
  }
  return <BidForm lot={lot} />
}

function Result({
  lot,
  phase,
  mine,
}: {
  lot: GetApiLotsId200
  phase: Phase
  mine: string | null
}) {
  if (phase === "cancelled") {
    return (
      <Alert
        color="gray"
        icon={<IconInfoCircle size={18} />}
        title="Lot cancelled"
      >
        The auctioneer cancelled this lot.
        {mine && lot.bids.some((bid) => bid.pseudonym === mine) && (
          <>
            {" "}
            Your bids no longer count and the reserved amount was released to
            your balance.
          </>
        )}
      </Alert>
    )
  }
  if (phase !== "ended") return null

  const { outcome, winnerPseudonym, finalAmountCents } = lot.result
  if (outcome === "unsold") {
    return (
      <Alert
        color="gray"
        icon={<IconInfoCircle size={18} />}
        title="Ended with no bids"
      >
        There was no winner.
      </Alert>
    )
  }
  if (outcome === "sold" && winnerPseudonym && finalAmountCents !== null) {
    const won = winnerPseudonym === mine
    const participated = mine && lot.bids.some((b) => b.pseudonym === mine)
    return (
      <Alert
        color={won ? "green" : "gray"}
        icon={<IconTrophy size={18} />}
        title={won ? "You won this lot!" : "Lot sold"}
      >
        {bidderLabel(winnerPseudonym)} for {formatCents(finalAmountCents)}.
        {!won && participated && " You did not win this time."}
        {lot.result.receiptId && (
          <Text size="sm" mt={6}>
            <RouterAnchor
              to="/receipts/$id"
              params={{ id: lot.result.receiptId }}
              size="sm"
            >
              View receipt
            </RouterAnchor>
          </Text>
        )}
      </Alert>
    )
  }
  return (
    <Alert color="blue" icon={<Loader size={16} />} title="Ended">
      Tallying the result…
    </Alert>
  )
}

export function BidPanel({ lot, now, user }: Props) {
  const phase = phaseOf(lot, now)
  const hasBids = lot.currentBidCents !== null
  const mine = user?.role === "bidder" ? lot.myPseudonym : null

  return (
    <Paper p="lg">
      <Stack gap="md">
        <Group justify="space-between">
          <StatusBadge status={phase} />
          {lot.endsAt !== lot.originalEndsAt && phase !== "ended" && (
            <Badge color="orange">Extended</Badge>
          )}
        </Group>

        <Countdown lot={lot} phase={phase} now={now} />

        <div>
          <Text size="xs" c="dimmed">
            {!hasBids
              ? "Starting bid"
              : phase === "ended"
                ? "Final bid"
                : phase === "cancelled"
                  ? "Last bid"
                  : "Current bid"}
          </Text>
          <Money
            cents={lot.currentBidCents ?? lot.startingBidCents}
            fz={28}
            fw={700}
          />
          {(phase === "live" || phase === "scheduled") && (
            <Text size="sm" c="dimmed">
              Next minimum bid: <Money cents={lot.minNextBidCents} />
            </Text>
          )}
        </div>

        {phase === "live" && mine && <Standing lot={lot} mine={mine} />}
        <Action lot={lot} phase={phase} user={user} />
        <Result lot={lot} phase={phase} mine={mine} />
      </Stack>
    </Paper>
  )
}
