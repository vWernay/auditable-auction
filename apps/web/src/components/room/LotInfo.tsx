import { Paper, SimpleGrid, Text } from "@mantine/core"
import type { ReactNode } from "react"
import type { GetApiLotsId200 } from "../../api/generated/api"
import { formatCents, rarityLabel } from "../../lib/format"

const date = new Intl.DateTimeFormat("en-US", { dateStyle: "long" })

function usd(value: string) {
  const number = Number(value)
  if (Number.isNaN(number)) return null
  return formatCents(Math.round(number * 100))
}

function Item({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text size="sm">{children}</Text>
    </div>
  )
}

// Card attributes, copied from Scryfall when the lot is created
export function LotInfo({
  attributes,
}: {
  attributes: GetApiLotsId200["attributes"]
}) {
  const reference = attributes.refPriceUsd ? usd(attributes.refPriceUsd) : null

  return (
    <Paper p="md">
      <SimpleGrid cols={2} spacing="sm">
        {attributes.set && <Item label="Set">{attributes.set}</Item>}
        {attributes.rarity && (
          <Item label="Rarity">{rarityLabel(attributes.rarity)}</Item>
        )}
        {attributes.artist && <Item label="Artist">{attributes.artist}</Item>}
        {attributes.releasedAt && (
          <Item label="Released">
            {date.format(new Date(`${attributes.releasedAt}T00:00:00`))}
          </Item>
        )}
        {attributes.typeLine && <Item label="Type">{attributes.typeLine}</Item>}
        {reference && <Item label="Reference price">{reference}</Item>}
      </SimpleGrid>
    </Paper>
  )
}
