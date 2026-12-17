import type { FastifyBaseLogger } from "fastify"
import { type SettleResult, settleDueLots } from "./service.js"

type Options = {
  logger: FastifyBaseLogger
  intervalMs?: number
  clock?: () => Date
  onSettled?: (results: SettleResult[]) => void
}

export function startSettlementWorker(options: Options) {
  const { logger, intervalMs = 2_000, clock, onSettled } = options
  let running: Promise<void> | null = null

  async function tick() {
    try {
      const results = await settleDueLots(clock)
      for (const result of results) {
        if (result.outcome === "tampered") {
          logger.warn(
            { lotId: result.lotId },
            "lot with a tampered chain, not settled",
          )
        } else if (result.outcome === "failed") {
          logger.error(
            { lotId: result.lotId, err: result.error },
            "failed to settle lot",
          )
        }
      }
      onSettled?.(results)
    } catch (err) {
      logger.error({ err }, "settlement worker failed")
    }
  }

  const timer = setInterval(() => {
    // A slow cycle won't stack another one on top
    if (running) return
    running = tick().finally(() => {
      running = null
    })
  }, intervalMs)

  return {
    async stop() {
      clearInterval(timer)
      await running
    },
  }
}
