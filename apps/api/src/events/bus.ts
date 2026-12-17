export type LotEvent =
  | {
      type: "bid"
      data: {
        seq: number
        pseudonym: string
        amountCents: number
        createdAt: string
        minNextBidCents: number
        endsAt: string
      }
    }
  | {
      type: "settled"
      data: { receiptId: string | null; winnerPseudonym: string | null }
    }
  | { type: "cancelled"; data: Record<string, never> }

type Listener = (event: LotEvent) => void

// In-memory bus per lot. Only works while there is a single process
export function createLotEvents() {
  const listeners = new Map<string, Set<Listener>>()

  function subscribe(lotId: string, listener: Listener) {
    const set = listeners.get(lotId) ?? new Set()
    set.add(listener)
    listeners.set(lotId, set)
    return () => {
      set.delete(listener)
      if (set.size === 0) listeners.delete(lotId)
    }
  }

  function publish(lotId: string, event: LotEvent) {
    for (const listener of [...(listeners.get(lotId) ?? [])]) {
      // A misbehaving client must not affect the others or the bid
      try {
        listener(event)
      } catch {}
    }
  }

  const count = (lotId: string) => listeners.get(lotId)?.size ?? 0

  return { subscribe, publish, count }
}

export const lotEvents = createLotEvents()
