import { Stack, Title } from "@mantine/core"
import { createFileRoute } from "@tanstack/react-router"
import { useState } from "react"
import { requireRole } from "../auth/session"
import {
  type CardResult,
  CardSearch,
} from "../components/auctioneer/CardSearch"
import { MyLots } from "../components/auctioneer/MyLots"
import { NewLotForm } from "../components/auctioneer/NewLotForm"
import { PageHeader } from "../components/PageHeader"
import { Ledger } from "../components/wallet/Ledger"

export const Route = createFileRoute("/dashboard")({
  beforeLoad: requireRole("auctioneer"),
  component: AuctioneerPanel,
})

function AuctioneerPanel() {
  const [card, setCard] = useState<CardResult | null>(null)

  return (
    <Stack gap="xl">
      <PageHeader
        title="Auctioneer dashboard"
        description="Create lots from Scryfall cards and track the results."
      />

      <Stack gap="sm">
        <Title order={3}>New lot</Title>
        {card ? (
          <NewLotForm
            card={card}
            onChangeCard={() => setCard(null)}
            onCreated={() => setCard(null)}
          />
        ) : (
          <CardSearch selected={card} onSelect={setCard} />
        )}
      </Stack>

      <Stack gap="sm">
        <Title order={3}>My lots</Title>
        <MyLots />
      </Stack>

      <Stack gap="sm">
        <Title order={3}>Statement</Title>
        <Ledger />
      </Stack>
    </Stack>
  )
}
