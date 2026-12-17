import {
  Alert,
  Button,
  Checkbox,
  Group,
  Image,
  NumberInput,
  Paper,
  SimpleGrid,
  Stack,
  Text,
} from "@mantine/core"
import { DateTimePicker } from "@mantine/dates"
import { useForm } from "@mantine/form"
import { notifications } from "@mantine/notifications"
import { IconAlertCircle } from "@tabler/icons-react"
import { useQueryClient } from "@tanstack/react-query"
import dayjs from "dayjs"
import { useState } from "react"
import { ApiError } from "../../api/fetcher"
import {
  getGetApiAuctioneerLotsQueryKey,
  getGetApiLotsQueryKey,
  usePostApiLots,
} from "../../api/generated/api"
import { rarityLabel } from "../../lib/format"
import type { CardResult } from "./CardSearch"

const DATE_FORMAT = "YYYY-MM-DD HH:mm:ss"
const money = {
  prefix: "$",
  decimalScale: 2,
  fixedDecimalScale: true,
  decimalSeparator: ".",
  thousandSeparator: ",",
  allowNegative: false,
} as const

const durations = [
  { label: "1 hour", hours: 1 },
  { label: "6 hours", hours: 6 },
  { label: "24 hours", hours: 24 },
  { label: "3 days", hours: 72 },
]

type Props = {
  card: CardResult
  onChangeCard: () => void
  onCreated: () => void
}

export function NewLotForm({ card, onChangeCard, onCreated }: Props) {
  const queryClient = useQueryClient()
  const create = usePostApiLots()
  const [formError, setFormError] = useState<string | null>(null)

  const suggestion = card.refPriceUsd
    ? Math.max(1, Math.round(Number(card.refPriceUsd)))
    : 10

  const form = useForm({
    mode: "controlled",
    initialValues: {
      startingBid: suggestion as number | string,
      increment: 5 as number | string,
      startNow: true,
      startsAt: dayjs().add(1, "hour").format(DATE_FORMAT),
      endsAt: dayjs().add(24, "hour").format(DATE_FORMAT),
    },
    validate: {
      startingBid: (v) =>
        Number(v) > 0 ? null : "Enter a value greater than zero",
      increment: (v) =>
        Number(v) > 0 ? null : "Enter a value greater than zero",
      startsAt: (v, values) =>
        values.startNow || dayjs(v).isAfter(dayjs().subtract(1, "minute"))
          ? null
          : "The start cannot be in the past",
      endsAt: (v, values) => {
        const start = values.startNow ? dayjs() : dayjs(values.startsAt)
        return dayjs(v).isAfter(start)
          ? null
          : "The end must be after the start"
      },
    },
  })

  const baseTime = () =>
    form.values.startNow ? dayjs() : dayjs(form.values.startsAt)

  const submit = form.onSubmit((values) => {
    setFormError(null)
    const start = values.startNow ? dayjs() : dayjs(values.startsAt)
    create.mutate(
      {
        data: {
          scryfallId: card.scryfallId,
          startingBidCents: Math.round(Number(values.startingBid) * 100),
          minIncrementCents: Math.round(Number(values.increment) * 100),
          startsAt: start.toISOString(),
          endsAt: dayjs(values.endsAt).toISOString(),
        },
      },
      {
        onSuccess: (res) => {
          queryClient.invalidateQueries({
            queryKey: getGetApiAuctioneerLotsQueryKey(),
          })
          queryClient.invalidateQueries({ queryKey: getGetApiLotsQueryKey() })
          notifications.show({
            color: "green",
            title: "Lot created",
            message: `${res.data.title} is now in the catalog.`,
          })
          onCreated()
        },
        onError: (err) => {
          if (err instanceof ApiError && err.code === "INVALID_SCHEDULE") {
            form.setFieldError("endsAt", err.message)
            return
          }
          setFormError(
            err instanceof ApiError
              ? err.message
              : "Could not reach the server. Try again.",
          )
        },
      },
    )
  })

  return (
    <Paper p="md">
      <form onSubmit={submit} noValidate>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg">
          <Stack gap="xs" align="center">
            <Image src={card.imageUrl} alt={card.name} h={300} fit="contain" />
            <Text fw={600} ta="center">
              {card.name}
            </Text>
            <Text size="sm" c="dimmed" ta="center">
              {card.set} · {rarityLabel(card.rarity)}
            </Text>
            <Button variant="default" size="xs" onClick={onChangeCard}>
              Change card
            </Button>
          </Stack>

          <Stack gap="sm">
            {formError && (
              <Alert
                color="red"
                icon={<IconAlertCircle size={18} />}
                title="Could not create the lot"
              >
                {formError}
              </Alert>
            )}
            <NumberInput
              label="Starting bid"
              description={
                card.refPriceUsd
                  ? `Suggestion based on the reference price ($${card.refPriceUsd}).`
                  : undefined
              }
              required
              {...money}
              {...form.getInputProps("startingBid")}
            />
            <NumberInput
              label="Minimum increment"
              description="How much each bid must exceed the previous one."
              required
              {...money}
              {...form.getInputProps("increment")}
            />
            <Checkbox
              label="Start now"
              {...form.getInputProps("startNow", { type: "checkbox" })}
            />
            {!form.values.startNow && (
              <DateTimePicker
                label="Start"
                valueFormat="MM/DD/YYYY hh:mm A"
                timePickerProps={{ format: "12h" }}
                minDate={dayjs().format(DATE_FORMAT)}
                required
                {...form.getInputProps("startsAt")}
              />
            )}
            <DateTimePicker
              label="End"
              valueFormat="MM/DD/YYYY hh:mm A"
              timePickerProps={{ format: "12h" }}
              required
              {...form.getInputProps("endsAt")}
            />
            <Group gap="xs">
              {durations.map((d) => (
                <Button
                  key={d.label}
                  variant="light"
                  size="compact-xs"
                  onClick={() =>
                    form.setFieldValue(
                      "endsAt",
                      baseTime().add(d.hours, "hour").format(DATE_FORMAT),
                    )
                  }
                >
                  {d.label}
                </Button>
              ))}
            </Group>
            <Text size="xs" c="dimmed">
              Bids in the last 2 minutes extend the end of the auction.
            </Text>
            <Button type="submit" loading={create.isPending}>
              Publish lot
            </Button>
          </Stack>
        </SimpleGrid>
      </form>
    </Paper>
  )
}
