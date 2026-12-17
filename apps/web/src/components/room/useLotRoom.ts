import { type QueryClient, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import {
  type GetApiLotsId200,
  getGetApiLotsIdQueryKey,
  getGetApiWalletQueryKey,
  useGetApiLotsId,
} from "../../api/generated/api"
import { useNow } from "../../lib/useNow"

type Cached = { data: GetApiLotsId200; status: number; headers: Headers }

// Safety refetch interval, same as the server ping
const SAFETY_REFETCH_MS = 20_000

export type RoomBid = {
  seq: number
  pseudonym: string
  amountCents: number
  createdAt: string
  minNextBidCents: number
  endsAt: string
}

// Applies a bid to the cache. Used for the SSE event and for the bid
// response itself, so it ignores what was already applied (same seq)
export function applyBid(
  queryClient: QueryClient,
  lotId: string,
  bid: RoomBid,
) {
  queryClient.setQueryData<Cached>(getGetApiLotsIdQueryKey(lotId), (old) => {
    if (!old || old.data.bids.some((b) => b.seq === bid.seq)) return old
    return {
      ...old,
      data: {
        ...old.data,
        bids: [
          ...old.data.bids,
          {
            seq: bid.seq,
            pseudonym: bid.pseudonym,
            amountCents: bid.amountCents,
            createdAt: bid.createdAt,
          },
        ],
        currentBidCents: bid.amountCents,
        bidCount: bid.seq,
        minNextBidCents: bid.minNextBidCents,
        endsAt: bid.endsAt,
      },
    }
  })
}

export type Phase = "cancelled" | "scheduled" | "live" | "ended"

export function phaseOf(lot: GetApiLotsId200, now: number): Phase {
  if (lot.status === "cancelled") return "cancelled"
  if (now < Date.parse(lot.startsAt)) return "scheduled"
  if (now < Date.parse(lot.endsAt)) return "live"
  return "ended"
}

// Lot query, updated live by SSE, plus the server clock
export function useLotRoom(id: string, isBidder: boolean) {
  const queryClient = useQueryClient()
  const query = useGetApiLotsId(id, {
    query: {
      refetchOnWindowFocus: true,
      // Safety net: SSE can go silent without warning (proxy, bad network),
      // and the browser does not see the pings. Re-reading the state from
      // time to time makes sure nothing is left behind
      refetchInterval: (q) => {
        const lot = q.state.data?.data
        if (!lot) return false
        if (lot.result.outcome === "settling") return 3_000
        return lot.result.outcome === null && lot.status !== "cancelled"
          ? SAFETY_REFETCH_MS
          : false
      },
    },
  })

  // The user role is only known after the session loads; a ref avoids
  // reopening the connection when it arrives
  const isBidderRef = useRef(isBidder)
  isBidderRef.current = isBidder

  useEffect(() => {
    const lotKey = getGetApiLotsIdQueryKey(id)
    const refreshWallet = () =>
      queryClient.invalidateQueries({ queryKey: getGetApiWalletQueryKey() })
    const source = new EventSource(`/api/lots/${id}/events`)

    // On every connection (including reconnects) fetch the state again, to
    // recover what happened while disconnected
    source.addEventListener("open", () => {
      queryClient.invalidateQueries({ queryKey: lotKey })
    })
    source.addEventListener("bid", (event) => {
      applyBid(queryClient, id, JSON.parse(event.data))
      if (isBidderRef.current) refreshWallet()
    })
    source.addEventListener("settled", () => {
      queryClient.invalidateQueries({ queryKey: lotKey })
      refreshWallet()
    })
    source.addEventListener("cancelled", () => {
      queryClient.setQueryData<Cached>(
        lotKey,
        (old) => old && { ...old, data: { ...old.data, status: "cancelled" } },
      )
    })
    return () => source.close()
  }, [id, queryClient])

  // Difference between the server clock and this browser clock
  const serverNow = query.data?.data.serverNow
  const [offset, setOffset] = useState(0)
  useEffect(() => {
    if (serverNow) setOffset(Date.parse(serverNow) - Date.now())
  }, [serverNow])

  const now = useNow(500) + offset
  const lot = query.data?.data

  // The moment the end passes, fetch the new state (the result is still
  // empty in the cache) instead of waiting for the settlement event
  const needsResult = lot
    ? phaseOf(lot, now) === "ended" && lot.result.outcome === null
    : false
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the result starts being needed
  useEffect(() => {
    if (needsResult) query.refetch()
  }, [needsResult])

  return { query, lot, now }
}
