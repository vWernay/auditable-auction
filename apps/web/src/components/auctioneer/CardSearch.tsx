import {
  Button,
  Group,
  Image,
  Paper,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from "@mantine/core"
import { useDebouncedCallback } from "@mantine/hooks"
import { IconSearch } from "@tabler/icons-react"
import { keepPreviousData } from "@tanstack/react-query"
import { useState } from "react"
import {
  type GetApiCardsSearch200CardsItem,
  useGetApiCardsSearch,
} from "../../api/generated/api"
import { rarityLabel } from "../../lib/format"
import { EmptyState } from "../EmptyState"
import { ErrorState } from "../ErrorState"
import classes from "./CardSearch.module.css"

export type CardResult = GetApiCardsSearch200CardsItem

type Props = {
  selected: CardResult | null
  onSelect: (card: CardResult) => void
}

export function CardSearch({ selected, onSelect }: Props) {
  const [text, setText] = useState("")
  const [q, setQ] = useState("")
  const [page, setPage] = useState(1)

  const pushQuery = useDebouncedCallback((value: string) => {
    setQ(value.trim())
    setPage(1)
  }, 400)

  const search = useGetApiCardsSearch(
    { q, page },
    {
      query: {
        enabled: q.length >= 2,
        staleTime: 5 * 60_000,
        placeholderData: keepPreviousData,
      },
    },
  )
  const cards = search.data?.data.cards ?? []

  return (
    <Stack gap="md">
      <TextInput
        label="Search cards"
        description="Searches Scryfall. Example: lightning bolt"
        placeholder="Card name"
        leftSection={<IconSearch size={16} />}
        value={text}
        onChange={(event) => {
          setText(event.currentTarget.value)
          pushQuery(event.currentTarget.value)
        }}
      />

      {q.length < 2 ? (
        <Text size="sm" c="dimmed">
          Type at least 2 letters to search.
        </Text>
      ) : search.isPending ? (
        <SimpleGrid cols={{ base: 2, sm: 4, md: 5 }}>
          {Array.from({ length: 5 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed list of placeholders
            <Skeleton key={i} h={250} />
          ))}
        </SimpleGrid>
      ) : search.isError ? (
        <ErrorState error={search.error} onRetry={() => search.refetch()} />
      ) : cards.length === 0 ? (
        <Paper>
          <EmptyState
            icon={IconSearch}
            title="No cards found"
            description={`Nothing for "${q}". Try another name.`}
          />
        </Paper>
      ) : (
        <>
          <SimpleGrid cols={{ base: 2, sm: 4, md: 5 }}>
            {cards.map((card) => (
              <UnstyledButton
                key={card.scryfallId}
                className={classes.card}
                data-selected={
                  selected?.scryfallId === card.scryfallId || undefined
                }
                onClick={() => onSelect(card)}
              >
                <Image
                  src={card.imageUrl}
                  alt={card.name}
                  h={170}
                  fit="contain"
                />
                <Text size="sm" fw={600} lineClamp={1} mt="xs">
                  {card.name}
                </Text>
                <Text size="xs" c="dimmed" lineClamp={1}>
                  {card.set} · {rarityLabel(card.rarity)}
                </Text>
                {card.refPriceUsd && (
                  <Text size="xs" c="dimmed">
                    Reference: ${card.refPriceUsd}
                  </Text>
                )}
              </UnstyledButton>
            ))}
          </SimpleGrid>
          <Group justify="space-between">
            <Text size="sm" c="dimmed">
              {search.data?.data.total}{" "}
              {search.data?.data.total === 1 ? "result" : "results"}
            </Text>
            <Group gap="xs">
              <Button
                variant="default"
                size="xs"
                disabled={page === 1}
                onClick={() => setPage((p) => p - 1)}
              >
                Previous
              </Button>
              <Text size="sm">Page {page}</Text>
              <Button
                variant="default"
                size="xs"
                disabled={!search.data?.data.hasMore}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </Button>
            </Group>
          </Group>
        </>
      )}
    </Stack>
  )
}
