import { useEffect, useState } from "react"

// Current time in ms, refreshed every interval. Pass null to stop updating
export function useNow(intervalMs: number | null) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (intervalMs === null) return
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])

  return now
}
